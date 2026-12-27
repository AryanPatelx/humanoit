import {DiscreteInterpolant, LinearInterpolant, Quaternion, QuaternionLinearInterpolant} from 'three'
import {z} from 'zod'

/**
 * @typedef {Readonly<{matrix?:unknown,mesh?:unknown}>} Target
 * @typedef {Readonly<{animations?:unknown,accessors?:unknown,meshes?:unknown}>} Document
 * @typedef {Readonly<{raw:Document,nodes:readonly Target[],values:(index:number,width:number)=>Float32Array|Uint32Array}>} Scene
 * @typedef {Readonly<{node:number,path:string}>} Destination
 */

// One sample owns its budget and caches. Methods keep their JSDoc types; one-var would merge helpers into one.
class ClipSample {
  static arraySchema = z.array(z.unknown())
  static indexSchema = z.int().nonnegative()
  static accessorSchema = z.object(
    {componentType: z.unknown(), count: z.int().positive(), normalized: z.boolean().default(false)},
    {error: 'Missing animation accessor'}
  )
  static channelSchema = z.object({
    sampler: ClipSample.indexSchema,
    target: z.object({
      node: ClipSample.indexSchema,
      path: z.enum(['rotation', 'scale', 'translation', 'weights'])
    })
  })
  static samplerSchema = z.object(
    {
      input: ClipSample.indexSchema,
      interpolation: z.enum(['LINEAR', 'STEP']).default('LINEAR'),
      output: ClipSample.indexSchema
    },
    {error: 'Missing animation sampler'}
  )
  static primitiveSchema = z.object({targets: ClipSample.arraySchema.nonempty()})
  static meshSchema = z.object(
    {primitives: z.tuple([ClipSample.primitiveSchema], z.unknown())},
    {error: 'Missing morph mesh'}
  )

  /** @param {Scene} scene - Private decoder for this sample. */
  constructor(scene) {
    const scalarBudget = 4_000_000
    this.remaining = scalarBudget
    this.scene = scene
    // Shared arrays are validated once. Repeating it per channel would multiply the work by 2048.
    this.accessors = ClipSample.arraySchema.parse(scene.raw.accessors)
    this.meshes = ClipSample.arraySchema.default([]).parse(scene.raw.meshes)
    /** @type {Map<number,z.infer<typeof ClipSample.meshSchema>>} */
    this.parsedMeshes = new Map()
  }

  /**
   * @param {Target} node - Node whose mesh has morph targets.
   * @returns {number} Weights per key, counted on the first primitive; glTF requires all to match.
   */
  #morphCount(node) {
    const limit = 256,
      mesh = ClipSample.indexSchema.parse(node.mesh),
      record = this.parsedMeshes.get(mesh) ?? ClipSample.meshSchema.parse(this.meshes[mesh]),
      [{targets}] = record.primitives
    if (targets.length > limit) {
      throw new Error('Too many morph targets')
    }
    this.parsedMeshes.set(mesh, record)
    return targets.length
  }

  /**
   * @param {Destination} target - Animated property.
   * @returns {{lanes:number,node:Target,width:number}} Accessor components and scalars per key.
   */
  #layout({node: position, path}) {
    const node = this.scene.nodes.at(position),
      quaternion = 4,
      scalar = 1,
      vector = 3
    if (!node || 'matrix' in node) {
      throw new Error('Unsupported animation target')
    }
    if (path === 'weights') {
      return {lanes: scalar, node, width: this.#morphCount(node)}
    }
    if (path === 'rotation') {
      return {lanes: quaternion, node, width: quaternion}
    }
    return {lanes: vector, node, width: vector}
  }

  /**
   * Check this channel's accessor shapes and the budget before decoding them.
   * @param {Readonly<{input:number,output:number}>} sampler - Accessor indices.
   * @param {number} lanes - Components per output element.
   * @param {number} width - Scalars per key.
   * @returns {{times:number[],values:number[]}} Decoded key times and outputs.
   */
  #keys({input, output}, lanes, width) {
    const float = 5126,
      keys = ClipSample.accessorSchema.parse(this.accessors[input]),
      results = ClipSample.accessorSchema.parse(this.accessors[output]),
      timeWidth = 1,
      total = keys.count * (width + timeWidth)
    // The glTF format forbids normalized floats, and the decoder would silently clamp them.
    if ([keys, results].some(({componentType, normalized}) => componentType !== float || normalized)) {
      throw new Error('Animation accessors must be plain FLOAT')
    }
    if (total > this.remaining) {
      throw new Error('Animation exceeds the scalar budget')
    }
    this.remaining -= total
    if (results.count * lanes !== keys.count * width) {
      throw new Error('Animation key count mismatch')
    }
    return {
      times: [...this.scene.values(input, timeWidth)],
      values: [...this.scene.values(output, lanes)]
    }
  }

  /**
   * Every key is checked, including rotations far from the sample time.
   * @param {string} path - Animated property.
   * @param {readonly number[]} times - Key times in seconds.
   * @param {readonly number[]} values - Output keys.
   */
  static #check(path, times, values) {
    const quaternion = 4,
      tolerance = 0.001,
      unit = 1
    // Starting just below zero also rejects a negative first key.
    let previous = -Number.MIN_VALUE
    for (const time of times) {
      if (!(time > previous && Number.isFinite(time))) {
        throw new Error('Invalid key times')
      }
      previous = time
    }
    if (!values.every(value => Number.isFinite(value))) {
      throw new Error('Non-finite key value')
    }
    if (
      path === 'rotation' &&
      times.some(
        (unused, key) =>
          Math.abs(new Quaternion().fromArray(values, key * quaternion).length() - unit) > tolerance
      )
    ) {
      throw new Error('Rotation key is not a unit quaternion')
    }
  }

  /**
   * @param {string} path - Animated property.
   * @param {string} interpolation - LINEAR or STEP.
   * @returns {typeof LinearInterpolant} Three.js interpolant, which clamps outside the key range.
   */
  static #interpolant(path, interpolation) {
    if (interpolation === 'STEP') {
      return DiscreteInterpolant
    }
    if (path === 'rotation') {
      return QuaternionLinearInterpolant
    }
    return LinearInterpolant
  }

  /**
   * @param {Destination} target - Animated property.
   * @param {unknown} entry - Raw sampler record.
   * @param {number} time - Requested seconds.
   */
  #apply(target, entry, time) {
    const record = ClipSample.samplerSchema.parse(entry),
      {lanes, node, width} = this.#layout(target),
      {times, values} = this.#keys(record, lanes, width),
      result = new Float64Array(width),
      track = new (ClipSample.#interpolant(target.path, record.interpolation))(times, values, width, result)
    ClipSample.#check(target.path, times, values)
    // Key times are float32. Unrounded, a request for the authored 1.1 would fall before that key.
    track.evaluate(Math.fround(time))
    let pose = [...result]
    if (target.path === 'rotation') {
      pose = new Quaternion().fromArray(pose).normalize().toArray()
    }
    Object.assign(node, {[target.path]: pose})
  }

  /**
   * @param {unknown} animation - Raw clip record.
   * @param {number} time - Requested seconds.
   */
  apply(animation, time) {
    const channelLimit = 2048,
      {channels, samplers} = z
        .object({
          channels: ClipSample.arraySchema.nonempty().max(channelLimit, 'Too many animation channels'),
          samplers: ClipSample.arraySchema
        })
        .parse(animation),
      targets = new Set()
    for (const channel of channels) {
      const {sampler, target} = ClipSample.channelSchema.parse(channel),
        key = JSON.stringify(target)
      if (targets.has(key)) {
        throw new Error('Duplicate animation target')
      }
      targets.add(key)
      this.#apply(target, samplers[sampler], time)
    }
  }
}

/** Optional command query field: zero-based clip index and seconds from clip start. Null is rejected. */
// One statement keeps a single export. TypeScript reads each parameter type from the comment on its arrow.
export const animationQuery = z.strictObject({clip: z.number(), time: z.number()}).optional(),
  sampleAnimation =
    /**
     * Apply a glTF clip to the node transforms and morph weights of a fresh `glbScene(bytes)` result, before any
     * world matrix is cached. Times outside a track's keys clamp to the first or last key. Only FLOAT accessors
     * with LINEAR (default) or STEP sampling are accepted. Animates translation, rotation, scale and weights, up
     * to 2048 channels, 256 morph targets and 4,000,000 scalars per sample; the decoder also caps each accessor
     * at 800,000 elements. Time is rounded to float32 like the stored keys. Values are node-local, and rotations
     * are xyzw.
     * @param {Scene} scene - Private scene. Discard it if this throws, as it may be partly posed.
     * @param {number} clip - Zero-based animation index.
     * @param {number} time - Finite, nonnegative seconds from clip start.
     * @throws {RangeError} For an invalid clip index or sample time.
     * @throws {z.ZodError} For a malformed record shape.
     * @throws {Error} For semantic or decoder failures.
     */
    (scene, clip, time) => {
      const animations = ClipSample.arraySchema.parse(scene.raw.animations)
      if (!Number.isInteger(clip) || !(clip in animations)) {
        throw new RangeError('Invalid clip index')
      }
      if (!z.number().nonnegative().safeParse(time).success) {
        throw new RangeError('Invalid sample time')
      }
      new ClipSample(scene).apply(animations[clip], time)
    },
  samplePose =
    /**
     * Pose a fresh scene at the requested instant before any world matrix is cached.
     * @param {Scene} scene - Private scene. Discard it if this throws.
     * @param {z.infer<typeof animationQuery>} instant - Without one the scene stays unposed.
     * @throws {Error} As sampleAnimation does.
     */
    (scene, instant) => {
      if (instant) {
        sampleAnimation(scene, instant.clip, instant.time)
      }
    }
