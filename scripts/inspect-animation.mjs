import {Quaternion} from 'three'
import {z} from 'zod'

/**
 * @typedef {Readonly<{matrix?:unknown,mesh?:number}>} Target
 * @typedef {Readonly<{animations?:readonly unknown[],accessors?:readonly unknown[],meshes?:readonly unknown[]}>} Document
 * @typedef {Readonly<{raw:Document,nodes:readonly Target[],values:(index:number,width:number)=>Float32Array|Uint32Array}>} Scene
 * @typedef {Readonly<{left:number,right:number,blend:number}>} Frame
 * @typedef {Readonly<z.infer<typeof ClipSample.channelSchema>['target']>} Destination
 * @typedef {Readonly<z.infer<typeof ClipSample.samplerSchema>>} Sampler
 */

// One sample owns its decode budget and set of destinations across all channels.
class ClipSample {
  static morphTargetsSchema = z.array(z.unknown())
  static primitiveSchema = z.object({targets: ClipSample.morphTargetsSchema.optional()})
  static meshSchema = z.object({primitives: z.array(ClipSample.primitiveSchema)})
  static accessorSchema = z.object({componentType: z.int(), count: z.int().positive()})
  static channelListSchema = z.array(z.unknown())
  static clipSchema = z.object({channels: z.unknown(), samplers: z.unknown()})
  static samplerListSchema = z.array(z.unknown())

  /**
   * @readonly
   * @type {unknown[]}
   */
  #accessors

  /**
   * @readonly
   * @type {unknown[]}
   */
  #animations
  static channelSchema = z.object({
    sampler: z.int().nonnegative(),
    target: z.object({
      node: z.int().nonnegative(),
      path: z.enum(['weights', 'scale', 'translation', 'rotation'])
    })
  })
  static samplerSchema = z.object({
    input: z.int().nonnegative(),
    interpolation: z.enum(['LINEAR', 'STEP']).default('LINEAR'),
    output: z.int().nonnegative()
  })

  /** @param {Scene} scene - Private decoder for this sample. */
  constructor(scene) {
    const maxElements = 4_000_000
    this.remaining = maxElements
    this.scene = scene
    this.#accessors = z.array(z.unknown()).parse(scene.raw.accessors)
    this.#animations = z.array(z.unknown()).parse(scene.raw.animations)
  }

  /**
   * @param {Target} node - Node with weights.
   * @returns {number} Number of morph weights per frame.
   */
  #weightCount(node) {
    if (typeof node.mesh !== 'number' || !Number.isInteger(node.mesh)) {
      throw new TypeError('Missing mesh')
    }
    const first = 0,
      maxWeights = 256,
      minWeights = 1,
      {primitives} = ClipSample.meshSchema.parse(
        z.array(z.unknown()).parse(this.scene.raw.meshes)[node.mesh]
      ),
      primitive = primitives.at(first)
    if (
      !primitive ||
      !Array.isArray(primitive.targets) ||
      primitive.targets.length < minWeights ||
      primitive.targets.length > maxWeights
    ) {
      throw new Error('Invalid morph count')
    }
    return primitive.targets.length
  }

  /**
   * @param {Destination} target - Animation destination.
   * @returns {{lanes:number,node:Target,width:number}} Channel layout.
   */
  #track(target) {
    const node = this.scene.nodes.at(target.node),
      quaternionWidth = 4,
      scalar = 1,
      vectorWidth = 3
    if (!node || 'matrix' in node) {
      throw new Error('Unsupported target')
    }
    let lanes = vectorWidth,
      width = vectorWidth
    if (target.path === 'weights') {
      lanes = scalar
      width = this.#weightCount(node)
    } else if (target.path === 'rotation') {
      lanes = quaternionWidth
      width = quaternionWidth
    }
    return {lanes, node, width}
  }

  /**
   * @param {Sampler} sampler - Input and output accessors.
   * @param {number} width - Values required per key.
   * @param {number} lanes - Components per output accessor element.
   */
  #validate(sampler, width, lanes) {
    const first = 0,
      floatComponent = 5126,
      keys = ClipSample.accessorSchema.parse(this.#accessors[sampler.output]),
      scalar = 1,
      times = ClipSample.accessorSchema.parse(this.#accessors[sampler.input])
    if (keys.componentType !== floatComponent || times.componentType !== floatComponent) {
      throw new Error('Invalid component type')
    }
    this.remaining -= times.count * (width + scalar)
    if (this.remaining < first || keys.count * lanes !== times.count * width) {
      throw new Error('Invalid key count')
    }
  }

  /**
   * @param {Readonly<ArrayLike<number>>} values - Decoded keys.
   * @param {number} index - Component offset.
   * @returns {number} Finite component.
   */
  static #key(values, index) {
    const value = values[index]
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new TypeError('Invalid key')
    }
    return value
  }

  /**
   * @param {Readonly<ArrayLike<number>>} times - Clip times.
   * @param {number} time - Requested time in seconds.
   * @returns {number} Preceding key index, clamped to clip bounds.
   */
  static #left(times, time) {
    const first = 0,
      scalar = 1
    let left = first,
      previous = -scalar
    for (let index = first; index < times.length; index += scalar) {
      const key = ClipSample.#key(times, index)
      if (key < first || key <= previous) {
        throw new Error('Invalid key times')
      }
      if (key <= time) {
        left = index
      }
      previous = key
    }
    return left
  }

  /**
   * @param {Sampler} sampler - Input key times and interpolation mode.
   * @param {number} time - Requested time in seconds.
   * @returns {Frame} Interpolation interval.
   */
  #frame(sampler, time) {
    const first = 0,
      increment = 1,
      input = this.scene.values(sampler.input, increment),
      left = ClipSample.#left(input, time),
      right = Math.min(left + increment, input.length - increment),
      start = ClipSample.#key(input, left)
    let blend = first
    if (sampler.interpolation === 'LINEAR' && right !== left && time > start) {
      blend = (time - start) / (ClipSample.#key(input, right) - start)
    }
    return {blend, left, right}
  }

  /**
   * @param {Sampler} sampler - Selected output.
   * @param {number} lanes - Accessor component count.
   * @param {number} width - Scalars per key.
   * @returns {Float32Array|Uint32Array} Validated values.
   */
  #decode(sampler, lanes, width) {
    this.#validate(sampler, width, lanes)
    const data = this.scene.values(sampler.output, lanes)
    if (!data.every(value => Number.isFinite(value))) {
      throw new Error('Invalid keys')
    }
    return data
  }

  /**
   * @param {Destination} target - Selected property.
   * @param {Sampler} sampler - Source keyframes.
   * @param {number} time - Requested time in seconds.
   */
  #apply(target, sampler, time) {
    const {lanes, node, width} = this.#track(target),
      data = this.#decode(sampler, lanes, width),
      {left, right, blend} = this.#frame(sampler, time),
      quaternionWidth = 4,
      scalar = 1,
      unitTolerance = 0.001
    if (target.path === 'rotation') {
      const from = new Quaternion().fromArray(data, left * quaternionWidth),
        to = new Quaternion().fromArray(data, right * quaternionWidth)
      if (
        Math.abs(from.length() - scalar) > unitTolerance ||
        Math.abs(to.length() - scalar) > unitTolerance
      ) {
        throw new Error('Invalid rotation')
      }
      Object.assign(node, {rotation: from.normalize().slerp(to.normalize(), blend).toArray()})
      return
    }
    Object.assign(node, {
      [target.path]: Array.from(
        {length: width},
        (unused, index) =>
          ClipSample.#key(data, left * width + index) * (scalar - blend) +
          ClipSample.#key(data, right * width + index) * blend
      )
    })
  }

  /**
   * @param {number} index - Animation index.
   * @param {number} time - Requested time in seconds.
   */
  apply(index, time) {
    const animation = ClipSample.clipSchema.parse(this.#animations.at(index)),
      arrayLimit = 2048,
      arrayMinimum = 1,
      channels = ClipSample.channelListSchema.min(arrayMinimum).max(arrayLimit).parse(animation.channels),
      samplers = ClipSample.samplerListSchema.parse(animation.samplers),
      seen = new Set()
    for (const entry of channels) {
      const {sampler, target} = ClipSample.channelSchema.parse(entry),
        key = JSON.stringify(target)
      if (seen.has(key)) {
        throw new Error('Duplicate channel')
      }
      seen.add(key)
      this.#apply(target, ClipSample.samplerSchema.parse(samplers[sampler]), time)
    }
  }
}

/**
 * Apply a clip to a fresh GLB scene before caching world matrices.
 * @param {Scene} scene - Private scene from the GLB decoder.
 * @param {number} clip - Zero-based animation index.
 * @param {number} time - Finite, nonnegative seconds from clip start.
 * @returns {void} The caller discards the scene on invalid input.
 */
export const sampleAnimation = (scene, clip, time) => {
  const minimumClipIndex = 0,
    minimumSampleTime = 0
  if (!Number.isInteger(clip) || clip < minimumClipIndex) {
    throw new RangeError('Invalid clip index')
  }
  if (!Number.isFinite(time) || time < minimumSampleTime) {
    throw new RangeError('Invalid sample time')
  }
  new ClipSample(scene).apply(clip, time)
}
