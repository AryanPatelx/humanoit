import {MeshoptSimplifier as solver} from 'meshoptimizer/meshopt_simplifier.module.js'
import {readGLB,readOBJ} from './geometry.js'

// An exact XYZ weld removes redundant UV/color seam vertices before error-
// bounded edge collapse. Do not quantize a real scan or round small fingers.
function compact(p,t){
  const count=p.length/3,table=new Int32Array(2**Math.ceil(Math.log2(count*1.5)))
  const out=new Uint32Array(count),bits=new Uint32Array(p.buffer,p.byteOffset,p.length)
  let n=0
  for(let i=0;i<p.length;i+=3){
    let j=(Math.imul(bits[i],0x8da6b343)^Math.imul(bits[i+1],0xd8163841)^Math.imul(bits[i+2],0xcb1ab31f))>>>0
    j=(j^(j>>>16))&(table.length-1)
    while(table[j]){
      const k=3*(table[j]-1)
      if(p[k]===p[i]&&p[k+1]===p[i+1]&&p[k+2]===p[i+2])break
      j=(j+1)&(table.length-1)
    }
    if(!table[j]){
      table[j]=i/3+1
      out[i/3]=n++
    }else out[i/3]=out[table[j]-1]
  }
  let j=0
  for(let i=0;i<t.length;i+=3){
    const a=out[t[i]],b=out[t[i+1]],c=out[t[i+2]]
    if(a!==b&&b!==c&&a!==c){t[j++]=a;t[j++]=b;t[j++]=c}
  }
  // Keep the original position buffer if all coordinates are unique.
  const q=n===count?p:new Float32Array(3*n)
  if(n!==count)for(let i=0,k=0;i<count;i++){
    if(out[i]!==k)continue
    q[3*k]=p[3*i];q[3*k+1]=p[3*i+1];q[3*k+2]=p[3*i+2];k++
  }
  return {positions:q,triangles:t.subarray(0,j)}
}
export async function reduceScan(positions,triangles,budget=380000,progress=()=>{}){
  const originalPoints=positions.length/3,originalFaces=triangles.length/3
  if(originalPoints<=budget&&originalFaces<=budget*2)return {positions,triangles,originalPoints,originalFaces}
  progress('Merging duplicated seam vertices…')
  const merged=compact(positions,triangles.slice())
  if(!merged.triangles.length)throw Error('The scan contains only collapsed triangles.')
  if(merged.positions.length<=3*budget&&merged.triangles.length<=6*budget)return {...merged,originalPoints,originalFaces}
  progress('Reducing '+originalPoints.toLocaleString('en-US')+' vertices for fitting…')
  await solver.ready
  // Stop by either the geometry error threshold or the triangle budget.
  // Keep the measured error bound available to the caller.
  const [index,error]=solver.simplify(merged.triangles,merged.positions,3,Math.floor(budget*1.82)*3,.002)
  const [remap,count]=solver.compactMesh(index)
  if(!count||count>400000||index.length>2400000)throw Error('This scan cannot be reduced cleanly. Export a joined surface under 400,000 points.')
  const p=new Float32Array(3*count),q=merged.positions
  for(let i=0;i<remap.length;i++){
    const id=remap[i]
    if(id>=count)continue
    p[id*3]=q[i*3];p[id*3+1]=q[i*3+1];p[id*3+2]=q[i*3+2]
  }
  return {positions:p,triangles:index,originalPoints,originalFaces,relativeError:error}
}
export async function parseScan(bytes,progress){
  const isGLB=bytes[0]===103&&bytes[1]===108
  const {positions,triangles,name,joints,format,primitiveCount,preflight}=isGLB?readGLB(bytes,{scan:true}):readOBJ(bytes)
  const working=await reduceScan(positions,triangles,380000,progress)
  const warnings=[]
  if(preflight?.surfaceCount>1)warnings.push('Only one triangle surface is selected; other surfaces are not fitted.')
  if(preflight?.morphedSurfaces)warnings.push('Morph target deformation is not read.')
  if(preflight?.skinnedSurfaces)warnings.push('Skinned surfaces are present. Fitting does not import an editable source rig.')
  warnings.push('Fitting uses geometry only. Inspect the selected surface for fused clothing, hair or accessories; topology and materials do not identify anatomy.')
  return {format,name,joints,primitiveCount,...working,preflight:{
    ...preflight,selectedSurface:name||'(unnamed surface)',
    originalPoints:working.originalPoints,originalFaces:working.originalFaces,
    workingPoints:working.positions.length/3,workingFaces:working.triangles.length/3,warnings
  }}
}
