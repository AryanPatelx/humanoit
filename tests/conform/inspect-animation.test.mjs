import assert from 'node:assert/strict'
import test from 'node:test'
import {sampleAnimation} from '../../scripts/inspect-animation.mjs'
import {glbScene} from '../../src/conform/geometry.js'
import {writeGlb} from '../../src/rig/sparse.js'

const fixtureValues = {
  channelLimit: 2048,
  first: 0,
  floatComponent: 5126,
  half: 0.5,
  invalidComponent: 5123,
  invalidNode: 8,
  invalidSampler: 99,
  last: 3,
  negative: -1,
  nearOne: 0.999,
  one: 1,
  quarter: 0.25,
  sampleTime: 0.625,
  second: 2,
  third: 3,
  tolerance: 1e-9,
  vectorWidth: 3,
  quaternionWidth: 4
}

/** @typedef {'LINEAR'|'STEP'} Interpolation */
/** @typedef {'badPath'|'missingNode'|'duplicateChannel'|'duplicateTimes'|'badCount'|'badComponent'|'badSampler'|'unsupportedInterpolation'|'tooManyChannels'} Fault */
/** @typedef {{type:string,count:number,componentType:number,bufferView:number}} Accessor */
/** @typedef {{buffer:number,byteOffset:number,byteLength:number}} BufferView */
/** @typedef {{sampler:number,target:{node:number,path:string}}} Channel */
/** @typedef {{input:number,output:number,interpolation:string}} SamplerRecord */
/** @typedef {{primitives?:readonly {targets?:readonly unknown[]}[]}} MorphMesh */
/** @typedef {{channels:readonly unknown[],samplers:readonly unknown[]}} AnimationClip */
/** @typedef {{animations:readonly AnimationClip[],accessors:readonly unknown[],meshes:readonly MorphMesh[]}} AnimationDocument */
/** @typedef {{matrix?:unknown,mesh?:number}} AnimationNode */
/** @typedef {{raw:AnimationDocument,nodes:readonly AnimationNode[],values:(index:number,width:number)=>Float32Array|Uint32Array,matrix:(index:number)=>{elements:number[]}}} AnimationScene */
/** @typedef {{accessors:Accessor[],binary:number[],bufferViews:BufferView[],channels:Channel[],interpolation:Interpolation,samplers:SamplerRecord[]}} FixtureState */

/** @param {unknown} value - A value that may be a parsed object. @returns {value is Record<string, unknown>} Whether the value is a non-null object. */
const isRecord = value => typeof value === 'object' && value !== null

/**
 * Check the decoder output at the boundary where its untyped JSON enters this test.
 * This keeps the sampler call and assertions free of unsafe GLB-derived `any` values.
 * @param {unknown} value - Decoded scene returned by the GLB reader.
 * @returns {value is AnimationScene} Whether all sampler-required fields have safe shapes.
 */
const isAnimationScene = value => {
  if (!isRecord(value) || !isRecord(value.raw) || !Array.isArray(value.nodes)) return false
  if (!Array.isArray(value.raw.animations) || !Array.isArray(value.raw.accessors)) return false
  if (
    !Array.isArray(value.raw.meshes) ||
    typeof value.values !== 'function' ||
    typeof value.matrix !== 'function'
  ) {
    return false
  }
  return value.nodes.every(node => isRecord(node) && (!('mesh' in node) || typeof node.mesh === 'number'))
}

/**
 * Add one aligned float accessor to a synthetic fixture.
 * @param {FixtureState} state - Mutable arrays owned by this fixture build.
 * @param {{type:string,width:number,values:readonly number[]}} options - Accessor description and data.
 * @returns {number} Index of the appended accessor.
 */
const addAccessor = (state, {type, width, values}) => {
  const bytes = new Uint8Array(new Float32Array(values).buffer)
  const bufferView = state.bufferViews.length
  state.binary.push(...bytes)
  state.bufferViews.push({
    byteLength: bytes.length,
    byteOffset: state.binary.length - bytes.length,
    buffer: 0
  })
  state.accessors.push({
    bufferView,
    componentType: fixtureValues.floatComponent,
    count: values.length / width,
    type
  })
  return state.accessors.length - fixtureValues.one
}

/** @param {Interpolation} interpolation - Interpolation mode used by each track. @returns {FixtureState} Empty mutable animation state. */
const createFixtureState = interpolation => ({
  accessors: [],
  binary: [],
  bufferViews: [],
  channels: [],
  interpolation,
  samplers: []
})

/**
 * Append a typed track and its channel to the fixture.
 * @param {FixtureState} state - Fixture state receiving the track.
 * @param {{path:string,type:string,width:number,values:readonly number[],times:number}} options - Track data and shared time accessor.
 * @returns {void} Adds one sampler and channel to the state.
 */
const addTrack = (state, {path, type, width, values, times}) => {
  const output = addAccessor(state, {type, width, values})
  const sampler =
    state.samplers.push({input: times, output, interpolation: state.interpolation}) - fixtureValues.one
  state.channels.push({sampler, target: {node: fixtureValues.first, path}})
}

/** @param {FixtureState} state - Mutable fixture state. @returns {number} Shared animation time accessor index. */
const addAnimationTracks = state => {
  const times = addAccessor(state, {
    type: 'SCALAR',
    width: fixtureValues.one,
    values: [fixtureValues.quarter, fixtureValues.one, fixtureValues.second]
  })
  addTrack(state, {
    path: 'translation',
    type: 'VEC3',
    width: fixtureValues.vectorWidth,
    times,
    values: [
      fixtureValues.first,
      fixtureValues.first,
      fixtureValues.first,
      fixtureValues.one,
      fixtureValues.first,
      fixtureValues.first,
      fixtureValues.second,
      fixtureValues.first,
      fixtureValues.first
    ]
  })
  addTrack(state, {
    path: 'scale',
    type: 'VEC3',
    width: fixtureValues.vectorWidth,
    times,
    values: [
      fixtureValues.one,
      fixtureValues.one,
      fixtureValues.one,
      fixtureValues.second,
      fixtureValues.one,
      fixtureValues.one,
      fixtureValues.last,
      fixtureValues.second,
      fixtureValues.one
    ]
  })
  addTrack(state, {
    path: 'rotation',
    type: 'VEC4',
    width: fixtureValues.quaternionWidth,
    times,
    values: [
      fixtureValues.first,
      fixtureValues.first,
      fixtureValues.first,
      fixtureValues.one,
      fixtureValues.first,
      fixtureValues.first,
      fixtureValues.one,
      fixtureValues.first,
      fixtureValues.first,
      fixtureValues.first,
      fixtureValues.first,
      fixtureValues.negative
    ]
  })
  addTrack(state, {
    path: 'weights',
    type: 'SCALAR',
    width: fixtureValues.one,
    times,
    values: [
      fixtureValues.first,
      fixtureValues.first,
      fixtureValues.half,
      fixtureValues.one,
      fixtureValues.one,
      fixtureValues.first
    ]
  })
  return times
}

/** @param {FixtureState} state - Fixture state to corrupt. @param {Fault} fault - Invalid condition to encode. @returns {void} Applies one malformed input case. */
const applyFault = (state, fault) => {
  const firstChannel = state.channels.at(fixtureValues.first)
  const lastAccessor = state.accessors.at(fixtureValues.negative)
  const firstSampler = state.samplers.at(fixtureValues.first)
  if (!firstChannel || !lastAccessor || !firstSampler) throw new Error('Fixture track missing')
  if (fault === 'badPath') firstChannel.target.path = 'skew'
  if (fault === 'missingNode') firstChannel.target.node = fixtureValues.invalidNode
  if (fault === 'duplicateChannel') state.channels.push(firstChannel)
  if (fault === 'badCount') lastAccessor.count -= fixtureValues.one
  if (fault === 'badComponent') lastAccessor.componentType = fixtureValues.invalidComponent
  if (fault === 'badSampler') firstChannel.sampler = fixtureValues.invalidSampler
  if (fault === 'unsupportedInterpolation') firstSampler.interpolation = 'CUBICSPLINE'
  if (fault === 'tooManyChannels') state.channels.length = fixtureValues.channelLimit + fixtureValues.one
}

/**
 * Build an in-memory GLB with two morph targets and four animation tracks.
 * @param {{interpolation?:Interpolation,fault?:Fault}} options - Synthetic clip configuration.
 * @returns {Uint8Array} Encoded source fixture bytes.
 */
const makeFixture = ({interpolation = 'LINEAR', fault} = {}) => {
  const state = createFixtureState(interpolation)
  const position = addAccessor(state, {
    type: 'VEC3',
    width: fixtureValues.vectorWidth,
    values: [
      fixtureValues.first,
      fixtureValues.first,
      fixtureValues.first,
      fixtureValues.one,
      fixtureValues.first,
      fixtureValues.first,
      fixtureValues.first,
      fixtureValues.one,
      fixtureValues.first
    ]
  })
  const firstMorph = addAccessor(state, {
    type: 'VEC3',
    width: fixtureValues.vectorWidth,
    values: [
      fixtureValues.first,
      fixtureValues.first,
      fixtureValues.one,
      fixtureValues.first,
      fixtureValues.first,
      fixtureValues.one,
      fixtureValues.first,
      fixtureValues.first,
      fixtureValues.one
    ]
  })
  const secondMorph = addAccessor(state, {
    type: 'VEC3',
    width: fixtureValues.vectorWidth,
    values: [
      fixtureValues.first,
      fixtureValues.one,
      fixtureValues.first,
      fixtureValues.first,
      fixtureValues.one,
      fixtureValues.first,
      fixtureValues.first,
      fixtureValues.one,
      fixtureValues.first
    ]
  })
  addAnimationTracks(state)
  if (fault === 'duplicateTimes')
    state.accessors.at(state.channels.at(fixtureValues.first)?.sampler ?? fixtureValues.first)
  if (fault) applyFault(state, fault)
  return writeGlb(
    {
      accessors: state.accessors,
      animations: [{channels: state.channels, samplers: state.samplers}],
      asset: {version: '2.0'},
      bufferViews: state.bufferViews,
      buffers: [{byteLength: state.binary.length}],
      meshes: [
        {
          primitives: [
            {attributes: {POSITION: position}, targets: [{POSITION: firstMorph}, {POSITION: secondMorph}]}
          ]
        }
      ],
      nodes: [{mesh: fixtureValues.first}],
      scene: fixtureValues.first,
      scenes: [{nodes: [fixtureValues.first]}]
    },
    new Uint8Array(state.binary)
  )
}

/**
 * Sample a fresh decoded scene and return only validated observable pose data.
 * @param {{bytes:Uint8Array,clipIndex?:number,timeSeconds?:number}} options - Fixture and sample location.
 * @returns {{translation:readonly number[],scale:readonly number[],rotation:readonly number[],weights:readonly number[],matrix:readonly number[]}} The resulting pose.
 */
const samplePose = ({bytes, clipIndex = fixtureValues.first, timeSeconds = fixtureValues.sampleTime}) => {
  /** @type {unknown} */
  const decoded = glbScene(bytes)
  if (!isAnimationScene(decoded)) throw new TypeError('Decoded scene does not match sampler contract')
  sampleAnimation(decoded, clipIndex, timeSeconds)
  const node = decoded.nodes.at(fixtureValues.first)
  if (!node || !isRecord(node)) throw new Error('Fixture node missing')
  const readVector = key => {
    const value = node[key]
    if (!Array.isArray(value)) throw new TypeError(`Missing numeric ${key} vector`)
    const numbers = value.map(entry => {
      /** @type {unknown} */
      const item = entry
      if (typeof item !== 'number' || !Number.isFinite(item)) throw new TypeError(`Invalid ${key} value`)
      return item
    })
    return numbers
  }
  const matrix = decoded.matrix(fixtureValues.first).elements
  return {
    translation: readVector('translation'),
    scale: readVector('scale'),
    rotation: readVector('rotation'),
    weights: readVector('weights'),
    matrix
  }
}

/** @param {{actual:number,expected:number}} values - Compared scalar values. @returns {void} Asserts tolerance-sized difference. */
const closeTo = ({actual, expected}) =>
  assert.ok(Math.abs(actual - expected) < fixtureValues.tolerance, `${actual} differs from ${expected}`)

/** @param {{pose:ReturnType<typeof samplePose>}} options - Sampled pose under assertion. @returns {void} Checks all animated properties and matrix composition. */
const assertMiddlePose = ({pose}) => {
  assert.deepEqual(pose.translation, [fixtureValues.half, fixtureValues.first, fixtureValues.first])
  assert.deepEqual(pose.scale, [fixtureValues.half + fixtureValues.one, fixtureValues.one, fixtureValues.one])
  closeTo({actual: pose.rotation[fixtureValues.second], expected: Math.SQRT1_2})
  closeTo({actual: pose.rotation[fixtureValues.last], expected: Math.SQRT1_2})
  assert.deepEqual(pose.weights, [fixtureValues.quarter, fixtureValues.half])
  closeTo({actual: pose.matrix[fixtureValues.first], expected: fixtureValues.first})
  closeTo({actual: pose.matrix[fixtureValues.one], expected: fixtureValues.half + fixtureValues.one})
}

void test('samples every animated property on a private scene and preserves source bytes', () => {
  const source = makeFixture({})
  const original = source.slice()
  const pose = samplePose({bytes: source})
  assertMiddlePose({pose})
  assert.deepEqual(pose.matrix.slice(12, 15), [fixtureValues.half, fixtureValues.first, fixtureValues.first])
  assert.deepEqual(source, original)
})

void test('LINEAR samples endpoint keys, interior keys, and clamped times', () => {
  const cases = [
    [fixtureValues.first, [fixtureValues.first, fixtureValues.first, fixtureValues.first]],
    [fixtureValues.quarter, [fixtureValues.first, fixtureValues.first, fixtureValues.first]],
    [fixtureValues.one, [fixtureValues.one, fixtureValues.first, fixtureValues.first]],
    [fixtureValues.second, [fixtureValues.second, fixtureValues.first, fixtureValues.first]],
    [fixtureValues.last, [fixtureValues.second, fixtureValues.first, fixtureValues.first]]
  ]
  for (const [timeSeconds, translation] of cases) {
    assert.deepEqual(samplePose({bytes: makeFixture({}), timeSeconds}).translation, translation)
  }
})

void test('STEP samples the preceding key and clamps to the first and last key', () => {
  const cases = [
    [fixtureValues.first, [fixtureValues.first, fixtureValues.first, fixtureValues.first]],
    [fixtureValues.quarter, [fixtureValues.first, fixtureValues.first, fixtureValues.first]],
    [fixtureValues.nearOne, [fixtureValues.first, fixtureValues.first, fixtureValues.first]],
    [fixtureValues.one, [fixtureValues.one, fixtureValues.first, fixtureValues.first]],
    [fixtureValues.second, [fixtureValues.second, fixtureValues.first, fixtureValues.first]],
    [fixtureValues.last, [fixtureValues.second, fixtureValues.first, fixtureValues.first]]
  ]
  for (const [timeSeconds, translation] of cases) {
    assert.deepEqual(
      samplePose({bytes: makeFixture({interpolation: 'STEP'}), timeSeconds}).translation,
      translation
    )
  }
})

void test('rejects malformed channel, sampler, accessor, and key-time inputs', () => {
  const faults = [
    'badPath',
    'missingNode',
    'duplicateChannel',
    'badCount',
    'badComponent',
    'badSampler',
    'unsupportedInterpolation',
    'tooManyChannels'
  ]
  for (const fault of faults) assert.throws(() => samplePose({bytes: makeFixture({fault})}), Error, fault)
})

void test('rejects invalid clip indices and non-finite or negative sample times', () => {
  const source = makeFixture({})
  const invalidSamples = [
    [fixtureValues.negative, fixtureValues.first],
    [fixtureValues.half, fixtureValues.first],
    [fixtureValues.second, fixtureValues.first],
    [fixtureValues.first, fixtureValues.negative],
    [fixtureValues.first, Infinity],
    [fixtureValues.first, Number.NaN]
  ]
  for (const [clipIndex, timeSeconds] of invalidSamples) {
    assert.throws(() => samplePose({bytes: source, clipIndex, timeSeconds}), /clip|time/iu)
  }
})
