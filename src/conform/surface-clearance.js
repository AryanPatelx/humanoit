import {BufferAttribute,BufferGeometry,DoubleSide,Matrix4,Ray,Triangle,Vector3} from 'three'
import {MeshBVH} from 'three-mesh-bvh'

// Build private acceleration structures. Never let BVH construction reorder editor indices.
export function prepareSurface({world,index}){
  const count=world.length/3,corners=index?.length??count
  if(!corners||corners%3||corners>600000||count>250000||!world.every(Number.isFinite)||
    index?.some(i=>i>=count))return null
  const g=new BufferGeometry()
  g.setAttribute('position',new BufferAttribute(world.slice(),3))
  g.setIndex(new BufferAttribute(index?Uint32Array.from(index):Uint32Array.from({length:count},(_,i)=>i),1))
  return new MeshBVH(g,{indirect:true})
}

const directions=[new Vector3(1,.372,.193).normalize(),new Vector3(-.219,1,.411).normalize()]
function inside(tree,p){
  return directions.every(dir=>{
    const hits=tree.raycast(new Ray(p,dir),DoubleSide).sort((a,b)=>a.distance-b.distance)
    return hits.filter((h,i)=>!i||h.distance-hits[i-1].distance>1e-7).length%2===1
  })
}

export function clearance(source,target,closed,region){
  // Pose probes can collapse a triangle even when the original mesh was valid.
  const tri=new Triangle(),at=k=>source.index?.[k]??k
  for(let k=0;k+2<(source.index?.length??source.world.length/3);k+=3){
    tri.a.fromArray(source.world,3*at(k))
    tri.b.fromArray(source.world,3*at(k+1))
    tri.c.fromArray(source.world,3*at(k+2))
    if(tri.getArea()<=1e-14)return {unavailable:'Degenerate source face. Contact omitted.'}
  }
  const tree=prepareSurface(source)
  if(!tree||!target)return {unavailable:'Need finite indexed or sequential triangles within 200k faces and 250k vertices per surface.'}
  let checks=0,contact=false
  const examples=[]
  tree.bvhcast(target,new Matrix4(),{
    intersectsTriangles(a,b,i,j){
      if(++checks>150000)return true
      if(!a.intersectsTriangle(b))return false
      contact=true
      const face=tree.resolveTriangleIndex(i)
      examples.push([source.faceIds?.[face]??face,target.resolveTriangleIndex(j)])
      return examples.length===4
    }
  })
  const {world,index}=source,indices=index?Array.from(new Set(index)):null
  const n=indices?.length??world.length/3,p=new Vector3(),hit={}
  let nearest=null,deepest=null,insideSamples=0,samples=0
  for(let k=0;k<Math.min(n,256);k++){
    const j=Math.floor(k*n/Math.min(n,256)),i=indices?indices[j]:j
    p.fromArray(world,i*3)
    if(!target.closestPointToPoint(p,hit))continue
    samples++
    // closestPointToPoint already reports the original face, unlike bvhcast.
    const record=()=>({vertex:i,distance:hit.distance,world:p.toArray(),targetWorld:hit.point.toArray(),
      nearRegion:region?.(hit.faceIndex)??null})
    if(!nearest||hit.distance<nearest.distance)nearest=record()
    if(closed&&hit.distance>1e-7&&inside(target,p)){
      insideSamples++
      if(!deepest||hit.distance>deepest.distance)deepest=record()
    }
  }
  return {triangleContact:contact?true:checks>150000?null:false,contactExamples:examples,samples,nearest,
    insideSamples:closed?insideSamples:null,deepest,
    method:closed?'Two-ray parity at sampled source vertices. Depth is unsigned distance to the target.':
      'Open or unverified target. No inside estimate. Distances are sampled.'}
}
