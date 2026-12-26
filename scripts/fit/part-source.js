import {Box3,Vector3} from 'three'
import {chunks} from '../../src/rig/sparse.js'
import {readLocalGLB} from '../../src/wardrobe/import.js'
import {createGarment,packWardrobe} from '../../src/clothing/wardrobe.js'
import {checkRigidObject} from '../../src/clothing/project-geometry.js'

// Index connectivity only. Never weld seams or infer roles from proximity.
function islands(indices,count){
  const parent=Array.from({length:count},(_,i)=>i)
  function root(i){
    while(parent[i]!==i)i=parent[i]=parent[parent[i]]
    return i
  }
  for(let i=0;i<indices.length;i+=3){
    const a=root(indices[i])
    parent[root(indices[i+1])]=a
    parent[root(indices[i+2])]=a
  }
  return [...Map.groupBy(indices,root).values()]
}

export async function inspectParts(bytes){
  if(bytes.byteLength>32_000_000)throw Error('Choose a GLB under 32 MB.')
  const {json}=chunks(bytes)
  if(json.animations?.length||json.images?.length||json.extensionsUsed?.length)
    throw Error('Use a static GLB without images or extensions. Keep the original for its materials and motion.')
  if(json.meshes?.some(m=>m.primitives.some(p=>p.mode!==undefined&&p.mode!==4)))
    throw Error('Use triangle primitives.')
  const scene=await readLocalGLB(bytes)
  const digest=await crypto.subtle.digest('SHA-256',bytes)
  const source=Array.from(new Uint8Array(digest,0,8),x=>x.toString(16).padStart(2,'0')).join('')
  const parts=[]
  let order=0
  scene.traverse(mesh=>{
    if(!mesh.isMesh)return
    const {geometry:g,material,matrixWorld}=mesh
    const {position,uv}=g.attributes
    const id='p'+source+'-'+order++
    const node=mesh.userData.name||mesh.parent?.userData.name||mesh.name
    const role=mesh.userData.role??mesh.parent?.userData.role
    const meta={node,role:typeof role==='string'?role:null,material:material.name}
    if(mesh.isSkinnedMesh||mesh.isInstancedMesh||mesh.morphTargetInfluences||g.attributes.skinWeight||
      g.attributes.skinIndex||g.attributes.color||material.map||material.transparent||material.alphaTest||
      position.count>40000||g.index?.count>240000||!matrixWorld.determinant()){
      parts.push({id,...meta,blocked:'Use an opaque, unskinned, flat-color project mesh within project limits.'})
      return
    }
    const indices=g.index?.array??Array.from({length:position.count},(_,i)=>i)
    if(!indices.length||indices.length%3||indices.some(i=>!Number.isInteger(i)||i<0||i>=position.count))
      throw Error('Invalid triangle indices.')
    const groups=g.index?islands(indices,position.count):[]
    function make(key,triangles,kind){
      const box=new Box3(),v=new Vector3()
      for(const i of triangles)box.expandByPoint(v.fromBufferAttribute(position,i).applyMatrix4(matrixWorld).multiplyScalar(1000))
      return {id:key,...meta,kind,triangles:triangles.length/3,minMm:box.min.toArray(),maxMm:box.max.toArray(),
        color:'#'+material.color.getHexString(),packet(anchor,name){
          const part={region:key,positions:[],indices:[],...(uv&&{uv:[]})},used=new Map()
          for(const i of triangles){
            if(!used.has(i)){
              used.set(i,used.size)
              v.fromBufferAttribute(position,i).applyMatrix4(matrixWorld).multiplyScalar(1000)
              part.positions.push(v.x,v.y,v.z)
              if(uv)part.uv.push(1000*uv.getX(i),1000*uv.getY(i))
            }
            part.indices.push(used.get(i))
          }
          if(matrixWorld.determinant()<0){
            const a=part.indices
            for(let i=0;i<a.length;i+=3)[a[i+1],a[i+2]]=[a[i+2],a[i+1]]
          }
          const flexible=anchor==='garment'
          const item=createGarment(flexible?'projectGarment':'projectProp',
            {id:key,name,geometry:{version:1,...(!flexible&&{anchor}),parts:[part]}})
          if(!flexible)checkRigidObject(item)
          for(const region of Object.values(item.regions))region.material.color=this.color
          return packWardrobe({items:[item],selected:key})
        }}
    }
    const primitive=make(id,indices,'primitive')
    // Face numbers are always relative to the complete primitive.
    primitive.partition=async faces=>{
      if(!Array.isArray(faces))throw Error('Provide a list of triangle numbers.')
      const mask=new Set(faces)
      if(!mask.size||mask.size>=indices.length/3||mask.size!==faces.length||
        faces.some(i=>!Number.isInteger(i)||i<0||i>=indices.length/3))
        throw Error('Choose unique triangle numbers and leave at least one triangle outside the mask.')
      const inside=[],outside=[],vertices=new Set()
      for(let i=0;i<indices.length;i++){
        if(mask.has(Math.floor(i/3))){
          inside.push(indices[i])
          vertices.add(indices[i])
        }else outside.push(indices[i])
      }
      const bytes=new TextEncoder().encode([...mask].sort((a,b)=>a-b).join(','))
      const hash=await crypto.subtle.digest('SHA-256',bytes)
      const tag=Array.from(new Uint8Array(hash,0,6),x=>x.toString(16).padStart(2,'0')).join('')
      return {sharedVertices:new Set(outside.filter(i=>vertices.has(i))).size,
        selected:make(id+'-m'+tag,inside,'mask'),rest:make(id+'-r'+tag,outside,'remainder')}
    }
    parts.push(primitive)
    if(groups.length>256){primitive.warning='Too many index islands. Use a reviewed face mask.';return}
    if(groups.length>1)groups.forEach((group,i)=>parts.push(make(id+'-'+i,group,'index island')))
  })
  return parts
}
