import {Box3, Vector3} from 'three'
import {glbScene} from './geometry.js'
import {z} from 'zod'

/** @template {object} V @typedef {Readonly<{value: V}> | Readonly<{unknown: string}>} Measure A value, or why there is none. */
/** @typedef {readonly [readonly [number, number, number], readonly [number, number, number]]} Bounds World metres. */
/** @typedef {Readonly<Record<'index' | 'positions', Readonly<ArrayLike<number>>>>} Surface World metres. */
/** @typedef {Readonly<Record<string, readonly number[] | null>>} Maps Image sizes by texture channel. */
/** @typedef {Readonly<Record<'bindings' | 'factors', Readonly<Record<string, unknown>>>>} Material */
/** @typedef {Readonly<{id: string, material: Measure<Material>, surface: Measure<Surface>, worldBounds: Measure<Bounds>}>} Side */
/** @typedef {Readonly<{bytes: Readonly<ArrayLike<number> & {byteLength: number}>, id: string, inspect: (bytes: unknown, query: Readonly<{id: string}>) => unknown}>} Selection */
/** @typedef {{candidate: string, reference: string, units: string, version: number, unknown: Record<string, string>, boundsDelta?: number[][],
 *   scaleRatio?: (number | string)[], material?: Record<'bindings' | 'factors', string[]>, displacement?: Record<'maximum' | 'rms' | 'vertices', number>}} Comparison */
class Part {
  static limits = {corners: 3, cutoff: 0.5, flat: 1e-6, id: 96, missing: -1, none: 0, one: 1, uv: 2}
  static index = z.int().nonnegative()
  static optional = Part.index.optional()
  static number = z.number()
  static single = Part.number.overwrite(Math.fround)
  static amount = Part.single.default(Part.limits.one)
  static record = z.record(z.string(), z.unknown()).readonly()
  static triple = z.tuple([Part.number, Part.number, Part.number]).readonly()
  static pattern = /^node:\d+\/primitive:\d+$/u
  static id = z.string().max(Part.limits.id).regex(Part.pattern)
  /** @type {z.ZodType<(bytes: unknown, query: Readonly<{id: string}>) => unknown>} */
  static inspect = z.custom(value => typeof value === 'function')
  static input = z.strictObject({bytes: z.instanceof(Uint8Array), id: Part.id, inspect: Part.inspect})
  static rows = {rows: z.array(z.looseObject({id: z.string()}).readonly())}
  static report = z.object({source: z.literal('glb'), version: z.literal(Part.limits.one)}).extend(Part.rows)
  static bounds = z.tuple([Part.triple, Part.triple]).readonly()
  static maps = {maps: z.record(z.string(), z.array(Part.number).readonly().nullable()).readonly()}
  static counts = {invalidVertices: Part.index, vertices: Part.index, worldBounds: Part.bounds}
  static row = z.object(Part.counts).extend({material: z.object(Part.maps)})
  static links = {indices: Part.optional, material: Part.optional, targets: z.unknown().optional()}
  static uses = {attributes: z.record(z.string(), Part.index), extensions: Part.record.default({})}
  static primitive = z.object(Part.uses).extend(Part.links)
  static lists = {
    materials: z.array(Part.record).default([]),
    meshes: z.array(z.object({primitives: z.array(Part.primitive)})).default([]),
    nodes: z.array(z.object({mesh: Part.optional, skin: Part.optional}))
  }
  // Material settings, with the glTF defaults for omitted ones and 32-bit numbers as renderers use.
  static offset = z.tuple([Part.single, Part.single]).readonly().default([Part.limits.none, Part.limits.none])
  static scale = z.tuple([Part.single, Part.single]).readonly().default([Part.limits.one, Part.limits.one])
  static turn = Part.single.default(Part.limits.none)
  static shift = {offset: Part.offset, rotation: Part.turn, scale: Part.scale, texCoord: Part.optional}
  static transform = z.object(Part.shift).readonly().prefault({})
  static moved = z.looseObject({KHR_texture_transform: Part.transform}).readonly().prefault({})
  static set = Part.index.default(Part.limits.none)
  static sampled = {extensions: Part.moved, scale: Part.amount, strength: Part.amount, texCoord: Part.set}
  static slot = z.object(Part.sampled).extend({index: Part.index}).readonly().optional()
  static glow = z.tuple([Part.single, Part.single, Part.single]).readonly()
  static color = z.tuple([Part.single, Part.single, Part.single, Part.single]).readonly()
  static white = Part.color.default([Part.limits.one, Part.limits.one, Part.limits.one, Part.limits.one])
  static pbr = {baseColorFactor: Part.white, metallicFactor: Part.amount, roughnessFactor: Part.amount}
  static images = {baseColorTexture: Part.slot, metallicRoughnessTexture: Part.slot}
  static scalars = {
    alphaCutoff: Part.single.default(Part.limits.cutoff),
    alphaMode: z.enum(['OPAQUE', 'MASK', 'BLEND']).default('OPAQUE'),
    doubleSided: z.boolean().default(false),
    emissiveFactor: Part.glow.default([Part.limits.none, Part.limits.none, Part.limits.none]),
    emissiveTexture: Part.slot,
    extensions: Part.record.default({}),
    normalTexture: Part.slot,
    occlusionTexture: Part.slot,
    pbrMetallicRoughness: z.looseObject(Part.pbr).extend(Part.images).readonly().prefault({})
  }
  static settings = z.object(Part.scalars).readonly()
  /** @param {unknown} input - The measurePart request. */
  constructor(input) {
    const {bytes, id, inspect} = Part.input.parse(input),
      [node = Part.limits.missing, order = Part.limits.missing] = (id.match(/\d+/gu) ?? []).map(Number),
      scene = glbScene(bytes),
      tree = z.object(Part.lists).parse(scene.raw),
      {mesh = Part.limits.missing, skin} = tree.nodes[node] ?? {},
      {primitives} = tree.meshes[mesh] ?? {primitives: []}
    this.primitive = primitives[order] ?? {attributes: {}, extensions: {}}
    this.skinned = typeof skin === 'number'
    this.index = node
    this.materials = tree.materials
    this.id = id
    this.report = inspect(bytes, {id})
    this.scene = scene
  }
  row() {
    const {rows} = Part.report.safeParse(this.report).data ?? {rows: []},
      found = rows.find(entry => entry.id === this.id),
      row = Part.row.safeParse(found).data
    if (!found) {
      return 'The report is unusable or does not list this component.'
    }
    if ('unavailable' in found) {
      return 'The inspector could not measure this component.'
    }
    if (!row) {
      return 'The report has no usable measurements for this component.'
    }
    if (row.invalidVertices > Part.limits.none) {
      return 'Some vertices are not finite.'
    }
    return row
  }
  /** @type {() => Measure<Surface>} */
  surface() {
    const {primitive, scene} = this
    if (this.skinned || 'targets' in primitive) {
      return {unknown: 'Skin or morph targets: a matched pose is needed.'}
    }
    try {
      const {POSITION = Part.limits.missing} = primitive.attributes,
        positions = scene.values(POSITION, Part.limits.corners),
        /** @type {{index: ArrayLike<number>, positions: ArrayLike<number>}} */
        value = {index: [], positions}
      if ('indices' in primitive) {
        value.index = scene.values(primitive.indices, Part.limits.one, 'index')
      }
      scene.pose(this.index, primitive, positions)
      return {value}
    } catch {
      return {unknown: 'Positions or indices could not be decoded.'}
    }
  }
  /** @type {(set: number, vertices: number) => boolean} */
  hasUV(set, vertices) {
    const {[`TEXCOORD_${set}`]: accessor = Part.limits.missing} = this.primitive.attributes
    try {
      const pairs = this.scene.values(accessor, Part.limits.uv)
      return pairs.length === vertices * Part.limits.uv && pairs.every(value => Number.isFinite(value))
    } catch {
      return false
    }
  }
  /** @type {(maps: Maps, vertices: number) => Measure<Material>} */
  material(maps, vertices) {
    const {attributes, extensions, material: number = this.materials.length} = this.primitive,
      colored = Object.keys(attributes).some(at => at.startsWith('COLOR_')),
      // An omitted index reads as the glTF default material.
      material = Part.settings.parse(this.materials.at(number) ?? {}),
      others = [extensions, material.extensions].flatMap(bag => Object.keys(bag))
    if ('material' in this.primitive && number >= this.materials.length) {
      return {unknown: 'The material index is missing.'}
    }
    if (colored || others.length > Part.limits.none || 'extensions' in material.pbrMetallicRoughness) {
      return {unknown: 'Vertex colors, primitive extensions and material extensions are not compared.'}
    }
    return this.bindings(material, maps, vertices)
  }
  /** @type {(material: z.infer<typeof Part.settings>, maps: Maps, vertices: number) => Measure<Material>} */
  bindings(material, maps, vertices) {
    const {emissiveTexture, normalTexture, occlusionTexture, pbrMetallicRoughness: pbr} = material,
      {baseColorTexture, metallicRoughnessTexture} = pbr,
      {alphaCutoff, alphaMode, doubleSided, emissiveFactor: emissive} = material,
      {baseColorFactor: baseColor, metallicFactor: metallic, roughnessFactor: roughness} = pbr,
      {scale: normalScale} = normalTexture ?? {scale: Part.limits.one},
      {strength: occlusionStrength} = occlusionTexture ?? {strength: Part.limits.one},
      base = {alphaCutoff, alphaMode, baseColor, doubleSided, emissive, metallic, roughness},
      /** @type {Record<string, unknown>} */
      bindings = {},
      factors = Object.assign(base, {normalScale, occlusionStrength}),
      slots = {baseColorTexture, emissiveTexture, metallicRoughnessTexture, normalTexture, occlusionTexture}
    for (const [channel, slot] of Object.entries(slots)) {
      if (slot) {
        const {offset, rotation, scale, texCoord = slot.texCoord} = slot.extensions.KHR_texture_transform
        if (Object.keys(slot.extensions).length > Part.limits.one) {
          return {unknown: `The ${channel} has an extension that is not compared.`}
        }
        if (!maps[channel] || !this.hasUV(texCoord, vertices)) {
          return {unknown: `The ${channel} image or UV set is missing or unreadable.`}
        }
        bindings[channel] = {offset, rotation, scale, texCoord}
      }
    }
    return {value: {bindings, factors}}
  }
  /** @type {(size: number, other: number, slack: number) => number | string} */
  static ratio = (size, other, slack) => {
    if (size > slack) {
      return (other * Number(other > slack)) / size
    }
    if (other > slack) {
      return 'unknown'
    }
    return Part.limits.one
  }
  /** @type {(reference: Bounds, candidate: Bounds) => {value: object}} */
  static boundsChange = ([min, max], [low, high]) => {
    const box = new Box3(new Vector3(...min), new Vector3(...max)),
      other = new Box3(new Vector3(...low), new Vector3(...high)),
      size = box.getSize(new Vector3()),
      // Rotation round-off: an extent within 1e-6 of the largest absolute coordinate counts as flat.
      slack = Part.limits.flat * Math.max(...[...min, ...max, ...low, ...high].map(at => Math.abs(at))),
      span = other.getSize(new Vector3())
    return {
      value: {
        boundsDelta: [other.min.sub(box.min).toArray(), other.max.sub(box.max).toArray()],
        scaleRatio: size.toArray().map((extent, axis) => Part.ratio(extent, span.getComponent(axis), slack))
      }
    }
  }
  /** @type {(reference: Surface, candidate: Surface) => Measure<object>} */
  static displacementChange = ({index, positions}, candidate) => {
    if (!(positions.length > Part.limits.none && candidate.positions.length > Part.limits.none)) {
      return {unknown: 'Vertex positions are missing.'}
    }
    if (positions.length !== candidate.positions.length) {
      return {unknown: 'Vertex correspondence changed.'}
    }
    const same = Array.prototype.every.call(index, (value, at) => value === candidate.index[at])
    if (!same || index.length !== candidate.index.length) {
      return {unknown: 'Face correspondence changed.'}
    }
    return {value: {displacement: Part.distances(positions, candidate.positions)}}
  }
  /** @type {(first: Readonly<ArrayLike<number>>, second: Readonly<ArrayLike<number>>) => object} */
  static distances = (first, second) => {
    const from = new Vector3(),
      to = new Vector3(),
      vertices = first.length / Part.limits.corners
    let maximum = Part.limits.none,
      sum = Part.limits.none
    for (let offset = Part.limits.none; offset < first.length; offset += Part.limits.corners) {
      const squared = from.fromArray(first, offset).distanceToSquared(to.fromArray(second, offset))
      maximum = Math.max(maximum, Math.sqrt(squared))
      sum += squared
    }
    return {maximum, rms: Math.sqrt(sum / vertices), vertices}
  }
  /** @type {(first: Material, second: Material) => {value: object}} */
  static materialChange = (first, second) => {
    /** @type {(key: keyof Material) => string[]} */
    const changed = key => {
        const names = new Set([...Object.keys(first[key]), ...Object.keys(second[key])])
        return [...names].filter(id => JSON.stringify(first[key][id]) !== JSON.stringify(second[key][id]))
      },
      masked = [first, second].some(side => side.factors.alphaMode === 'MASK'),
      visible = changed('factors').filter(name => masked || name !== 'alphaCutoff')
    return {value: {material: {bindings: changed('bindings'), factors: visible}}}
  }
  /** @type {<V extends object, R>(a: Measure<V>, b: Measure<V>, change: (x: V, y: V) => R) => R | {unknown: string}} */
  static either = (reference, candidate, change) => {
    if ('unknown' in reference) {
      return {unknown: `Reference: ${reference.unknown}`}
    }
    if ('unknown' in candidate) {
      return {unknown: `Candidate: ${candidate.unknown}`}
    }
    return change(reference.value, candidate.value)
  }
  /** @type {(input: Selection) => Side} */
  static measure = input => {
    const part = new Part(input),
      row = part.row()
    if (typeof row === 'string') {
      const unknown = {unknown: row}
      return {id: part.id, material: unknown, surface: unknown, worldBounds: unknown}
    }
    return {
      id: part.id,
      material: part.material(row.material.maps, row.vertices),
      surface: part.surface(),
      worldBounds: {value: row.worldBounds}
    }
  }
  /** @type {(reference: Side, candidate: Side) => Comparison} */
  static compare = (reference, candidate) => {
    const outcomes = {
        bounds: Part.either(reference.worldBounds, candidate.worldBounds, Part.boundsChange),
        displacement: Part.either(reference.surface, candidate.surface, Part.displacementChange),
        material: Part.either(reference.material, candidate.material, Part.materialChange)
      },
      /** @type {Comparison} */
      result = {candidate: candidate.id, reference: reference.id, units: 'm', unknown: {}, version: 1}
    for (const [area, outcome] of Object.entries(outcomes)) {
      if ('unknown' in outcome) {
        result.unknown[area] = outcome.unknown
      } else {
        Object.assign(result, outcome.value)
      }
    }
    return result
  }
}

/**
 * Compare two `measurePart` results, candidate against reference: metres, unitless ratios, changed names.
 * @param {Side} reference - The approved side.
 * @param {Side} candidate - The changed side.
 * @returns {Comparison} Unmeasured areas are left out and explained in `unknown`.
 */
const compareParts = Part.compare,
  /**
   * Measure one GLB primitive in world metres, Y up. Its arguments are not changed.
   * @param input - GLB bytes, `node:N/primitive:M` (96 max) and the inspector, such as `inspectGLB`.
   * @returns {Side} Each part is a value or why it is unknown.
   * @throws {Error} For an invalid request or ID, bytes that are not a GLB or malformed material fields, and whatever `inspect` throws.
   */
  measurePart = Part.measure

export {compareParts, measurePart}
