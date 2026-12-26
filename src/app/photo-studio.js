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
    if(bytes&&valid())await showSnapshot(bytes,current,session,valid)
  }finally{
    session.abort()
    sessions.delete(ctx)
  }
}

export function showSnapshot(bytes,current,session,valid=current){
  return new Promise(resolve=>{
    const dialog=document.createElement('dialog'),frame=document.createElement('iframe')
    const close=document.createElement('button')
    dialog.setAttribute('aria-label','Photo Studio')
    dialog.style.cssText='width:96vw;height:94vh;max-width:none;max-height:none;padding:0;border:1px solid #32505a;border-radius:14px;background:#0d1419;overflow:hidden'
    frame.style.cssText='width:100%;height:100%;border:0;display:block'
    frame.title='Photo Studio'
    close.textContent='Return to editor'
    close.style.cssText='position:absolute;left:12px;top:12px;color:white;padding:9px 16px;background:#1f3840;border:1px solid #647b88;border-radius:9px;cursor:pointer'
    function end(){
      clearInterval(watch)
      session.signal.removeEventListener('abort',end)
      session.abort()
      bytes=null
      frame.contentWindow?.dispatchEvent(new Event('photo-close'))
      frame.remove()
      dialog.remove()
      resolve()
    }
    const watch=setInterval(()=>{if(!current()||!dialog.isConnected)end()},250)
    window.addEventListener('message',e=>{
      if(e.source!==frame.contentWindow||e.origin!==location.origin||e.data!=='photo-ready'||!bytes)return
      if(!dialog.open||!valid())return end()
      e.source.postMessage({kind:'active',snapshot:bytes},location.origin,[bytes])
      bytes=null
    },{signal:session.signal})
    session.signal.addEventListener('abort',end,{once:true})
    close.onclick=end
    dialog.onclose=end
    frame.src='/__photo/'
    dialog.append(frame,close)
    document.body.append(dialog)
    dialog.showModal()
    close.focus()
  })
}
