import {surfaceAudit,layout} from './surface-audit.js'
import {rigAudit,stress} from './rig-audit.js'
import {clearance,prepareSurface} from './surface-clearance.js'
import {materialAudit, requestedLimits} from './diagnostic-schema.js'
import {Vector3} from 'three'
import {z} from 'zod'

/**
 * @typedef {Readonly<{attachment?: Readonly<{joint: string, maxDistance: number, vertex: number}>, jointMargin?: number, minThickness?: number, shoulderTolerance?: number, waistHipRange?: readonly [number, number]}>} Limits
 * @typedef {Readonly<{shoulderHeightDelta?: number, waistHipRatio?: number | null}>} Body - Empty when unmeasured.
 * @typedef {Readonly<{index?: unknown, rig?: unknown, world: Readonly<ArrayLike<number>>}>} Collected
 * @typedef {Readonly<{id: string, read?: unknown, vertices?: unknown}>} Item
 * @typedef {Readonly<{against?: string | undefined, items: readonly Item[], requested: Limits, surface: Collected, body: Body, bounds: readonly (readonly number[])[], wall?: unknown}>} Context
 * @typedef {Readonly<{observed?: number, range: readonly [number, number], report: object}>} Found - No `observed` means unknown.
 */
const anatomy = z.object({shoulderHeightDelta: z.number(), waistHipRatio: z.number().nullable()}),
  axes = z.array(z.number()),
  boxed = z.object({worldBounds: z.tuple([axes, axes])}),
  chord = z.object({face: z.number(), metres: z.number(), opposite: z.number()}),
  chorded = z.object({wall: z.object({minSpan: chord})}),
  collected = z.object({
    index: z.unknown().optional(),
    rig: z.unknown().optional(),
    world: z.union([z.instanceof(Float32Array), z.instanceof(Float64Array)])
  }),
  heard = z.object({
    against: z.string().optional(),
    limits: requestedLimits.input,
    wall: z.unknown().optional()
  }),
  inventory = z.array(
    z.object({id: z.string(), read: z.unknown().optional(), vertices: z.unknown().optional()})
  ),
  /** @type {import('zod').ZodType<readonly number[]>} - A joint origin. Its numbers may not be finite. */
  jointOrigin = z.custom(Array.isArray),
  joints = z.object({names: z.array(z.string().nullable()), origins: z.array(jointOrigin)}),
  /** Compares measurements with the caller's own limits. Each check is unknown unless fully measured. */
  limitAudit = {
    /**
     * @param {Readonly<object>} result - Surface diagnostics. Gets `limits` only when the query has them.
     * @param {readonly unknown[]} source - Inventory items, query, component row and collected surface.
     * @returns {object} The same result.
     */
    attach(result, [items, query, row, surface]) {
      const {against, limits: requested, wall} = heard.parse(query)
      if (requested) {
        const asked = {
            against,
            body: anatomy.safeParse(Reflect.get(result, 'anatomy')).data ?? {},
            bounds: boxed.parse(row).worldBounds,
            items: inventory.parse(items),
            requested,
            surface: collected.parse(surface),
            wall
          },
          checks = requestedLimits.codes.flatMap(code =>
            limitAudit[code](asked).map(found => limitAudit.judge(code, found))
          )
        // JSON writes an unknown (NaN) measurement as null.
        Object.assign(result, {limits: materialAudit.normalise({checks, requested})})
      }
      return result
    },
    /** @type {(context: Context) => readonly Found[]} - Distance from one vertex to one joint origin, or nothing when not asked. */
    attachment({against, items, requested: {attachment}, surface: {rig, world}}) {
      if (!attachment) {
        return []
      }
      const {joint, maxDistance: limit, vertex} = attachment,
        {names, origins} = joints.safeParse(limitAudit.rig(against, items, rig)).data ?? limitAudit.boneless,
        candidates = origins.filter((_origin, id) => names[id] === joint),
        [anchor = []] = candidates,
        // A vertex past the end or a missing joint reads as NaN, so the distance stays unknown.
        distance = new Vector3()
          .fromArray(world, vertex * limitAudit.sizes.axes)
          .distanceTo(new Vector3().fromArray(anchor)),
        /** @type {Found} */
        found = {range: [limitAudit.sizes.zero, limit], report: {limit}}
      // Two joints of one name leave it unclear which one was meant.
      if (candidates.length <= limitAudit.sizes.one && Number.isFinite(distance)) {
        Object.assign(found, {observed: distance})
        Object.assign(found.report, {joints: [{distance, name: joint}], vertices: [vertex]})
      }
      return [found]
    },
    // Stands in for a missing rig, so its joints stay unknown.
    boneless: {names: [], origins: []},
    /** @type {(context: Context) => readonly Found[]} - How far the component's joints lie outside its bounds, when asked. */
    jointOutsideBounds({bounds: [low = [], high = []], requested: {jointMargin: limit}, surface: {rig}}) {
      if (typeof limit !== 'number') {
        return []
      }
      const {names, origins} = joints.safeParse(rig).data ?? limitAudit.boneless,
        // Largest distance past the box on any axis, negative inside, not a number for an unplaced joint.
        /** @type {readonly Readonly<{distance: number, name: string | null}>[]} */
        every = names.map((name, id) => {
          const past = low.map((minimum, axis) => {
            const value = Number((origins[id] ?? []).at(axis))
            return Math.max(minimum - value, value - Number(high.at(axis)))
          })
          return {distance: Math.max(...past), name}
        }),
        placed = every.filter(joint => Number.isFinite(joint.distance)),
        remote = placed.filter(joint => joint.distance > limit + limitAudit.tolerance),
        short = placed.length < every.length,
        /** @type {Found} */
        verdict = {range: [limitAudit.sizes.zero, limit], report: {limit}}
      remote.sort((first, second) => second.distance - first.distance)
      // Without a breach, an unplaced joint leaves the whole check unknown.
      if (every.length > limitAudit.sizes.zero && (!short || remote.length > limitAudit.sizes.zero)) {
        Object.assign(verdict, {
          observed: Math.max(limitAudit.sizes.zero, ...placed.map(joint => joint.distance))
        })
        Object.assign(
          verdict.report,
          remote.length > limitAudit.sizes.zero && {
            joints: remote.slice(limitAudit.sizes.zero, limitAudit.sizes.listed)
          },
          short && {lowerBound: true}
        )
      }
      return [verdict]
    },
    /**
     * @param {string} code - Limit check.
     * @param {Found} found - One measurement.
     * @returns {object} The report form. Unknown has a null `exceeded`, never a pass.
     */
    judge(code, {observed = Number.NaN, range: [low, high], report}) {
      const {tolerance} = limitAudit,
        exceeded = observed < low - tolerance || observed > high + tolerance,
        judged = {code, exceeded, observed}
      if (Number.isNaN(observed)) {
        Object.assign(judged, {exceeded: observed})
      }
      return Object.assign(judged, report)
    },
    /** @type {(context: Context) => readonly Found[]} - The waist to hip ratio against the caller's range, when asked. */
    proportion({body: {waistHipRatio}, requested: {waistHipRange: limit}}) {
      if (!limit) {
        return []
      }
      const [low, high] = limit,
        /** @type {Found} */
        found = {range: limit, report: {limit}}
      // A reversed range judges nothing.
      if (low <= high) {
        Object.assign(found, {observed: waistHipRatio ?? Number.NaN})
      }
      return [found]
    },
    /**
     * @param {string | undefined} against - Paired component, if the query names one.
     * @param {readonly Item[]} items - Inventory.
     * @param {unknown} own - The component's rig.
     * @returns {unknown} The rig to measure on, or false when the neighbor cannot be read.
     */
    rig(against, items, own) {
      if (typeof against !== 'string') {
        return own
      }
      const neighbors = items.filter(
          item => item.id === against && Number(item.vertices) <= limitAudit.sizes.vertices
        ),
        /** @type {unknown[]} */
        seen = [],
        /** @type {(data: unknown) => number} */
        store = data => seen.push(data)
      try {
        for (const item of neighbors) {
          Reflect.apply(z.instanceof(Function).parse(item.read), item, [true, store])
        }
        return collected.parse(seen[limitAudit.sizes.zero]).rig
      } catch {
        return false
      }
    },
    /** @type {(context: Context) => readonly Found[]} - Shoulder height difference in metres, when asked. */
    shoulderAsymmetry({body: {shoulderHeightDelta}, requested: {shoulderTolerance: limit}}) {
      if (typeof limit !== 'number') {
        return []
      }
      const observed = Math.abs(Number(shoulderHeightDelta))
      return [{observed, range: [limitAudit.sizes.zero, limit], report: {limit}}]
    },
    sizes: {axes: 3, listed: 6, one: 1, vertices: 250_000, zero: 0},
    /** @type {(context: Context) => readonly Found[]} - The shortest sampled chord through the solid, when asked. */
    thinShell({requested: {minThickness: limit}, surface: {index, world}, wall}) {
      if (typeof limit !== 'number') {
        return []
      }
      const cast = z.instanceof(Function).parse(wall),
        {data} = chorded.safeParse(Reflect.apply(cast, cast, [{index, world}])),
        /** @type {Found} */
        found = {range: [limit, Number.POSITIVE_INFINITY], report: {limit}}
      if (data) {
        const {face, metres, opposite} = data.wall.minSpan
        Object.assign(found, {observed: metres})
        Object.assign(found.report, {faces: [face, opposite]})
      }
      return [found]
    },
    // Float32 coordinates cannot hold most decimals (0.3 reads as 0.30000001), so this much
    // (metres or ratio) past a limit still counts as on it.
    tolerance: 1e-6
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
      compare=comparator(items,query,surface,rig)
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
  return limitAudit.attach(result, [items, query, row, surface])
}
