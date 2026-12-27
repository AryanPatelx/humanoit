// A measured side of a part comparison as bounded data: outline masks, vertex samples and their checks.
import {Box3, DoubleSide, Ray, Vector3} from 'three'
import {MeshBVH} from 'three-mesh-bvh'
import {prepareSurface} from './surface-clearance.js'
import {z} from 'zod'

/** @template {object} V @typedef {Readonly<{value: V}> | Readonly<{unknown: string}>} Measure A value, or why there is none. */
/** @typedef {readonly [readonly [number, number, number], readonly [number, number, number]]} Bounds World metres. */
/** @typedef {Readonly<Record<'index' | 'positions', Readonly<ArrayLike<number>>>>} Surface World metres. */
/** @typedef {Readonly<Record<'bindings' | 'factors', Readonly<Record<string, unknown>>>>} Material */
/** @typedef {Readonly<Record<'front' | 'side' | 'top', string>>} Outline 32 rows of 32 cells, '1' where covered. */
/** @typedef {Readonly<{vertex: number, world: readonly [number, number, number]}>} Sample World metres. */
/** @typedef {Readonly<{distances: (samples: readonly Sample[]) => number[], outline: Outline, samples: readonly Sample[]}>} Trace */
// What JSON cannot keep: the vertex data and search tree of a side measured here.
/** @typedef {Readonly<{surface: Measure<Surface>, trace: Measure<Trace>}>} Live */
/** @typedef {Readonly<{version: number, id: string, worldBounds: Measure<Bounds>, material: Measure<Material>,
 *   counts: Measure<Readonly<Record<string, number>>>, outline: Measure<Outline>, samples: Measure<readonly Sample[]>}>} Side */
/** @typedef {'x' | 'y' | 'z'} Axis */
/** @typedef {readonly [Axis, Axis, Axis]} View Axes across the image, up it and along the rays. */
/** One traced surface, plus the checks and arithmetic of a part comparison. */
class Profile {
  static limits = {cells: 32, half: 0.5, id: 96, most: 512, none: 0, one: 1, stride: 3, text: 200, two: 2}
  /** @type {Readonly<Record<keyof Outline, View>>} */
  static views = {front: ['x', 'y', 'z'], side: ['z', 'y', 'x'], top: ['x', 'z', 'y']}
  /** @type {WeakMap<Side, Live>} */
  static measured = new WeakMap()
  static absent = {unknown: 'This side was kept as data, so it has no surface.'}
  static untraced = {unknown: 'Invalid surface or size limit exceeded.'}
  static id = z
    .string()
    .max(Profile.limits.id)
    .regex(/^node:\d+\/primitive:\d+$/u)
  /** @param {Readonly<{index: readonly number[], world: ArrayLike<number>}>} surface - Sound corners, world metres. */
  constructor({index, world}) {
    this.index = index
    this.world = Float32Array.from(world)
    // The builder checks the rest: finite, whole triangles, in range, 1 to 200,000 faces.
    this.tree = prepareSurface({index, world: this.world})
    this.box = new Box3()
    if (this.tree) {
      this.tree.getBoundingBox(this.box)
    }
  }
  /** @type {Trace['distances']} - Nearest-surface metres per sample. */
  distances(samples) {
    const bvh = z.instanceof(MeshBVH).parse(this.tree)
    return samples.map(({world}) => {
      const hit = {distance: Number.NaN, faceIndex: 0, point: new Vector3()}
      bvh.closestPointToPoint(new Vector3(...world), hit)
      return hit.distance
    })
  }
  /** @type {(view: View) => string} - One ray per cell centre. A flat view stays empty. */
  mask([across, up, along]) {
    const {box} = this,
      {cells, half} = Profile.limits,
      centre = box.getCenter(new Vector3()),
      direction = new Vector3(Number(along === 'x'), Number(along === 'y'), Number(along === 'z')),
      extent = box.getSize(new Vector3()),
      // Shared by the three views, so that they keep the part's proportions.
      scale = Math.max(extent.x, extent.y, extent.z),
      /** @type {(axis: Axis, cell: number) => number} */
      spot = (axis, cell) => centre[axis] + ((cell + half) / cells - half) * scale,
      tree = z.instanceof(MeshBVH).parse(this.tree)
    return Array.from({length: cells * cells}, (unused, cell) => {
      const ray = new Ray(new Vector3(), direction),
        {origin} = ray
      origin[across] = spot(across, cell % cells)
      origin[up] = spot(up, Math.floor(cell / cells))
      origin[along] = box.min[along] - scale
      return Number(Boolean(tree.raycastFirst(ray, DoubleSide)))
    }).join('')
  }
  /** @type {() => Measure<Trace>} - Outlines and samples of the built surface. */
  trace() {
    if (!this.tree) {
      return Profile.untraced
    }
    const {none, one, most, stride} = Profile.limits,
      {front, side, top} = Profile.views,
      corners = new Set(this.index),
      ids = Array.from({length: this.world.length / stride}, (unused, id) => id).filter(id =>
        corners.has(id)
      ),
      kept = Math.min(ids.length, most),
      outline = {front: this.mask(front), side: this.mask(side), top: this.mask(top)},
      /** @type {Sample[]} */
      samples = Array.from({length: kept}, (unused, at) => {
        const vertex = ids[Math.floor((at * ids.length) / kept)] ?? none,
          world = this.world.subarray(vertex * stride, (vertex + one) * stride)
        return {vertex, world: Profile.point.parse([...world])}
      })
    return {value: {distances: points => this.distances(points), outline, samples}}
  }
  static count = z.int().nonnegative()
  static flag = Profile.count.max(Profile.limits.one)
  static number = z.number()
  static pair = z.tuple([Profile.number, Profile.number])
  static triple = z.tuple([Profile.number, Profile.number, Profile.number]).readonly()
  static bounds = z
    .tuple([Profile.triple, Profile.triple])
    .readonly()
    .refine(([min, max]) => min.every((at, axis) => at <= (max[axis] ?? at)))
  static moved = {
    offset: Profile.pair,
    rotation: Profile.number,
    scale: Profile.pair,
    texCoord: Profile.count
  }
  static binding = z.strictObject(Profile.moved).optional()
  static bindings = z.strictObject({
    baseColorTexture: Profile.binding,
    emissiveTexture: Profile.binding,
    metallicRoughnessTexture: Profile.binding,
    normalTexture: Profile.binding,
    occlusionTexture: Profile.binding
  })
  static factors = z.strictObject({
    alphaCutoff: Profile.number,
    alphaMode: z.enum(['OPAQUE', 'MASK', 'BLEND']),
    baseColor: z.tuple([Profile.number, Profile.number, Profile.number, Profile.number]),
    doubleSided: z.boolean(),
    emissive: Profile.triple,
    metallic: Profile.number,
    normalScale: Profile.number,
    occlusionStrength: Profile.number,
    roughness: Profile.number
  })
  static material = z.strictObject({bindings: Profile.bindings, factors: Profile.factors})
  static counts = z.strictObject({
    joints: Profile.count,
    materials: Profile.flag,
    morphs: Profile.count,
    normals: Profile.flag,
    tangents: Profile.flag,
    triangles: Profile.count,
    uvSets: Profile.count,
    vertices: Profile.count
  })
  static mask = z.string().regex(/^[01]{1024}$/u)
  static outline = z.strictObject({front: Profile.mask, side: Profile.mask, top: Profile.mask})
  static point = z.tuple([z.float32(), z.float32(), z.float32()]).readonly()
  static sample = z.strictObject({vertex: Profile.count, world: Profile.point}).readonly()
  static samples = z.array(Profile.sample).min(Profile.limits.one).max(Profile.limits.most).readonly()
  static reason = z.string().max(Profile.limits.text)
  static unknown = z.strictObject({unknown: Profile.reason})
  /** @type {<S extends z.ZodType>(value: S) => z.ZodUnion<[z.ZodObject<{value: S}, z.core.$strict>, typeof Profile.unknown]>} */
  static measure = value => z.union([z.strictObject({value}), Profile.unknown])
  static side = z.strictObject({
    counts: Profile.measure(Profile.counts),
    id: Profile.id,
    material: Profile.measure(Profile.material),
    outline: Profile.measure(Profile.outline),
    samples: Profile.measure(Profile.samples),
    version: z.literal(Profile.limits.one),
    worldBounds: Profile.measure(Profile.bounds)
  })
  /**
   * Trace a surface in world metres. An empty `index` means sequential corners. Never mutates its input.
   * @type {(surface: Surface) => Measure<Trace>}
   */
  static traceSurface = ({index, positions}) => {
    const {none, stride} = Profile.limits,
      count = positions.length / stride,
      // Without an index, each vertex is the next corner.
      faced = Array.from(
        {length: [index.length, count].find(Boolean) ?? none},
        (unused, at) => index[at] ?? at
      )
    if (!Number.isInteger(count) || !faced.every(id => Number.isInteger(id) && id >= none)) {
      return Profile.untraced
    }
    return new Profile({index: faced, world: positions}).trace()
  }
  /** @type {(count: number, squared: (at: number) => number) => {maximum: number, rms: number, worst: number}} */
  static spread = (count, squared) => {
    let maximum = Profile.limits.none,
      sum = Profile.limits.none,
      worst = Profile.limits.none
    for (let at = Profile.limits.none; at < count; at += Profile.limits.one) {
      const square = squared(at)
      if (square > maximum) {
        maximum = square
        worst = at
      }
      sum += square
    }
    return {maximum: Math.sqrt(maximum), rms: Math.sqrt(sum / count), worst}
  }
  /** @type {(trace: Trace, samples: readonly Sample[]) => Record<'maximum' | 'rms' | 'samples' | 'vertex', number>} */
  static reach = (trace, samples) => {
    const distances = trace.distances(samples),
      squared = distances.map(metres => metres ** Profile.limits.two),
      {maximum, rms, worst} = Profile.spread(squared.length, at => squared[at] ?? Number.NaN),
      {[worst]: farthest = {vertex: Profile.limits.none}} = samples
    return {maximum, rms, samples: distances.length, vertex: farthest.vertex}
  }
  /** @type {(first: string, second: string) => number | string} - Intersection over union of two masks. */
  static overlap = (first, second) => {
    if (!first.includes('1') || !second.includes('1')) {
      return 'unknown'
    }
    const sides = Array.from(first, (bit, at) => Number(bit) + Number(second[at]))
    return sides.filter(both => both === Profile.limits.two).length / sides.filter(Boolean).length
  }
  /** @type {<V extends object, W extends object, R>(a: Measure<V>, b: Measure<W>, change: (x: V, y: W) => R) => R | {unknown: string}} */
  static either = (reference, candidate, change) => {
    if ('unknown' in reference) {
      return {unknown: `Reference: ${reference.unknown}`}
    }
    if ('unknown' in candidate) {
      return {unknown: `Candidate: ${candidate.unknown}`}
    }
    return change(reference.value, candidate.value)
  }
  /** @type {(materials: number, primitive: Readonly<{attributes: Readonly<object>, material?: number | undefined}>, row: Readonly<{morphCount: number, skin?: Readonly<{joints: number}> | null | undefined, triangles: number, vertices: number}>) => Record<string, number>} */
  static tally = (total, {attributes, material = total}, {morphCount: morphs, skin, triangles, vertices}) => {
    const {joints} = skin ?? {joints: Profile.limits.none},
      sets = Object.keys(attributes).filter(name => /^TEXCOORD_\d+$/u.test(name))
    return {
      joints,
      materials: Number(material < total),
      morphs,
      normals: Number('NORMAL' in attributes),
      tangents: Number('TANGENT' in attributes),
      triangles,
      uvSets: sets.length,
      vertices
    }
  }
  /** @type {(surface: Measure<Surface>) => Measure<Trace>} */
  static traced = surface => {
    if ('unknown' in surface) {
      return surface
    }
    return Profile.traceSurface(surface.value)
  }
  /** @type {(trace: Measure<Trace>) => {outline: Measure<Outline>, samples: Measure<readonly Sample[]>}} */
  static split = trace => {
    if ('unknown' in trace) {
      return {outline: trace, samples: trace}
    }
    return {outline: {value: trace.value.outline}, samples: {value: trace.value.samples}}
  }
  /**
   * Trace a measured surface, and keep its vertex data and tree apart from the plain side.
   * @type {(id: string, surface: Measure<Surface>, known: Pick<Side, 'counts' | 'material' | 'worldBounds'>) => Side}
   */
  static keep = (id, surface, {counts, material, worldBounds}) => {
    const live = Profile.traced(surface),
      {outline, samples} = Profile.split(live),
      side = {counts, id, material, outline, samples, version: Profile.limits.one, worldBounds}
    Profile.measured.set(side, {surface, trace: live})
    return side
  }
  /**
   * Validate both sides, then compare their counts, outlines and sampled distances. Invalid data throws.
   * @type {(reference: Side, candidate: Side) => {areas: Record<string, {value: object} | {unknown: string}>, now: Live, old: Live,
   *   first: z.infer<typeof Profile.side>, second: z.infer<typeof Profile.side>}}
   */
  static read = (reference, candidate) => {
    const {absent, either, measured, overlap, reach} = Profile,
      first = Profile.side.parse(reference),
      now = measured.get(candidate) ?? {surface: absent, trace: absent},
      old = measured.get(reference) ?? {surface: absent, trace: absent},
      second = Profile.side.parse(candidate),
      verdicts = {
        counts: either(first.counts, second.counts, (before, after) => ({
          value: {counts: {candidate: after, reference: before}}
        })),
        distanceToCandidate: either(first.samples, now.trace, (samples, trace) => ({
          value: {distanceToCandidate: reach(trace, samples)}
        })),
        distanceToReference: either(old.trace, second.samples, (trace, samples) => ({
          value: {distanceToReference: reach(trace, samples)}
        })),
        // An outline ignores position and size, so it is never reported without the bounds.
        outline: either(first.worldBounds, second.worldBounds, () =>
          either(first.outline, second.outline, (before, after) => ({
            value: {
              outline: {
                front: overlap(before.front, after.front),
                side: overlap(before.side, after.side),
                top: overlap(before.top, after.top)
              }
            }
          }))
        )
      }
    return {areas: verdicts, first, now, old, second}
  }
}

export const {either, id: idSchema, keep: keepSide, read: readSides, spread, tally, traceSurface} = Profile
