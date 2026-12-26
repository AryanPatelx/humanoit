import {readFile} from '../../app/ui.js'

// Runs a fit from pictures that stay out of the project, with progress and Escape, and
// returns it if nothing else changed the face meanwhile. photos(progress) reads them
// as fit-person.js takes them, and after(fit, progress) may go on from there.
async function personTask(ctx,label,scope,photos,after=fit=>fit){
  if(ctx.loading||ctx.pending)return
  const original=ctx.s
  const fit=await ctx.task(label+'…',async()=>{
    let cancelled=false,last=0
    const cancel=e=>{if(e.key==='Escape'){e.stopImmediatePropagation();cancelled=true}}
    const progress=async text=>{
      if(performance.now()-last>75){
        ctx.dom.busy.textContent=text+' · Esc to cancel'
        await new Promise(resolve=>setTimeout(resolve,0))
        last=performance.now()
      }
      if(cancelled||ctx.s!==original)throw new DOMException('Cancelled','AbortError')
    }
    window.addEventListener('keydown',cancel,true)
    try{
      const {fitPerson}=await import('./fit-person.js')
      const list=(await photos(progress)).map((photo,i)=>({key:'photo'+i,angle:'Front',flip:false,...photo}))
      const fit=await fitPerson(ctx,ctx.snapshot(),list,scope,list[0],progress)
      return fit.error?fit:await after(fit,progress)
    }catch(e){
      if(e.name==='AbortError')return {error:'Cancelled.'}
      throw e
    }finally{
      window.removeEventListener('keydown',cancel,true)
      ctx.draw()
    }
  })
  if(!fit||original!==ctx.s)return
  if(!fit.error)return fit
  ctx.notify(fit.error,true)
}

// Fits the face to a scanned head: first through pictures of it, then to its surface.
export async function fitScan(ctx){
  const original=ctx.s,file=await readFile('.glb,.obj')
  if(!file||original!==ctx.s)return
  if(file.size>256e6)return ctx.notify('Choose a scan smaller than 256 MB.',true)
  let scan
  const fit=await personTask(ctx,'Reading the scan','face',async progress=>{
    const {photographScan}=await import('./scan-photos.js')
    scan=await photographScan(file,progress)
    return scan.pictures.map(image=>({image,lamplit:true}))
  },async(fit,progress)=>(await import('./settle-scan.js')).settleOn(ctx,scan,fit,progress))
  if(!fit)return
  ctx.edit(s=>{s.head=fit.state.head},'commit',{panel:true})
  ctx.notify('Face fitted to the scan · typical gap '+(1000*fit.gap).toFixed(1)+' mm · Undo to restore')
}

const isBrow=name=>name.startsWith('brow')

// Takes the expression, or only the movement of the brows, from a photo that stays out
// of the project.
export async function pickExpression(ctx,browsOnly=false){
  const original=ctx.s,file=await readFile('image/png,image/jpeg,image/webp')
  if(!file||original!==ctx.s)return
  if(file.size>32e6)return ctx.notify('Choose a photo smaller than 32 MB.',true)
  const image=new Image()
  image.src=URL.createObjectURL(file)
  const fit=await personTask(ctx,'Reading the photo','expression',()=>[{image}])
    .finally(()=>URL.revokeObjectURL(image.src))
  if(!fit)return
  const {expression,rawExpression}=fit.state.head
  ctx.edit(s=>{
    const {head}=s
    if(!browsOnly)return Object.assign(head,{expression,rawExpression})
    const kept=Object.entries(head.rawExpression).filter(([name])=>!isBrow(name))
    head.rawExpression=Object.fromEntries([...kept,...ctx.body.head.rawControls.filter(isBrow).map(name=>[name,rawExpression[name]??0])])
  },'commit',{panel:true})
  ctx.notify((browsOnly?'Brow motion':'Expression')+' fitted to the photo · Undo to restore')
}
