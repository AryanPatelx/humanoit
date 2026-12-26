// The viewer owns an immutable posed scene. Replacing geometry or materials requires a new effect.
export function fitsLiveBudget(root){
  let meshes=0,triangles=0
  root.traverseVisible(o=>{
    if(!o.isMesh)return
    meshes++
    triangles+=((o.geometry.index??o.geometry.attributes.position).count/3)*(o.isInstancedMesh?o.count:1)
  })
  return meshes>0&&meshes<=256&&triangles>0&&triangles<=500000
}

export function reflectionSession(){
  let effect,version=0,closed=false,remaining=0
  function stop(){
    version++
    remaining=0
    const old=effect
    effect=null
    old?.dispose()
  }
  function reset(){
    if(!effect)return
    effect.ssr.resetHistory()
    effect.hybrid.resetHistory()
    remaining=12
  }
  return {
    get active(){return !!effect},
    get remaining(){return remaining},
    async start(build){
      if(closed)return false
      stop()
      const stamp=version
      const next=await build()
      if(closed||stamp!==version){next.dispose();return false}
      effect=next
      reset()
      return true
    },
    move(){if(effect)remaining=12},
    frame(camera){
      if(!effect||remaining===0)return false
      effect.render(camera)
      remaining--
      return true
    },
    reset,stop,
    close(){closed=true;stop()}
  }
}
