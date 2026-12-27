import {Matrix4, Vector3} from 'three'
import assert from 'node:assert/strict'
import fixture from '../fixtures/inspect-animation.json' with {type: 'json'}
import {glbScene} from '../../src/conform/geometry.js'
import {sampleAnimation} from '../../scripts/inspect-animation.mjs'
import {writeGlb} from '../../src/rig/sparse.js'
import {z} from 'zod'

/*
 * Node runs this synchronous module as a single test, and every assertion names its case.
 * Keys sit at 0.25, 1 and 2 seconds. The second rotation is a negated 90 degree turn, so
 * the shortest path has a negative dot product. Node 1 is a child offset one unit along X.
 */

// Shared fixture operations. Methods, so that their JSDoc types apply.
const helpers = {
  /**
   * @param {Readonly<object>} sampling - Fields added to every sampler.
   * @param {Readonly<Record<string, unknown>>} edits - Replacements keyed by dotted path.
   * @returns {Uint8Array} Synthetic GLB with its own copy of the fixture.
   */
  build(sampling, edits) {
    const {data, document} = globalThis.structuredClone(fixture),
      tree = {data, document}
    for (const {samplers} of document.animations) {
      for (const sampler of samplers) {
        Object.assign(sampler, sampling)
      }
    }
    for (const edit of Object.entries(edits)) {
      helpers.patch(tree, edit)
    }
    return helpers.pack(document, Object.values(data).flat())
  },
  /**
   * @param {readonly number[]} actual - Observed values.
   * @param {readonly number[]} wanted - Authored values.
   * @param {string} label - Case name.
   */
  near(actual, wanted, label) {
    const tolerance = 1e-6,
      within = actual.every((value, at) => Math.abs(value - Number(wanted[at])) < tolerance)
    assert.equal(actual.length, wanted.length, label)
    assert.ok(within, `${label}: ${actual.join(', ')} differs from ${wanted.join(', ')}`)
  },
  /**
   * @param {Readonly<object>} document - GLB JSON.
   * @param {readonly unknown[]} values - Every float of the binary chunk, including "NaN" text.
   * @returns {Uint8Array} Encoded file.
   */
  pack(document, values) {
    const floats = Float32Array.from(values, Number)
    return writeGlb(document, new Uint8Array(floats.buffer))
  },
  /**
   * @param {Readonly<object>} tree - Fixture to corrupt.
   * @param {readonly [string, unknown]} edit - Dotted path and replacement.
   */
  patch(tree, [path, value]) {
    const keys = path.split('.'),
      last = String(keys.pop()),
      objectSchema = z.instanceof(Object)
    let target = tree
    for (const key of keys) {
      target = objectSchema.parse(Reflect.get(target, key))
    }
    Reflect.set(target, last, value)
  }
}

// Every authored time gives the authored pose, with slightly non-unit rotations normalized.
for (const {sampling, edits, samples} of fixture.runs) {
  for (const {time, pose} of samples) {
    const coordinates = z.array(z.number()),
      label = `${JSON.stringify(sampling)} at ${String(time)}`,
      poses = new Map(Object.entries(fixture.poses)),
      scene = glbScene(helpers.build(sampling, edits)),
      target = z.array(z.unknown()).parse(scene.nodes)[fixture.world.node],
      wanted = poses.get(pose)
    sampleAnimation(scene, fixture.world.clip, time)
    assert.ok(wanted, label)
    for (const [property, values] of Object.entries(wanted)) {
      const actual = coordinates.parse(Reflect.get(z.instanceof(Object).parse(target), property))
      helpers.near(actual, values, `${label} ${property}`)
    }
  }
}

// The pose reaches world matrices, including a child's, and leaves the source bytes alone.
{
  const bytes = helpers.build({}, {}),
    {child, clip, parent, time} = fixture.world,
    original = new Uint8Array(bytes),
    scene = glbScene(bytes)
  sampleAnimation(scene, clip, time)
  for (const [index, position] of [parent, child].entries()) {
    const matrix = z.instanceof(Matrix4).parse(scene.matrix(index)),
      translation = new Vector3().setFromMatrixPosition(matrix).toArray()
    helpers.near(translation, position, `world position of node ${String(index)}`)
  }
  assert.deepEqual(bytes, original)
}

// Each corrupted file fails in its own guard.
for (const {error, edits} of fixture.rejections) {
  const bytes = helpers.build({}, edits),
    {clip, time} = fixture.world,
    wanted = {message: new RegExp(error, 'u')}
  assert.throws(
    () => {
      sampleAnimation(glbScene(bytes), clip, time)
    },
    wanted,
    JSON.stringify(edits)
  )
}

// Bad clip indices and sample times throw a RangeError.
for (const {error, clip, time} of fixture.calls) {
  const bytes = helpers.build({}, {}),
    wanted = {message: new RegExp(error, 'u'), name: 'RangeError'}
  assert.throws(
    () => {
      sampleAnimation(glbScene(bytes), Number(clip), Number(time))
    },
    wanted,
    `${error} ${String(clip)} ${String(time)}`
  )
}
