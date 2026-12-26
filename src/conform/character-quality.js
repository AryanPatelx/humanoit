import {clearance,prepareSurface} from './surface-clearance.js'
import {Vector3} from 'three'
import {diagnose} from './diagnostics.js'
import {profile,compareProfiles} from './quality-profile.js'
import {penetration,spatial} from './spatial-quality.js'

/**
 * @typedef {import('zod').infer<typeof import('../automation/controls-protocol.js').qualityQuery>} QualityQuery
 * @typedef {{names:(string|null)[],origins:number[][],parents?:ArrayLike<number>,
 *   visit:(vertex:number,fn:(joint:number,weight:number)=>void)=>void}} Rig
 * @typedef {{metallic:number|null,roughness:number|null,opacity:number|null,
 *   mode:'MASK'|'BLEND'|'OPAQUE',doubleSided:boolean,channels:string[],color:number[]|null}} Finish
 * @typedef {{world:Float32Array|Float64Array,index?:Uint32Array|Uint16Array|null,rig?:Rig|null,finishes?:Finish[],morphCount?:number,materialCount?:number,
 *   materialAt?:(face:number)=>number|undefined}} Surface
 * @typedef {{vertices:number,triangles:number,invalidVertices:number,worldBounds:number[][],
 *   normal:boolean,tangent:boolean,uv:string[],maxEdgeLengthChange:number|null,skin?:{joints:number}|null,
 *   morphCount?:number,topology:{boundaryEdges:number,nonManifoldEdges:number,degenerate:number,
 *   skipped:number,trailingCorners:number}}} SurfaceRow
 * @typedef {{id:string,parent?:string,partId?:string|null,role?:string|null,name?:string|null,
 *   localMatrix?:number[],worldMatrix?:number[],vertices?:number,read?:(detail:boolean,collect:(s:Surface)=>void)=>SurfaceRow|{unavailable:string}}} Entry
 */

// Cache only within one snapshot. The next animation frame can reuse IDs with new buffers.
function reader(items){
  const cache=new Map()
  return id=>{
    if(!cache.has(id))cache.set(id,read(items,id))
    return cache.get(id)
  }
}

function read(items,id){
  const item=items.find(r=>r.id===id)
  if(!item?.read||item.vertices>250000)return null
  let surface
  const row=item.read(true,s=>{surface=s})
  if(!surface||!('topology' in row)||!row.topology||!row.worldBounds||row.triangles>200000||row.invalidVertices||
    row.topology.skipped||row.topology.trailingCorners)return null
  const t=row.topology
  const node=item.localMatrix?item:items.find(n=>n.id===item.parent)
  return {row,surface,item,node,closed:!t.boundaryEdges&&!t.nonManifoldEdges&&!t.degenerate}
}

function anchor(surface,rig,spec){
  const j=rig?.names.indexOf(spec.joint)??-1
  if(j<0||j!==rig.names.lastIndexOf(spec.joint)||!rig.origins[j]||spec.vertex>=surface.world.length/3)
    return {unavailable:'Unknown or ambiguous joint or vertex.'}
  const point=new Vector3().fromArray(surface.world,spec.vertex*3)
  return {vertex:spec.vertex,joint:spec.joint,distance:point.distanceTo(new Vector3(...rig.origins[j])),limit:spec.maxDistance}
}

// Compare only checks with matching context. No report is stored in the editor.
function scope(source,options,reference){
  const key=JSON.stringify([source,{...options,history:undefined,reference:undefined},reference])
  let h=2166136261
  for(let i=0;i<key.length;i++)h=Math.imul(h^key.charCodeAt(i),16777619)
  return source+'-'+(h>>>0)
}

function review(source,get,options,other,frameOnly){
  const {id,against,select,attachment,history=[]}=options
  const current=get(id)
  if(!current)return {id,unavailable:'Select a valid CPU triangle mesh within the audit limits.'}
  const {row,surface:s,closed,item}=current
  if(options.expectedPartId&&item.partId!==options.expectedPartId)
    return {id,unavailable:'Source binding changed. Reconfirm the primitive and its mask.'}
  if(select?.material!=null&&!s.materialAt)return {id,unavailable:'Material group limit exceeded.'}
  const audit=frameOnly?{}:diagnose(source,row,s,{},[])
  const geometry=frameOnly?null:spatial(s,select,closed)
  const signature=frameOnly?null:profile(row,s)
  const findings=[],unknown=[]
  const expectations={
    penetration:'No unintended inside area',contact:'No unintended face contact',
    thinShell:'Normal chord >= '+options.minThickness+' m',attachment:'Distance <= '+attachment?.maxDistance+' m',
    proportion:'Approved waist/hip interval '+options.waistHipRange,
    shoulderAsymmetry:'Absolute difference <= '+options.shoulderTolerance+' m',
    jointOutsideBounds:'Inside component bounds plus '+options.jointMargin+' m',
    invalidPbr:'Finite factor between 0 and 1',ignoredAlpha:'Opaque alpha of 1 or explicit blending',
    textureWithoutUV:'Texture coordinates available',uvOverlap:'No unintended chart overlap'
  }
  function issue(code,evidence,confidence='measured',severity='review'){
    const rawFaces=code==='uvOverlap'?evidence.flat():code==='contact'?evidence.map(pair=>pair[0]):
      code==='thinShell'||code==='penetration'?[evidence.face]:geometry?.[code]??[]
    const faces=[...new Set(rawFaces)]
    const vertices=code==='invalidWeights'?evidence:code==='attachment'?[attachment.vertex]:
      [...new Set(faces.flatMap(f=>[0,1,2].map(j=>s.index?.[3*f+j]??3*f+j)))].slice(0,8)
    const expected=expectations[code]??(code.endsWith('Change')?'Match approved reference at the same pose':'Zero reported defects')
    const action=faces.length?'Preview the marked faces from both sides. Confirm the seam before adjusting this patch.':
      code==='attachment'?'Check the named joint and move only this anchor if the offset is unintended.':
      code==='invalidWeights'?'Check weights at the listed vertices against the original rig.':
      code.endsWith('Change')?'Compare this part with the prior version at matching pose and scale.':
      code==='proportion'||code==='shoulderAsymmetry'?'Confirm the intended style in a frontal view of the torso.':
      'Review the indicated material or component against its original before editing.'
    findings.push({code,id,severity,confidence,evidence,faces,vertices,expected,action})
  }
  const topology=row.topology
  if(topology.nonManifoldEdges)issue('nonManifold',topology.nonManifoldEdges)
  if(topology.degenerate)issue('degenerate',topology.degenerate)
  if(audit.rig?.invalid)issue('invalidWeights',audit.rig.suspects,'measured','error')
  if(audit.uv0?.overlap.pairs)issue('uvOverlap',audit.uv0.overlap.examples)
  if(!frameOnly&&!audit.rig)unknown.push('invalidWeights')
  if(!frameOnly&&(!audit.uv0||!audit.uv0.overlap.complete))unknown.push('uvOverlap')
  if(audit.cost?.unresolvedMaps)issue('unresolvedMaps',audit.cost.unresolvedMaps)
  const finishes=s.finishes??[]
  if(s.materialCount>finishes.length)unknown.push('invalidPbr','ignoredAlpha','textureWithoutUV')
  if(audit.cost?.materialScanTruncated)unknown.push('unresolvedMaps')
  for(const [slot,m] of finishes.entries()){
    for(const key of ['metallic','roughness','opacity'])
      if(m[key]!=null&&(!Number.isFinite(m[key])||m[key]<0||m[key]>1))issue('invalidPbr',{slot,key})
    if(m.color?.some(v=>v<0||v>1))issue('invalidPbr',{slot,key:'color'})
    if(m.mode==='OPAQUE'&&m.opacity<1&&m.opacity!=null)issue('ignoredAlpha',{slot})
    if(m.channels.length&&!row.uv.length)issue('textureWithoutUV',{slot},'heuristic')
  }
  const span=geometry?.normalSpan.minSpan
  if(!frameOnly&&options.minThickness!=null){
    if(!span)unknown.push('thinShell')
    else if(span.metres<options.minThickness)issue('thinShell',span,'sampled')
  }
  if(options.jointMargin!=null){
    if(!s.rig)unknown.push('jointOutsideBounds')
    else{
      const outside=[]
      for(const [i,p] of s.rig.origins.entries()){
        if(p?.some((x,k)=>x<row.worldBounds[0][k]-options.jointMargin||x>row.worldBounds[1][k]+options.jointMargin))
          outside.push({joint:s.rig.names[i],position:p})
      }
      if(outside.length)issue('jointOutsideBounds',outside.slice(0,6),'envelope heuristic')
    }
  }
  const anatomy=audit.anatomy
  if(!frameOnly&&options.shoulderTolerance!=null){
    if(!Number.isFinite(anatomy?.shoulderHeightDelta))unknown.push('shoulderAsymmetry')
    else if(Math.abs(anatomy.shoulderHeightDelta)>options.shoulderTolerance)
      issue('shoulderAsymmetry',anatomy.shoulderHeightDelta,'pose dependent')
  }
  if(!frameOnly&&options.waistHipRange){
    const [min,max]=options.waistHipRange
    if(min>max||!Number.isFinite(anatomy?.waistHipRatio))unknown.push('proportion')
    else if(anatomy.waistHipRatio<min||anatomy.waistHipRatio>max)issue('proportion',anatomy.waistHipRatio,'user range')
  }
  const target=against&&against!==id?get(against):null
  let area=null,contact=null
  if(against){
    if(target&&!target.row.topology.degenerate&&!topology.degenerate){
      const tree=target.tree??=prepareSurface(target.surface)
      area=penetration(s,tree,target.closed,frameOnly?128:512)
      contact=clearance(s,tree,target.closed)
      if(contact?.triangleContact)issue('contact',contact.contactExamples)
      if(area.deepest)issue('penetration',area.deepest,'sampled')
    }
    if(contact?.triangleContact==null)unknown.push('contact')
    if(!area||area.unavailable)unknown.push('penetration')
  }
  const mount=attachment?anchor(s,against?target?.surface.rig:s.rig,attachment):null
  if(mount?.unavailable)unknown.push('attachment')
  else if(mount&&mount.distance>mount.limit)issue('attachment',mount,'joint distance')
  const ref=frameOnly?null:other?profile(other.row,other.surface):options.reference
  const comparison=ref?compareProfiles(signature,ref,s,other?.surface):null
  if(comparison&&Object.keys(comparison.changed).length)issue('attributeChange',comparison.changed)
  if(comparison&&Object.values(comparison.silhouettes).some(x=>x!=null&&x<1))
    issue('outlineChange',comparison.silhouettes,'32 pixel masks')
  if(comparison&&comparison.boundsDelta.flat().some(d=>Math.abs(d)>1e-5))
    issue('boundsChange',comparison.boundsDelta)
  if(comparison&&Object.values(comparison.silhouettes).includes(null))unknown.push('outlineChange')
  const key=scope(source,options,ref)
  const codes=[...new Set(findings.map(f=>f.code))]
  const prior=history.filter(h=>h.scope===key),last=prior.at(-1)
  // A check skipped this time cannot clear an earlier finding.
  const active=[...new Set([...codes,...(last?.codes??[]).filter(c=>unknown.includes(c))])]
  const added=last?codes.filter(c=>!last.codes.includes(c)):[]
  const returned=added.filter(c=>prior.some(h=>h.codes.includes(c)))
  const cleared=last?last.codes.filter(c=>!codes.includes(c)&&!unknown.includes(c)):[]
  if(frameOnly){
    unknown.push('invalidWeights','uvOverlap','unresolvedMaps')
    if(options.minThickness!=null)unknown.push('thinShell')
    if(options.shoulderTolerance!=null)unknown.push('shoulderAsymmetry')
    if(options.waistHipRange)unknown.push('proportion')
    if(options.reference)unknown.push('attributeChange','outlineChange','boundsChange')
  }
  const frame={id,codes,unknown,bounds:row.worldBounds,contact:contact?.triangleContact??null,depth:area?.deepest?.depth??null,
    edgeChange:row.maxEdgeLengthChange,degenerate:topology.degenerate,attachment:mount?.distance??null}
  if(frameOnly)return {id,frame}
  const recommendations=[]
  if(contact?.triangleContact||area?.deepest)recommendations.push('Inspect the listed face pairs and the deepest inside sample at the corresponding pose.')
  if(mount?.distance>mount?.limit)recommendations.push('Check the selected anchor vertex and joint across the sampled frames.')
  if(comparison&&findings.some(f=>f.code.endsWith('Change')))recommendations.push('Match coordinate frames, pose and component identity before investigating export loss.')
  if(geometry.peakCrease)recommendations.push('Review the peak crease against intended seams and hard edges.')
  const {node}=current
  findings.sort((a,b)=>Number(b.severity==='error')-Number(a.severity==='error'))
  const regions=audit.rig?.regions??[],region=regions.length===1?regions[0]:null
  const side=region?.startsWith('left')?'left':region?.startsWith('right')?'right':null
  const size=row.worldBounds[1].map((v,k)=>v-row.worldBounds[0][k])
  return {id,size,region,side,role:item.role??null,partId:item.partId??null,label:node.name??'',parent:item.parent??null,
    localMatrix:node.localMatrix,worldMatrix:node.worldMatrix,against:against??null,
    findings:findings.slice(0,8),omitted:Math.max(0,findings.length-8),unknown,frame,recommendations,geometry,profile:signature,comparison,contact,area,mount,finishes,
    anatomy:anatomy??null,rig:audit.rig,cost:audit.cost,connectivity:audit.connectivity,
    changes:{comparable:!!last,added,returned,cleared},history:[...prior,{scope:key,codes:active}].slice(-8)}
}

/**
 * @param {'glb'|'editor'} source
 * @param {Entry[]} items
 * @param {QualityQuery} query
 * @param {{items:Entry[],ids:string[]}|null} [references]
 * @param {boolean} [frameOnly] Skip UV and expensive silhouette scans on playback.
 */
export function quality(source,items,query,references,frameOnly=false){
  const get=reader(items),getRef=references&&reader(references.items)
  const reports=query.components.map((options,i)=>{
    try{
      const other=references&&getRef(references.ids[i])
      if(references&&!other)return {id:options.id,unavailable:'Reference component unavailable.'}
      return review(source,get,options,other,frameOnly)
    }catch{return {id:options.id,unavailable:'Unsupported or malformed geometry.'}}
  })
  return {version:1,source,units:'m',reports,playback:[]}
}
