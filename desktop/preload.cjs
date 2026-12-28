// Trial only: note when the editor is ready, the camera first answers and each skin shader link finishes (same signals as measure.mjs).
const {contextBridge}=require('electron')
contextBridge.executeInMainWorld({func:()=>{
  const now=()=>performance.timeOrigin+performance.now()
  const w=window.hd={ready:0,camera:0,input:0,picture:0,links:[]},g=WebGL2RenderingContext.prototype,src=new WeakMap(),skin=new WeakSet()
  const ss=g.shaderSource,as=g.attachShader,lp=g.linkProgram,gp=g.getProgramParameter
  g.shaderSource=function(s,t){src.set(s,t);return ss.call(this,s,t)}
  g.attachShader=function(p,s){if((src.get(s)||'').includes('void footSkin('))skin.add(p);return as.call(this,p,s)}
  g.linkProgram=function(p){const t=now();lp.call(this,p);if(!skin.has(p))return
    const e={ms:null,done:0};w.links.push(e);const poll=()=>gp.call(this,p,0x91B1)?(e.done=now(),e.ms=e.done-t):setTimeout(poll,20);poll()}
  for(const m of ['drawElements','drawArrays']){const f=g[m];g[m]=function(...a){const r=f.apply(this,a);if(this.canvas.closest?.('#view')){w.picture||=now();if(w.input&&!w.camera)requestAnimationFrame(()=>w.camera||=now())}return r}}
  addEventListener('pointermove',e=>{if(e.altKey&&e.buttons===1)w.input||=now()},true)
  new MutationObserver(()=>{if(document.documentElement?.dataset.ready==='true')w.ready||=now()}).observe(document,{attributes:true,attributeFilter:['data-ready'],subtree:true})
}})
