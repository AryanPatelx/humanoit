import {diagnosticResult} from './diagnostic-schema.js'
import {diagnose} from './diagnostics.js'
import {Box3,Triangle,Vector3} from 'three'
import {z as schema} from 'zod'

/**
 * @typedef {readonly [number, number, number]} Corners
 * @typedef {Readonly<{index?: ArrayLike<number> | null | undefined, world: ArrayLike<number>}>} Surface
 */

/** Face IDs behind a row's degenerate and non-manifold counts. */
class FaceDefects {
  static limits = {area: 1e-14, corners: 3, pair: 2, shown: 8, step: 1, zero: 0}
  /** @type {import('zod').ZodType<ArrayLike<number>>} */
  static numbers = schema.custom(value => Array.isArray(value) || ArrayBuffer.isView(value))
  static row = schema.object({
    topology: schema.object({degenerate: schema.number(), nonManifoldEdges: schema.number()})
  })
  static surface = schema.object({index: FaceDefects.numbers.nullish(), world: FaceDefects.numbers})
  /** @param {Surface} surface - World space, in metres, of an already validated surface. */
  constructor({index, world}) {
    const {corners} = FaceDefects.limits
    this.index = index ?? []
    this.world = world
    this.vertices = world.length / corners
    this.faces = Math.floor((index ?? {length: this.vertices}).length / corners)
  }
  /**
   * @param {unknown} audit - Result of `diagnose`.
   * @param {unknown} row - Inspector row with its topology counts.
   * @param {unknown} surface - World positions and optional index.
   * @returns {unknown} The validated audit, with `defects` if the counts show any.
   */
  static attach(audit, row, surface) {
    const checked = diagnosticResult.parse(audit),
      {zero} = FaceDefects.limits
    try {
      const {topology} = FaceDefects.row.parse(row),
        {degenerate, nonManifoldEdges} = topology
      if ('layout' in checked && degenerate + nonManifoldEdges > zero) {
        const scan = new FaceDefects(FaceDefects.surface.parse(surface))
        return Object.assign(checked, {defects: scan.examples(nonManifoldEdges > zero)})
      }
    } catch {
      // The examples are optional. Losing them must not lose the audit.
    }
    return checked
  }
  /**
   * @param {number} face - Face ID.
   * @returns {Corners} Its vertex indices.
   */
  corners(face) {
    const {corners, pair, step} = FaceDefects.limits,
      at = face * corners
    return [this.index[at] ?? at, this.index[at + step] ?? at + step, this.index[at + pair] ?? at + pair]
  }
  /**
   * @param {Corners} ids - Vertex indices of one face.
   * @returns {boolean} The area cutoff of `inspectSurface`.
   */
  collapsed([first, second, third]) {
    const {area, corners} = FaceDefects.limits,
      triangle = new Triangle()
    triangle.a.fromArray(this.world, first * corners)
    triangle.b.fromArray(this.world, second * corners)
    triangle.c.fromArray(this.world, third * corners)
    return triangle.getArea() <= area
  }
  /**
   * @param {Corners} ids - Vertex indices of one face.
   * @returns {readonly number[]} One key per edge, by shared vertex index.
   */
  edges([first, second, third]) {
    return [
      Math.min(first, second) * this.vertices + Math.max(first, second),
      Math.min(second, third) * this.vertices + Math.max(second, third),
      Math.min(third, first) * this.vertices + Math.max(third, first)
    ]
  }
  /**
   * Collapsed faces are left out of the edges, so the lists agree with the counts.
   * @param {boolean} junctions - Whether any edge has more than two faces.
   * @returns {{degenerate: readonly number[], nonManifold: readonly number[]}} Lowest face IDs.
   */
  examples(junctions) {
    const {shown, step, zero} = FaceDefects.limits,
      /** @type {number[]} */
      degenerate = [],
      /** @type {Map<number, number>} - Faces per edge. */
      uses = new Map()
    for (let face = zero; face < this.faces; face += step) {
      const ids = this.corners(face)
      if (this.collapsed(ids)) {
        degenerate.push(face)
      } else if (junctions) {
        for (const key of this.edges(ids)) {
          uses.set(key, (uses.get(key) ?? zero) + step)
        }
      }
    }
    return {degenerate: degenerate.slice(zero, shown), nonManifold: this.shared(uses)}
  }
  /**
   * A second pass over the faces, so a long fan needs a count per edge and no face lists.
   * @param {Readonly<ReadonlyMap<number, number>>} uses - Faces per edge, empty without junctions.
   * @returns {readonly number[]} Lowest faces on an edge with more than two.
   */
  shared(uses) {
    const {pair, shown, step, zero} = FaceDefects.limits,
      /** @type {number[]} */
      found = []
    for (let face = zero; uses.size > zero && face < this.faces && found.length < shown; face += step) {
      const ids = this.corners(face)
      if (this.edges(ids).some(key => (uses.get(key) ?? zero) > pair) && !this.collapsed(ids)) {
        found.push(face)
      }
    }
    return found
  }
}

// Never forward arbitrary scene metadata, URLs or file paths.
export const label=s=>typeof s==='string'&&/^[\p{L}\p{N} _().-]{1,64}$/u.test(s)?s:null
const finite=p=>Number.isFinite(p.x)&&Number.isFinite(p.y)&&Number.isFinite(p.z)
const bounds=b=>b.isEmpty()?null:[b.min.toArray(),b.max.toArray()]

export function inspectSurface({local,world,index,bind,reference='rest-world to posed-world'},query,detail){
  const count=local.length/3,corners=index?.length??count
  const a=new Vector3(),b=new Vector3(),c=new Vector3(),q=new Vector3()
  const localBox=new Box3(),worldBox=new Box3(),region=new Box3()
  const point=query.point&&new Vector3(...query.point)
  const window=query.region&&new Box3(...query.region.map(v=>new Vector3(...v)))
  let invalidVertices=0,peak=0,sum=0,samples=0,inside=0
  for(let i=0;i<world.length;i+=3){
    a.fromArray(local,i)
    b.fromArray(world,i)
    if(!finite(a)||!finite(b)){invalidVertices++;continue}
    localBox.expandByPoint(a)
    worldBox.expandByPoint(b)
    if(window?.containsPoint(b)){inside++;region.expandByPoint(b)}
    if(bind&&finite(c.fromArray(bind,i))){
      const d=b.distanceToSquared(c)
      peak=Math.max(peak,d)
      sum+=d
      samples++
    }
  }
  const result={vertices:count,triangles:Math.floor(corners/3),invalidVertices,
    localBounds:bounds(localBox),worldBounds:bounds(worldBox),
    coordinateDelta:samples?{reference,samples,max:Math.sqrt(peak),rms:Math.sqrt(sum/samples)}:null}
  if(!detail)return result
  if(window)result.region={vertices:inside,worldBounds:bounds(region)}
  const landmarks=(query.vertices??[]).map(i=>i<count&&finite(a.fromArray(world,i*3))?a.toArray():null)
  result.landmarks=landmarks
  if(landmarks.length===2&&landmarks.every(Boolean))
    result.distance=a.fromArray(landmarks[0]).distanceTo(b.fromArray(landmarks[1]))
  if(corners>1200000)return {...result,unavailable:'Triangle analysis exceeds 400k faces.'}
  const edges=new Map(),triangle=new Triangle(a,b,c)
  let invalidIndices=0,degenerate=0,skipped=0,nearest=null
  let maxEdgeLengthChange=null
  function length(data,i,j){
    const x=data[i]-data[j],y=data[i+1]-data[j+1],z=data[i+2]-data[j+2]
    return Math.sqrt(x*x+y*y+z*z)
  }
  function edge(i,j){
    const key=Math.min(i,j)*count+Math.max(i,j)
    const prior=edges.get(key)??0
    if(bind&&!prior){
      const change=Math.abs(length(world,i*3,j*3)-length(bind,i*3,j*3))
      if(Number.isFinite(change))maxEdgeLengthChange=Math.max(maxEdgeLengthChange??0,change)
    }
    edges.set(key,prior+1)
  }
  for(let k=0;k+2<corners;k+=3){
    const i=index?index[k]:k,j=index?index[k+1]:k+1,l=index?index[k+2]:k+2
    const bad=Number(i>=count)+Number(j>=count)+Number(l>=count)
    invalidIndices+=bad
    if(bad||!finite(a.fromArray(world,i*3))||!finite(b.fromArray(world,j*3))||!finite(c.fromArray(world,l*3))){
      skipped++
      continue
    }
    if(triangle.getArea()<=1e-14){degenerate++;continue}
    edge(i,j);edge(j,l);edge(l,i)
    if(point){
      triangle.closestPointToPoint(point,q)
      const distance=point.distanceTo(q)
      if(!nearest||distance<nearest.distance)nearest={distance,world:q.toArray(),triangle:k/3,indices:[i,j,l]}
    }
  }
  let boundaryEdges=0,nonManifoldEdges=0
  for(const n of edges.values()){
    if(n===1)boundaryEdges++
    if(n>2)nonManifoldEdges++
  }
  result.maxEdgeLengthChange=maxEdgeLengthChange
  result.topology={invalidIndices,skipped,degenerate,boundaryEdges,nonManifoldEdges,trailingCorners:corners%3}
  if(point)result.nearest=nearest
  return result
}

export function report(source,items,query){
  const {id,offset=0}=query
  const audit=query.audit||query.budget||query.against||query.zone||query.poses||query.baseline
  if((query.vertices||query.point||query.region||audit)&&!id)throw Error('Select a component ID first.')
  if(query.region?.[0].some((n,i)=>n>query.region[1][i]))throw Error('Invalid region bounds.')
  const page=id?items.filter(x=>x.id===id):items.slice(offset,offset+8)
  let budget=1500000
  const rows=page.map(({read,...row})=>{
    if(!read)return row
    if((budget-=row.vertices)<0)return {...row,unavailable:'Page vertex budget exceeded. Select a smaller component.'}
    try{
      let surface
      const result={...row,...read(!!id,audit?data=>{surface=data}:null)}
      if(surface){
        try {
          Object.assign(result, {
            audit: FaceDefects.attach(diagnose(source, result, surface, query, items), result, surface)
          })
        } catch {
          Object.assign(result, {audit: {unavailable: 'Could not analyse this surface.'}})
        }
      }
      return result
    }
    catch{return {...row,unavailable:'Unsupported or malformed geometry.'}}
  })
  return {version:1,source,units:'m',axes:'Y up',confidence:'CPU geometry only. Open seams and boundaries can be intentional. Unsigned distances do not establish collision freedom.',
    count:items.length,next:!id&&offset+rows.length<items.length?offset+rows.length:null,
    rows,...(id&&!rows.length&&{unavailable:'Unknown component ID.'})}
}
