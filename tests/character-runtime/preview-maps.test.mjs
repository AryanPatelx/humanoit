import assert from 'node:assert/strict'
import {mapSignature} from '../../services/character-maps/preview.mjs'
import {test} from 'node:test'

const original = 1,
  replacement = 2

await test('preview maps depend on every shading input and preserve input order', () => {
  const geometry = {
      base: new Float32Array([original]),
      baseIndex: new Uint32Array([original]),
      diagonal: new Uint8Array([original]),
      quads: new Uint32Array([original])
    },
    initial = mapSignature(geometry),
    seen = new Set([initial])
  for (const view of Object.values(geometry)) {
    view.fill(replacement)
    const updated = mapSignature(geometry)
    assert.ok(!seen.has(updated))
    seen.add(updated)
    view.fill(original)
  }
  assert.equal(mapSignature(geometry), initial)
})
