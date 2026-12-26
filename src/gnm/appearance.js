// What the shared skin shader reads per vertex of this body, in its reference frame.
import {BufferAttribute} from 'three'
import {normals} from '../math/mesh.js'
import {complexion} from './complexion.js'
import {createFootTint} from './foot-study.js'

export function skinAppearance({rig,rest,canonical,triangles,shade,nailTone,chart,head}){
  const anchor=rest.positions,normal=normals(anchor,triangles,new Float32Array(anchor.length))
  // Hands and feet keep the reference stance their colour charts use.
  const form=Float32Array.from(canonical.anchor)
  for(let i=0;i<rig.mesh.count;i++)if(anchor[3*i+1]>1.4)form.set(chart.pointOf(i).map((v,c)=>(v+(c===1?1600:0))*.001),3*i)
  const colours=complexion({rig,rest,normal,form,shade,nailTone,chart,head})
  const optics=skinOptics(anchor,normal,triangles,shade),occlusion=Uint8Array.from({length:2*rig.mesh.count},(_,k)=>shade[3*(k>>1)+k%2])
  return {form,lipBand:chart.lipBand,features:colours.features,skinTint:colours.skinTint,
    maps:()=>[new BufferAttribute(optics,2),new Response(occlusion)],
    painter:()=>colours.painter(createFootTint(anchor))}
}

// The shared skin shader reads two values per vertex: surface curvature in
// 1/mm, measured on the neutral mesh, and the traced tissue thickness in mm.
function skinOptics(positions,normals,indices,shade){
  const n=positions.length/3,sum=new Float32Array(n),count=new Uint16Array(n)
  for(let t=0;t<indices.length;t+=3)for(let k=0;k<3;k++){
    const a=indices[t+k],b=indices[t+(k+1)%3]
    const length=Math.hypot(positions[3*a]-positions[3*b],positions[3*a+1]-positions[3*b+1],positions[3*a+2]-positions[3*b+2])
    const turn=Math.hypot(normals[3*a]-normals[3*b],normals[3*a+1]-normals[3*b+1],normals[3*a+2]-normals[3*b+2])
    const curve=turn/Math.max(.001,1000*length)
    sum[a]+=curve;sum[b]+=curve;count[a]++;count[b]++
  }
  const data=new Float32Array(2*n)
  for(let i=0;i<n;i++){
    data[2*i]=Math.min(.5,sum[i]/Math.max(1,count[i]))
    data[2*i+1]=shade[3*i+2]*32/255
  }
  return data
}
