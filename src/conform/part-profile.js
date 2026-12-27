// A measured side of a part comparison as bounded data, and its checks.
import {z} from 'zod'

/** @template {object} V @typedef {Readonly<{value: V}> | Readonly<{unknown: string}>} Measure A value, or why there is none. */
/** @typedef {readonly [readonly [number, number, number], readonly [number, number, number]]} Bounds World metres. */
/** @typedef {Readonly<Record<'index' | 'positions', Readonly<ArrayLike<number>>>>} Surface World metres. */
/** @typedef {Readonly<Record<'bindings' | 'factors', Readonly<Record<string, unknown>>>>} Material */
// What JSON does not keep: the vertex data of a side measured here.
/** @typedef {{readonly surface: Measure<Surface>}} Live */
/** @typedef {Readonly<{version: number, id: string, worldBounds: Measure<Bounds>, material: Measure<Material>,
 *   counts: Measure<Readonly<Record<string, number>>>}>} Side */
/** The checks of a measured side, and the side's plain data form. */
class Profile {
  static limits = {id: 96, none: 0, one: 1, text: 200}
  /** @type {WeakMap<Side, Live>} */
  static measured = new WeakMap()
  static absent = {unknown: 'This side was kept as data, so it has no surface.'}
  /** @param {Measure<Surface>} surface - World metres, or why there is none. */
  constructor(surface) {
    this.surface = surface
  }
  static id = z
    .string()
    .max(Profile.limits.id)
    .regex(/^node:\d+\/primitive:\d+$/u)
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
  static reason = z.string().max(Profile.limits.text)
  static unknown = z.strictObject({unknown: Profile.reason})
  /** @type {<S extends z.ZodType>(value: S) => z.ZodUnion<[z.ZodObject<{value: S}, z.core.$strict>, typeof Profile.unknown]>} */
  static measure = value => z.union([z.strictObject({value}), Profile.unknown])
  static side = z.strictObject({
    counts: Profile.measure(Profile.counts),
    id: Profile.id,
    material: Profile.measure(Profile.material),
    version: z.literal(Profile.limits.one),
    worldBounds: Profile.measure(Profile.bounds)
  })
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
  /**
   * Keep a measured surface apart from the plain side.
   * @type {(id: string, surface: Measure<Surface>, known: Pick<Side, 'counts' | 'material' | 'worldBounds'>) => Side}
   */
  static keep = (id, surface, {counts, material, worldBounds}) => {
    const side = {counts, id, material, version: Profile.limits.one, worldBounds}
    Profile.measured.set(side, new Profile(surface))
    return side
  }
  /**
   * Validate both sides, then compare their counts. Invalid data throws.
   * @type {(reference: Side, candidate: Side) => {areas: Record<string, {value: object} | {unknown: string}>, now: Live, old: Live,
   *   first: z.infer<typeof Profile.side>, second: z.infer<typeof Profile.side>}}
   */
  static read = (reference, candidate) => {
    const {absent, either, measured} = Profile,
      first = Profile.side.parse(reference),
      now = measured.get(candidate) ?? new Profile(absent),
      old = measured.get(reference) ?? new Profile(absent),
      second = Profile.side.parse(candidate),
      tallies = either(first.counts, second.counts, (before, after) => ({
        value: {counts: {candidate: after, reference: before}}
      }))
    return {areas: {counts: tallies}, first, now, old, second}
  }
}

export const {either, id: idSchema, keep: keepSide, read: readSides, tally} = Profile
