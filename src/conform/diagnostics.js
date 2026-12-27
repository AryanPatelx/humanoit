import {Box3, Vector3} from 'three'
import {inside, clearance as measure, prepareSurface} from './surface-clearance.js'
import {surfaceAudit,layout} from './surface-audit.js'
import {rigAudit,stress} from './rig-audit.js'
import {MeshBVH} from 'three-mesh-bvh'
import {z} from 'zod'

/** @typedef {Readonly<ArrayLike<number> & Iterable<number>>} Numbers */
/** @typedef {Readonly<{faceIds?: Numbers, full?: Numbers | null, index: Numbers | null | undefined, topology?: Readonly<Record<string, number>>, world: Numbers}>} Surface */
const buried = {
    /**
     * Only the audited surface's corners are sampled, so zero inside is not clear while the target can
     * lie within it. An open surface has no inside, so only its bounds can rule that out.
     * @type {(audited: Surface, target: Surface) => boolean}
     */
    holds({faceIds, full: index, topology = {}, world}, target) {
      const {lanes, none, samples} = buried.limits,
        {boundaryEdges, degenerate, nonManifoldEdges, skipped} = topology,
        box = new Box3().setFromArray(world),
        // Stray vertices that no triangle uses must not move the target's bounds.
        /** @type {Readonly<Vector3>[]} */
        corners = [...new Set(target.index)].map(at => new Vector3().fromArray(target.world, lanes * at)),
        count = Math.min(corners.length, samples),
        drawn = corners.filter((_point, at) => (at * count) % corners.length < count),
        enclosed = drawn.filter(point => box.containsPoint(point))
      if ([boundaryEdges, degenerate, nonManifoldEdges, skipped].some(total => total !== none)) {
        return corners.every(point => box.containsPoint(point))
      }
      /*
       * Without contact each target shell is wholly in or out. A zoned part may cross the body outside
       * the zone, so only a part with every sample inside clouds a clear region.
       */
      if (enclosed.length === none || (faceIds && enclosed.length < drawn.length)) {
        return false
      }
      return buried.probe({index, world}, enclosed, Boolean(faceIds))
    },
    /** @type {(value: unknown) => value is Surface} */
    isSurface: value => value instanceof Object && 'world' in value,
    limits: {lanes: 3, none: 0, samples: 256, tests: 500_000},
    /** @type {(surface: unknown, row: unknown) => unknown} - Zone subsets and posed copies keep these. */
    mark(surface, row) {
      if (buried.isSurface(surface)) {
        Object.assign(surface, {full: surface.index, topology: buried.row.parse(row).topology})
      }
      return surface
    },
    /** @type {(surface: Surface, points: readonly Readonly<Vector3>[], all: boolean) => boolean} */
    probe(surface, points, all) {
      const budget = {remaining: buried.limits.tests},
        tree = prepareSurface(surface),
        // An undecided sample may be inside.
        /** @type {(point: Readonly<Vector3>) => boolean} */
        within = point => !tree || inside(tree, point, budget) !== false
      if (all) {
        return points.every(point => within(point))
      }
      return points.some(point => within(point))
    },
    row: z.object({topology: z.record(z.string(), z.number())})
  },
  /** @type {(source: unknown, tree: unknown, ...rest: readonly unknown[]) => object} */
  clearance = (source, tree, ...[closed, region]) => {
    if (!buried.isSurface(source)) {
      throw new TypeError('Expected a surface.')
    }
    const result = measure(source, tree, closed, region)
    // Zero sampled corners inside reads as clear, which is wrong for a part this surface may enclose.
    if (
      result.triangleContact === false &&
      result.insideSamples === buried.limits.none &&
      tree instanceof MeshBVH &&
      tree.geometry.index &&
      buried.holds(source, {
        index: tree.geometry.index.array,
        world: tree.geometry.getAttribute('position').array
      })
    ) {
      // Without an inside estimate clearance reports unknown, never a measured zero.
      Object.assign(result, measure(source, tree, false, region), {
        method: 'The other part may lie inside this surface. Check from its side.'
      })
    }
    return result
  },
  metricNames = ['islands', 'maxEdgeLengthChange', 'sampledGap', 'insideSamples', 'height', 'waist', 'hips']

function difference(previous,current){
  if(['id','source','layout','against','targetLayout','zone'].some(key=>previous[key]!==current[key]))
    return {unavailable:'Source, selection or index layout changed. Re-establish correspondence.'}
  const subtract=(a,b)=>a.map((v,i)=>v-b[i])
  const metrics=Object.fromEntries(metricNames.map((name,i)=>{
    const a=current.metrics[i],b=previous.metrics[i]
    return [name,a==null||b==null?null:a-b]
  }))
  const landmarks=current.vertices.map((i,k)=>{
    const a=current.landmarks[k],b=previous.landmarks[previous.vertices.indexOf(i)]
    return a&&b?subtract(a,b):null
  })
  const before=new Map(previous.regions),after=new Map(current.regions)
  const changedRegions=[...new Set([...before.keys(),...after.keys()])].filter(k=>before.get(k)!==after.get(k))
  return {metrics,landmarks,changedRegions,bounds:current.bounds.map((v,k)=>subtract(v,previous.bounds[k]))}
}

function comparator(items,query,selected,rig){
  let index,faceIds
  if(query.zone){
    if(!rig?.summary.selected)return ()=>({unavailable:'No matching region on this surface.'})
    const faces=[]
    faceIds=[]
    const at=k=>selected.index?.[k]??k
    const match=i=>rig.tags[rig.dominant[i]]===query.zone
    for(let k=0;k<(selected.index?.length??selected.world.length/3);k+=3)
      if(match(at(k))&&match(at(k+1))&&match(at(k+2))){
        faces.push(at(k),at(k+1),at(k+2))
        faceIds.push(k/3)
      }
    if(!faces.length)return ()=>({unavailable:'No complete triangles in this region.'})
    index=new Uint32Array(faces)
  }
  const other=items.find(r=>r.id===query.against)
  if(!other?.read||other.id===query.id||other.vertices>250000)
    return ()=>({unavailable:'Choose a different mesh with at most 250k vertices.'})
  let target
  const row=other.read(true,data=>{target=data})
  if(!target||!row.topology||row.invalidVertices||row.topology.skipped||row.topology.degenerate)
    return ()=>({unavailable:'Target unavailable or has invalid or degenerate faces.'})
  const closed=row.topology.boundaryEdges===0&&row.topology.nonManifoldEdges===0
  const tree=prepareSurface(target),targetRig=rigAudit(target,{}),targetLayout=layout(target)
  const region=targetRig?face=>targetRig.tags[targetRig.dominant[target.index?.[3*face]??3*face]]:null
  return surface=>({targetLayout,scope:query.zone??'whole',
    ...clearance(index?{...surface,index,faceIds}:surface,tree,closed,region)})
}

export function diagnose(source,row,surface,query,items){
  if(row.vertices>250000||row.triangles>200000||!row.worldBounds||row.invalidVertices||
    !row.topology||row.topology.skipped||row.topology.trailingCorners)
    return {unavailable:'Need a valid surface up to 250k vertices and 200k triangles.'}
  const result=surfaceAudit(surface),rig=rigAudit(surface,query)
  if(query.budget)result.cost.exceeded=Object.keys(query.budget).filter(k=>result.cost[k]>query.budget[k])
  result.rig=rig?.summary??null
  if(surface.anatomy){
    try{result.anatomy=surface.anatomy()}
    catch{result.anatomy={unavailable:'No matching survey landmarks.'}}
  }
  let compare
  if(query.against){
    try{
      compare = comparator(items, query, buried.mark(surface, row), rig)
      result.clearance=compare(surface)
    }catch{result.clearance={unavailable:'Cannot evaluate the second surface.'}}
  }
  if(query.poses){
    result.poseMethod='Independent world-axis linear skin probes from current coordinates. Target held fixed.'
    result.poses=query.poses.map(p=>!rig||rig.summary.invalid?{unavailable:'Need valid skin weights.'}:stress(surface,p,compare))
  }
  const {height,waist,hips}=result.anatomy??{}
  result.metricNames=metricNames
  result.snapshot={source,id:row.id,layout:result.layout,against:query.against??null,zone:query.zone??null,
    regions:rig?.signatures??[],targetLayout:result.clearance?.targetLayout??null,
    bounds:row.worldBounds,vertices:query.vertices??[],landmarks:row.landmarks,
    metrics:[result.connectivity.islands,row.maxEdgeLengthChange,result.clearance?.nearest?.distance,
      result.clearance?.insideSamples,height,waist,hips].map(x=>Number.isFinite(x)?x:null)}
  if(query.baseline)result.change=difference(query.baseline,result.snapshot)
  return result
}
