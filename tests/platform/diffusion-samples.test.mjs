import assert from 'node:assert/strict'
import test from 'node:test'
import {WebGLRenderTarget} from 'three'
import {matchSamples} from '../../src/studio/diffusion-samples.ts'

test('a changed sample count releases the old capture buffers once', () => {
  const capture = new WebGLRenderTarget(1, 1),
    beauty = new WebGLRenderTarget(1, 1, {samples: 4})
  let disposed = 0
  capture.addEventListener('dispose', () => {
    disposed += 1
  })
  matchSamples(capture, beauty)
  matchSamples(capture, beauty)
  assert.deepEqual([capture.samples, disposed], [4, 1])
})

test('anything but render targets is refused', () => {
  assert.throws(() => {
    matchSamples({}, new WebGLRenderTarget(1, 1))
  }, TypeError)
})
