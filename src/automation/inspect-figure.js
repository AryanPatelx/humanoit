import {Vector3} from 'three'
import {inspectSurface,label,report} from '../conform/inspection.js'

function material(m){
  const maps={}
  for(const key of ['map','normalMap','roughnessMap','metalnessMap','alphaMap','emissiveMap','aoMap']){
    const image=m?.[key]?.image
    if(image)maps[key]=[image.width??null,image.height??null]
  }
  return {name:label(m?.name),type:label(m?.type),maps}
}

function bodyRig(body,model,query){
  const skin=model?.skin
  if(!skin?.offsets||!skin.weights||!skin.jointIds||!body.jointNames)return null
  const {offsets,jointIds,weights}=skin
  const samples=(query.vertices??[]).map(i=>{
    if(i+1>=offsets.length)return null
    const influences=[]
    for(let j=offsets[i];j<Math.min(offsets[i+1],offsets[i]+12);j++)
      influences.push([label(body.jointNames[jointIds[j]]),weights[j]])
    return influences
  })
  return {joints:body.jointNames.length,influences:weights.length,samples}
}

export function inspectFigure(ctx,query){
  const {figure}=ctx.stage,model=ctx.stage.model??ctx.model
  const items=[]
  function visit(node,path,parent,visible){
    const body=node===figure.mesh,id=body?'body':path
    visible=visible&&node.visible
    const entry={id,path,parent,name:label(node.name),visible,
      localMatrix:node.matrix.toArray(),worldMatrix:node.matrixWorld.toArray()}
    items.push(entry)
    if(node.isMesh){
      // The fitted body uses the native CPU surface, before UV duplication and trimming.
      const g=body?figure.geometry:node.geometry,pos=g?.attributes.position
      const materials=Array.isArray(node.material)?node.material:[node.material]
      entry.vertices=pos?.count??0
      entry.primitives=g?.groups.length||1
      entry.read=detail=>{
        if(!pos||node.isInstancedMesh||g.isInstancedBufferGeometry||pos.isGLBufferAttribute)
          return {unavailable:'No ordinary CPU position buffer.'}
        const p=new Vector3(),local=new Float64Array(pos.count*3),world=new Float64Array(local.length)
        const rest=body&&model?.restPositions?.length===local.length?model.restPositions:null
        const bind=rest?new Float64Array(local.length):null
        for(let i=0;i<pos.count;i++){
          if(body)p.fromBufferAttribute(pos,i)
          else node.getVertexPosition(i,p)
          p.toArray(local,3*i)
          p.applyMatrix4(node.matrixWorld).toArray(world,3*i)
          if(rest)p.fromArray(rest,i*3).applyMatrix4(node.matrixWorld).toArray(bind,3*i)
        }
        return {...inspectSurface({local,world,index:g.index?.array,bind},query,detail),
          surface:body?'native fitted body':'CPU buffer',normal:!!g.attributes.normal,tangent:!!g.attributes.tangent,
          uv:Object.keys(g.attributes).filter(k=>/^uv\d*$/.test(k)).slice(0,8),
          materials:materials.slice(0,detail?8:1).map(material),materialCount:materials.length,
          ...(detail&&{groups:g.groups.slice(0,16).map(({start,count,materialIndex})=>[start,count,materialIndex]),
            skin:body?bodyRig(ctx.body,model,query):node.skeleton?{joints:node.skeleton.bones.length}:null,
            morphs:Object.entries(node.morphTargetDictionary??{}).slice(0,16).map(([name,i])=>[label(name),node.morphTargetInfluences[i]])})}
      }
    }
    node.children.forEach((child,i)=>visit(child,path+'/'+i,id,visible))
  }
  visit(figure.group,'figure',null,true)
  return report('editor',items,query)
}
