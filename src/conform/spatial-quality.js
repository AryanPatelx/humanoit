import {DoubleSide,Ray,Triangle,Vector3} from 'three'
import {inside,prepareSurface} from './surface-clearance.js'

const at=(s,k)=>s.index?s.index[k]:k
const count=s=>Math.floor((s.index?.length??s.world.length/3)/3)
function triangle(s,i,t){
  const k=i*3
  t.a.fromArray(s.world,3*at(s,k))
  t.b.fromArray(s.world,3*at(s,k+1))
  t.c.fromArray(s.world,3*at(s,k+2))
  return t
}

// Dihedral angle is a local crease indicator. Never weld coincident vertices.
/**
 * @param {import('./character-quality.js').Surface} s
 * @param {{componentVertex?:number,material?:number,creaseDegrees?:number,
 *   near?:{point:[number,number,number],radius:number}}} [select]
 * @param {boolean} [closed]
 */
export function spatial(s,select={},closed=false){
  const n=count(s),vertices=s.world.length/3
  const edges=new Map(),normals=new Float32Array(n*3),angles=new Float32Array(n)
  const parent=Int32Array.from({length:vertices},(_,i)=>i)
  function root(i){
    while(parent[i]!==i){parent[i]=parent[parent[i]];i=parent[i]}
    return i
  }
  const t=new Triangle(),v=new Vector3(),p=new Vector3(),q=new Vector3()
  const repeated=new Set(),nonManifold=[],degenerate=[]
  let peak=null
  for(let i=0;i<n;i++){
    triangle(s,i,t)
    if(t.getArea()<=1e-14){if(degenerate.length<8)degenerate.push(i);continue}
    t.getNormal(v).toArray(normals,i*3)
    for(let j=0;j<3;j++){
      const a=at(s,3*i+j),b=at(s,3*i+(j+1)%3)
      parent[root(b)]=root(a)
      const key=Math.min(a,b)*vertices+Math.max(a,b),other=edges.get(key)
      if(other===undefined){edges.set(key,i);continue}
      if(repeated.has(key)&&nonManifold.length<8)nonManifold.push(i)
      repeated.add(key)
      const degrees=Math.acos(Math.max(-1,Math.min(1,p.fromArray(normals,3*other).normalize().dot(v))))*180/Math.PI
      angles[i]=Math.max(angles[i],degrees)
      angles[other]=Math.max(angles[other],degrees)
      if(!peak||degrees>peak.degrees)peak={degrees,faces:[other,i],edge:[a,b]}
    }
  }
  const tree=closed?prepareSurface(s):null,faces=[]
  const point=select.near&&new Vector3(...select.near.point)
  let matches=0,minSpan=null,rays=0
  for(let i=0;i<n;i++){
    if(select.componentVertex!=null&&(select.componentVertex>=vertices||root(at(s,3*i))!==root(select.componentVertex)))continue
    if(select.material!=null&&select.material!==s.materialAt?.(i))continue
    if(select.creaseDegrees!=null&&angles[i]<select.creaseDegrees)continue
    triangle(s,i,t)
    if(t.getArea()<=1e-14)continue
    if(point&&t.closestPointToPoint(point,p).distanceTo(point)>select.near.radius)continue
    if(matches++<12)faces.push({face:i,vertices:[0,1,2].map(j=>at(s,i*3+j)),degrees:angles[i]})
    if(!tree||(matches-1)%Math.max(1,Math.ceil(n/128))!==0)continue
    t.getMidpoint(p)
    t.getNormal(v)
    for(const sign of [1,-1]){
      rays++
      const hit=tree.raycastFirst(new Ray(p,q.copy(v).multiplyScalar(sign)),DoubleSide,1e-7)
      if(hit&&(!minSpan||hit.distance<minSpan.metres))minSpan={metres:hit.distance,face:i,opposite:hit.faceIndex}
    }
  }
  return {nonManifold,degenerate,peakCrease:peak,selection:{matches,faces},normalSpan:{rays,minSpan,
    method:closed?'Sampled normal chord. Nearby shells and concavities can shorten it.':'Unavailable for open or invalid surfaces.'}}
}

// Pick by area within each stratum. A fixed midpoint aliases alternating inside/outside faces.
// This estimates source surface area inside the target, not intersection volume.
export function penetration(s,tree,closed,limit){
  if(!closed)return {unavailable:'Inside area requires a closed target.'}
  if(!tree)return {unavailable:'Target exceeds acceleration budget.'}
  const n=count(s),strata=Math.min(n,limit),t=new Triangle(),p=new Vector3(),hit={}
  let total=0,area=0,samples=0,deepest=null
  const examples=[],budget={remaining:500000}
  let seed=123456789
  for(let k=0;k<strata;k++){
    const start=Math.floor(n*k/strata),end=Math.floor(n*(k+1)/strata)
    let weight=0
    for(let j=start;j<end;j++)weight+=triangle(s,j,t).getArea()
    total+=weight
    seed=(Math.imul(seed,1664525)+1013904223)>>>0
    let pick=weight*seed/4294967296,i=start
    while(i<end-1&&(pick-=triangle(s,i,t).getArea())>=0)i++
    triangle(s,i,t)
    let within=0
    for(const v of [t.a,t.b,t.c]){
      t.getMidpoint(p).lerp(v,.5)
      samples++
      const withinShell=inside(tree,p,budget)
      if(withinShell==null)return {unavailable:'Parity work limit reached.'}
      if(!withinShell||!tree.closestPointToPoint(p,hit)||hit.distance<=1e-7)continue
      within++
      if(!deepest||hit.distance>deepest.depth)deepest={face:i,depth:hit.distance,point:p.toArray(),target:hit.point.toArray()}
    }
    if(within&&examples.length<8)examples.push({face:i,inside:within})
    area+=weight*within/3
  }
  return {samples,sourceAreaM2:total,estimatedInsideM2:Math.min(total,area),deepest,examples,
    method:'Stratified triangle quadrature and two-ray parity. Thin intersections can be missed.'}
}
