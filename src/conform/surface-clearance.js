import {BufferAttribute,BufferGeometry,Matrix4,Ray,Triangle,Vector3} from 'three'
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
// Dense overlapping shells can generate unbounded all-hit arrays. Share a
// work limit across both rays and all samples. Unknown must never mean outside.
/** @param {MeshBVH} tree @param {Vector3} p @param {{remaining:number}} budget
 * @returns {boolean|null} null when the work limit was reached. */
export function inside(tree,p,budget){
  const point=new Vector3()
  for(const dir of directions){
    const ray=new Ray(p,dir),hits=[]
    const stopped=tree.shapecast({
      intersectsBounds:box=>ray.intersectsBox(box),
      intersectsTriangle(tri){
        if(--budget.remaining<0)return true
        if(ray.intersectTriangle(tri.a,tri.b,tri.c,false,point))hits.push(point.distanceTo(p))
        return hits.length>128
      }
    })
    if(stopped)return null
    hits.sort((a,b)=>a-b)
    if(hits.filter((d,i)=>!i||d-hits[i-1]>1e-7).length%2===0)return false
  }
  return true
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
  const budget={remaining:500000}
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
    const within=closed&&hit.distance>1e-7&&inside(target,p,budget)
    if(within===null){closed=false;deepest=null}
    if(within){
      insideSamples++
      if(!deepest||hit.distance>deepest.distance)deepest=record()
    }
  }
  return {triangleContact:contact?true:checks>150000?null:false,contactExamples:examples,samples,nearest,
    insideSamples:closed?insideSamples:null,deepest,
    method:closed?'Two-ray parity at sampled source vertices. Depth is unsigned distance to the target.':
      'Open, unverified or over-budget target. No inside estimate. Distances are sampled.'}
}
