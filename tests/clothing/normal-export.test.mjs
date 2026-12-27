import assert from 'node:assert/strict'
import {mock} from 'node:test'
import prepare from '../../src/clothing/normal-export.js'

const cut = {attributes: {uv: {count: 2, getX: Number, getY: Number}}},
  disabled = {value: false},
  dispose = mock.fn(() => true),
  enabled = {value: true},
  failure = {
    clone: () => {
      throw new Error('clone failed')
    }
  },
  full = {value: 1},
  half = 0.5,
  idle = {value: 0},
  image = {height: 1, width: 1},
  mid = 128,
  opaque = 255,
  owners = {cache: new Set(), fitted: new Set(), maps: new Set()},
  pair = {set: Number},
  quarter = 90,
  rotation = {value: 0},
  strength = {value: 1},
  surface = {image},
  texture = {
    dispose,
    generateMipmaps: false,
    magFilter: 0,
    minFilter: 0,
    name: '',
    needsUpdate: false,
    offset: pair,
    repeat: pair
  },
  unit = {clone: () => ({dispose, normalMap: texture, normalScale: {setScalar: Number}})},
  workflow = prepare(
    owners,
    {
      garmentUniforms: () => ({
        g_builtinWeave: disabled,
        g_mapScale: full,
        g_normalMap: {value: surface},
        g_normalMapSet: enabled,
        g_normalStrength: strength,
        g_rotation: rotation,
        g_weaveNormalMap: {value: {image}},
        g_weaveNormalMapSet: enabled,
        g_weaveNormalStrength: full,
        g_weaveTiling: full
      }),
      knit: () => false,
      portable(src) {
        if (src === failure) {
          return failure
        }
        return unit
      },
      texturePixels(src) {
        const coarse = [opaque, mid, mid, opaque],
          fine = [mid, opaque, mid, opaque]
        if (src === surface) {
          return {data: coarse, height: image.height, offset: () => idle.value, width: image.width}
        }
        return {data: fine, height: image.height, offset: () => idle.value, width: image.width}
      }
    },
    {
      DataTexture: class DataTexture {
        dispose = dispose
        offset = pair
        repeat = pair
        /** @param {ArrayLike<number>} data - Both positive slopes should survive normalization. */
        constructor(data) {
          const alpha = 3,
            blue = 2,
            down = 75,
            forward = 231,
            right = 180,
            slope = 201
          if (rotation.value === quarter) {
            assert.deepEqual(
              [data[idle.value], data[full.value], data[blue], data[alpha]],
              [right, down, forward, opaque]
            )
            return
          }
          assert.deepEqual(
            [data[idle.value], data[full.value], data[blue], data[alpha]],
            [slope, slope, slope, opaque]
          )
        }
      },
      LinearFilter: 1,
      LinearMipmapLinearFilter: 2
    }
  )

assert.equal(workflow.portable(unit), unit)
assert.equal(workflow.portable(unit, cut, false), unit)
assert.equal(workflow.portable(unit, {attributes: {}}), unit)
assert.equal(workflow.portable(unit, {attributes: {uv: {count: 1, getX: Number, getY: Number}}}), unit)
image.width = Number.NaN
assert.equal(workflow.portable(unit, cut), unit)
image.width = full.value
enabled.value = false
assert.equal(workflow.portable(unit, cut), unit)
enabled.value = true
assert.equal(owners.maps.size, idle.value)
assert.notEqual(workflow.portable(unit, cut), unit)
assert.equal(workflow.portable(unit, cut), workflow.portable(unit, cut))
assert.deepEqual(workflow.portable([unit], cut), [workflow.portable(unit, cut)])
assert.notEqual(workflow.portable(unit, {attributes: cut.attributes}), workflow.portable(unit, cut))
assert.notEqual(workflow.portable(surface, cut), workflow.portable(unit, cut))
// Rotate the two slopes back into the original basis and apply shared strength exactly once.
rotation.value = quarter
strength.value = half
assert.notEqual(workflow.portable(unit, {attributes: cut.attributes}), unit)
// The texture is already owned if the subsequent material clone fails.
assert.throws(() => workflow.portable(failure, cut), /clone failed/u)
assert.equal(owners.maps.size, owners.fitted.size + full.value)
workflow.dispose()
assert.equal(dispose.mock.callCount(), owners.maps.size + owners.fitted.size)
