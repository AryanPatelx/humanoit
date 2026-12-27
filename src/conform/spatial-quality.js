import {DoubleSide, MathUtils, Ray, Triangle, Vector3} from 'three'
import {clearance, prepareSurface} from './surface-clearance.js'
import {inspectSurface} from './inspection.js'
import {z} from 'zod'

/**
 * @typedef {Readonly<{world:ArrayLike<number>,index?:ArrayLike<number>}>} Surface
 * @typedef {Readonly<{closed:boolean,surface:Surface}>} Target
 * @typedef {Readonly<{closed?:boolean,faces?:readonly number[],against?:Target}>} Query
 * @typedef {Readonly<{face:number,vertices:readonly number[],creaseDegrees?:number}>} Face
 * @typedef {{unavailable:string}} Unknown
 * @typedef {z.infer<typeof Component.topologySchema>['topology']} Topology
 * @typedef {{faceCount:number,selection:{faces:Face[]},peakCrease?:{degrees:number},topology:Topology}} Shape
 * @typedef {{shape:Shape|Unknown,wall:Wall|Unknown,penetration?:Depth|Unknown}} Evidence
 * @typedef {{depth:number,method:string,samples:number,sourceFaces:number[],sourceFace?:number,sourceVertex:number,targetWorld:readonly number[],world:readonly number[]}} Depth
 * @typedef {{minSpan:Chord,rays:number}} Wall
 * @typedef {Readonly<{face:number,metres:number,opposite:number}>} Chord
 */

class Component {
  static limits = {first: 0, maxFaces: 200_000, maxSamples: 128, maxVertices: 250_000, stride: 3, unit: 1}
  static topologySchema = z.object({
    topology: z.object({
      boundaryEdges: z.int(),
      degenerate: z.int(),
      nonManifoldEdges: z.int(),
      skipped: z.int()
    })
  })
  static pointSchema = z.array(z.number())
  static resultSchema = z.object({
    deepest: z
      .object({
        distance: z.number(),
        targetWorld: Component.pointSchema,
        vertex: z.int(),
        world: Component.pointSchema
      })
      .nullable(),
    method: z.string(),
    samples: z.int()
  })
  /** @param {Surface} surface - World coordinates in metres and optional triangle indices. */
  constructor({index, world}) {
    this.world = world
    this.index = index
    this.count = world.length / Component.limits.stride
    const {length = this.count} = index ?? {}
    this.faces = length / Component.limits.stride
  }
  valid() {
    const {count, faces, index, world} = this
    return (
      Number.isInteger(count) &&
      count >= Component.limits.stride &&
      count <= Component.limits.maxVertices &&
      Number.isInteger(faces) &&
      faces > Component.limits.first &&
      faces <= Component.limits.maxFaces &&
      this.finite(world, index)
    )
  }
  /** @param {ArrayLike<number>} world - Source positions.
   * @param {ArrayLike<number>} [index] - Optional CPU index.
   * @returns {boolean} Whether native geometry buffers can be read safely. */
  finite(world, index) {
    return (
      (world instanceof Float32Array || world instanceof Float64Array) &&
      world.every(value => Number.isFinite(value)) &&
      (!index ||
        ((index instanceof Uint16Array || index instanceof Uint32Array || index instanceof Int32Array) &&
          index.every(id => id >= Component.limits.first && id < this.count)))
    )
  }
  topology() {
    const {index, world} = this
    return Component.topologySchema.parse(inspectSurface({bind: false, index, local: world, world}, {}, true))
      .topology
  }
  /** @param {Readonly<Topology>} topology - Native counts. @returns {boolean} Whether all closed-surface prerequisites hold. */
  static closed(topology) {
    return Object.values(topology).every(value => value === Component.limits.first)
  }
  /** @param {readonly number[]} [faces] - IDs in source order. @returns {readonly number[]} Distinct valid source IDs or an empty list for invalid input. */
  select(faces) {
    if (faces) {
      if (
        faces.length > Component.limits.maxSamples ||
        new Set(faces).size !== faces.length ||
        faces.some(id => !Number.isInteger(id) || id < Component.limits.first || id >= this.faces)
      ) {
        return []
      }
      return faces
    }
    const size = Math.min(this.faces, Component.limits.maxSamples)
    return Array.from({length: size}, (unused, sample) => Math.floor((sample * this.faces) / size))
  }
  /** @param {number} corner - Checked source corner. @returns {number} Original vertex index. */
  vertex(corner) {
    if (!this.index) {
      return corner
    }
    return this.index[corner] ?? corner
  }
  /** @param {number} face - Source triangle. @returns {[number,number,number]} The three vertex IDs. */
  vertices(face) {
    const start = face * Component.limits.stride
    return [
      this.vertex(start),
      this.vertex(start + Component.limits.unit),
      this.vertex(start + Component.limits.stride - Component.limits.unit)
    ]
  }
  /** @param {number} face - Source triangle. @returns {Triangle} World-space triangle. */
  triangle(face) {
    const [left, middle, right] = this.vertices(face)
    return new Triangle(this.point(left), this.point(middle), this.point(right))
  }
  /** @param {number} id - Original vertex. @returns {Vector3} Position in world metres. */
  point(id) {
    return new Vector3().fromArray(this.world, id * Component.limits.stride)
  }
  /** @param {number} face - Original triangle. @returns {number[]} Undirected edge keys using the vertex count as radix. */
  edges(face) {
    const [left, middle, right] = this.vertices(face)
    return [this.key(left, middle), this.key(middle, right), this.key(right, left)]
  }
  /** @param {number} start - Vertex ID.
   * @param {number} end - Vertex ID.
   * @returns {number} Edge key. */
  key(start, end) {
    return Math.min(start, end) * this.count + Math.max(start, end)
  }
  /** @param {readonly number[]} ids - Source face sample. @returns {Map<number,number[]>} Only retain edges adjacent to sampled faces. */
  adjacent(ids) {
    /** @type {Map<number,number[]>} */
    const edges = new Map()
    for (const key of ids.flatMap(face => this.edges(face))) {
      edges.set(key, [])
    }
    for (let face = Component.limits.first; face < this.faces; face += Component.limits.unit) {
      for (const key of this.edges(face)) {
        const bucket = edges.get(key)
        if (bucket) {
          bucket.push(face)
        }
      }
    }
    return edges
  }
  /** @param {readonly number[]} ids - Source IDs. @returns {Face[]} Largest angle between normals across each selected face. */
  creases(ids) {
    const edges = this.adjacent(ids)
    return ids.map(face => {
      const normal = this.triangle(face).getNormal(new Vector3()),
        values = [],
        vertices = this.vertices(face)
      for (const key of this.edges(face)) {
        for (const other of edges.get(key) ?? []) {
          if (other !== face) {
            const neighbor = this.triangle(other).getNormal(new Vector3())
            values.push(MathUtils.radToDeg(normal.angleTo(neighbor)))
          }
        }
      }
      if (values.length > Component.limits.first) {
        return {creaseDegrees: Math.max(...values), face, vertices}
      }
      return {face, vertices}
    })
  }
  /** @param {readonly number[]} ids - Checked source IDs. @returns {Wall|Unknown} Minimum sampled normal chord in either direction. */
  wall(ids) {
    const offset = 1e-7,
      sides = 2,
      spans = [],
      tree = prepareSurface({index: this.index, world: this.world})
    if (!tree) {
      return {unavailable: 'Cannot prepare surface.'}
    }
    for (const face of ids) {
      const triangle = this.triangle(face)
      for (const sign of [Component.limits.unit, -Component.limits.unit]) {
        const center = triangle.getMidpoint(new Vector3()),
          direction = triangle.getNormal(new Vector3()).multiplyScalar(sign),
          hit = tree.raycastFirst(new Ray(center, direction), DoubleSide, offset)
        if (hit && typeof hit.faceIndex === 'number' && hit.faceIndex !== face) {
          spans.push({face, metres: hit.distance, opposite: hit.faceIndex})
        }
      }
    }
    return Component.minimum(spans, ids.length * sides)
  }
  /** @param {readonly Chord[]} spans - Measured chords.
   * @param {number} rays - Directions tried.
   * @returns {Wall|Unknown} Smallest measured chord. */
  static minimum(spans, rays) {
    if (spans.length === Component.limits.first) {
      return {unavailable: 'No opposite face found.'}
    }
    const minSpan = spans.reduce((best, value) => {
      if (value.metres < best.metres) {
        return value
      }
      return best
    })
    return {minSpan, rays}
  }
  /** @param {readonly number[]} ids - Sampled source faces.
   * @param {Target} target - Target in the same world frame.
   * @returns {Depth|Unknown} Positive samples only. */
  depth(ids, target) {
    const other = new Component(target.surface)
    if (!target.closed || !other.valid() || !Component.closed(other.topology())) {
      return {unavailable: 'Need a closed, valid target.'}
    }
    return this.sample(ids, other)
  }
  /** @param {readonly number[]} ids - Original face IDs.
   * @param {Surface} other - Validated target.
   * @returns {Depth|Unknown} All selected faces sharing the sampled vertex. */
  sample(ids, other) {
    const index = Uint32Array.from(ids.flatMap(face => this.vertices(face))),
      parsed = Component.resultSchema.safeParse(
        clearance({index, world: this.world}, prepareSurface({index: other.index, world: other.world}), true)
      )
    if (!parsed.success || !parsed.data.deepest) {
      return {unavailable: 'No confirmed inside sample.'}
    }
    return this.evidence(ids, parsed.data.deepest, parsed.data)
  }
  /** @param {readonly number[]} ids - Selected faces.
   * @param {Readonly<{distance:number,targetWorld:readonly number[],vertex:number,world:readonly number[]}>} point - Deepest sample.
   * @param {Readonly<{method:string,samples:number}>} data - Sampling details.
   * @returns {Depth} Only identify one face when unambiguous. */
  evidence(ids, {distance: depth, targetWorld, vertex: sourceVertex, world}, {method, samples}) {
    const sourceFaces = ids.filter(face => this.vertices(face).includes(sourceVertex)),
      value = {depth, method, samples, sourceFaces, sourceVertex, targetWorld, world}
    if (sourceFaces.length === Component.limits.unit) {
      return Object.assign(value, {sourceFace: sourceFaces[Component.limits.first]})
    }
    return value
  }
  /** @param {readonly number[]} ids - Selected faces.
   * @param {Query} options - Component hints.
   * @returns {Evidence} A crease requires an adjacent pair of valid faces. */
  measure(ids, options) {
    if (ids.length === Component.limits.first) {
      return {
        shape: {unavailable: 'Choose 1 to 128 distinct face IDs.'},
        wall: {unavailable: 'Invalid selection.'}
      }
    }
    const topology = this.topology()
    if (topology.degenerate > Component.limits.first || topology.nonManifoldEdges > Component.limits.first) {
      return {
        shape: {faceCount: this.faces, selection: {faces: []}, topology},
        wall: {unavailable: 'Need a closed non-degenerate manifold.'}
      }
    }
    return this.report(ids, topology, options)
  }
  /** @param {readonly number[]} ids - Selected faces.
   * @param {Readonly<Topology>} topology - Native counts.
   * @param {Query} options - Component hints.
   * @returns {Evidence} Local measurements. */
  report(ids, topology, options) {
    const faces = this.creases(ids),
      shape = {faceCount: this.faces, selection: {faces}, topology},
      values = faces.flatMap(face => face.creaseDegrees ?? [])
    /** @type {Wall|Unknown} */
    let wall = {unavailable: 'Requires a closed surface.'}
    if (values.length > Component.limits.first) {
      Object.assign(shape, {peakCrease: {degrees: Math.max(...values)}})
    }
    if (options.closed === true && Component.closed(topology)) {
      wall = this.wall(ids)
    }
    if (options.against) {
      return {penetration: this.depth(ids, options.against), shape, wall}
    }
    return {shape, wall}
  }
}
/** @param {Surface} surface - World coordinates in metres.
 * @param {Query} [options] - Source face IDs and optional target.
 * @returns {Evidence} Bounded geometric evidence.
 */
export const inspectSpatialQuality = (surface, options = {}) => {
  const mesh = new Component(surface)
  if (!mesh.valid()) {
    return {
      shape: {unavailable: 'Invalid surface or size limit exceeded.'},
      wall: {unavailable: 'Invalid surface.'}
    }
  }
  return mesh.measure(mesh.select(options.faces), options)
}
