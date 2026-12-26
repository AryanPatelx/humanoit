// The current editor owns authorization, pose suspension and texture baking.
const sessions=new WeakMap()
export async function photoStudio(ctx,state,origin,fingerprint){
  if(ctx.loading||sessions.has(ctx))return
  const session=new AbortController()
  sessions.set(ctx,session)
  const current=()=>!session.signal.aborted&&ctx.s===state&&ctx.origin===origin
  const valid=()=>current()&&JSON.stringify(ctx.snapshot())===fingerprint
  window.addEventListener('pagehide',()=>session.abort(),{signal:session.signal})
  try{
    if(!valid())return
    const bytes=await ctx.task('Preparing Photo Studio…',async()=>{
      const {exportAsset}=await import('./export.js')
      if(!valid())return
      let snapshot
      const ok=await exportAsset(ctx,'glb',(data,name,type)=>{
        if(!valid())return false
        if(type!=='model/gltf-binary'||!(data instanceof Uint8Array)||data.length>192000000)
          throw Error('Photo Studio needs a posed GLB up to 192 MB.')
        snapshot=data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength)
        return true
      },{textures:true,current:valid})
      if(ok&&valid())return snapshot
    })
    if(bytes&&valid())await showSnapshot(bytes,current,session,ctx.modal,valid)
  }finally{
    session.abort()
    sessions.delete(ctx)
  }
}

/**
 * @param {ArrayBuffer|null} bytes
 * @param {()=>boolean} current
 * @param {AbortController} session
 * @param {(title:string,options:{cls:string})=>{dialog:HTMLDialogElement,main:HTMLElement}} modal
 * @param {()=>boolean} valid
 * @returns {Promise<void>}
 */
export function showSnapshot(bytes,current,session,modal,valid=current){
  return new Promise(resolve=>{
    const opener=document.activeElement
    const {dialog,main}=modal('Photo Studio',{cls:'photo-studio'})
    dialog.style.cssText='width:96vw;height:94dvh;max-height:94dvh;max-width:none;overflow:hidden;display:flex;flex-direction:column'
    main.style.cssText='padding:0;flex:1;min-height:0;display:flex'
    const frame=document.createElement('iframe')
    frame.style.cssText='width:100%;height:100%;border:0'
    frame.title='Photo Studio'
    frame.onload=()=>{
      const doc=frame.contentDocument
      if(!doc||session.signal.aborted)return
      // CSS variables and keyboard events do not cross the viewer document boundary.
      const theme=getComputedStyle(document.documentElement)
      for(const token of ['interface-font','panel','raised','sunken','hover','border-2','text','text-2','accent','accent-2','inset']){
        const name='--pg-'+token
        doc.documentElement.style.setProperty(name,theme.getPropertyValue(name))
      }
      doc.addEventListener('keydown',event=>{
        if(event.key!=='Escape'||event.defaultPrevented||doc.querySelector('dialog[open]'))return
        event.preventDefault()
        dialog.close()
      },{signal:session.signal})
    }
    function end(){
      clearInterval(watch)
      session.signal.removeEventListener('abort',end)
      dialog.removeEventListener('close',end,true)
      session.abort()
      bytes=null
      frame.contentWindow?.dispatchEvent(new Event('photo-close'))
      frame.remove()
      if(dialog.open)dialog.close()
      dialog.remove()
      if(opener&&opener.isConnected&&opener instanceof HTMLElement)opener.focus({preventScroll:true})
      resolve()
    }
    const watch=setInterval(()=>{if(!current()||!dialog.isConnected)end()},250)
    window.addEventListener('message',e=>{
      if(!frame.contentWindow||e.source!==frame.contentWindow||e.origin!==location.origin||e.data!=='photo-ready'||!bytes)return
      if(!dialog.open||!valid())return end()
      frame.contentWindow.postMessage({kind:'active',snapshot:bytes},location.origin,[bytes])
      bytes=null
    },{signal:session.signal})
    session.signal.addEventListener('abort',end,{once:true})
    // Release the renderer before the native modal removes its iframe.
    dialog.addEventListener('close',end,{capture:true,once:true})
    frame.src='/__photo/'
    main.append(frame)
  })
}
