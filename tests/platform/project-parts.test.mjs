import {PartReplacementError, importAction, startReplacement} from '../../src/clothing/project-parts.ts'
import {normalizeWardrobe, packWardrobe, removeGarment} from '../../src/clothing/wardrobe.js'
import {seatHeld, seatLayer} from '../../src/clothing/rigid-seat.ts'
import {Box3, BoxGeometry} from 'three'
import OutfitEdit from '../../src/automation/outfit-edit.ts'
import assert from 'node:assert/strict'
import {project} from '../../src/clothing/stretch-fit.js'
import {templateOptions} from '../clothing/project-geometry-fixture.mjs'
import {test} from 'node:test'

const prop = templateOptions('projectProp')
const cloth = templateOptions('projectGarment')
const fit = {scale: 135, turn: 18}
const stored = {
  geometry: prop.geometry,
  id: 'kept',
  name: 'Crown',
  regions: {whole: {fit}},
  type: 'projectProp',
  visible: false
}
const sibling = {geometry: prop.geometry, id: 'neighbor', name: 'Brooch', type: 'projectProp'}
const sleeve = {baseCoverage: 'top', geometry: cloth.geometry, id: 'sleeve', type: 'projectGarment'}

// A distinct vertex and UVs plus a synthetic one-pixel grey PNG generated with linearPng.
const {geometry} = templateOptions('projectProp')
assert.ok(geometry)
const [triangle] = geometry.parts
assert.ok(triangle)
const tipMillimeters = -9
const uvUnit = 1000
triangle.positions[0] = tipMillimeters
Object.assign(triangle, {uv: [0, 0, uvUnit, 0, 0, uvUnit]})
const colorMap =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4XmOoAwAAgAB/8vS/KAAAAABJRU5ErkJggg=='
const material = {color: '#345678', colorMap}
const source = {
  geometry,
  id: 'from_file',
  name: 'Ornament',
  regions: {piece: {material}},
  type: 'projectProp'
}

/**
 * @param {readonly unknown[]} items - Untrusted layers, including malformed test packets.
 * @returns {File} A local native packet for the chooser.
 */
const packet = items => new globalThis.File([JSON.stringify({items, version: 1})], 'swap.garment.json')

/**
 * @param {Readonly<{id: string}>} target - Native recipe for the inner slot.
 * @returns {import('../../src/clothing/project-parts.ts').Wardrobe} Normalized live outfit.
 */
const outfit = target => {
  const result = normalizeWardrobe({items: [sibling, target], selected: target.id, version: 1})
  assert.ok(result)
  return result
}

await test('replace just the inner prop, keeping slot identity and fit through reopening', async () => {
  const original = outfit(stored)
  const before = globalThis.structuredClone(original)
  const next = await startReplacement(original)(packet([source]))
  const expected = globalThis.structuredClone(stored)
  expected.geometry = geometry
  Object.assign(expected.regions, {piece: {material}})
  assert.deepEqual(next, outfit(expected))
  assert.equal(next.items[0], original.items[0])
  assert.deepEqual(original, before)
  assert.deepEqual(normalizeWardrobe(packWardrobe(next)), next)
})

await test('a fitted garment keeps the worn base coverage and takes the new dye', async () => {
  const update = globalThis.structuredClone(sleeve)
  update.baseCoverage = 'bottom'
  Object.assign(update, {regions: {piece: {material}}})
  let committed = false
  const next = await startReplacement(outfit(sleeve))(packet([update]), () => {
    committed = true
  })
  assert.equal(committed, true)
  update.baseCoverage = sleeve.baseCoverage
  assert.deepEqual(next, outfit(update))
})

await test('reject malformed, empty, extra and incompatible layers without changing the outfit', async () => {
  const original = outfit(stored)
  const before = globalThis.structuredClone(original)
  const replace = startReplacement(original)
  await assert.rejects(replace(packet([])), PartReplacementError)
  await assert.rejects(replace(packet([source, sibling])), PartReplacementError)
  await assert.rejects(replace(packet([source, {}])), /invalid or duplicate garment/iu)
  await assert.rejects(replace(packet([sleeve])), /same project mesh/iu)
  assert.deepEqual(original, before)
})

await test('reject a different joint and rigid clothing before accepting geometry', async () => {
  const replace = startReplacement(outfit(stored))
  const wrist = globalThis.structuredClone(source)
  wrist.geometry.anchor = 'hand_l'
  await assert.rejects(replace(packet([wrist])), /same project mesh/iu)
  const jacket = globalThis.structuredClone(stored)
  jacket.name = 'Jacket'
  await assert.rejects(replace(packet([jacket])), /projectGarment/u)
  await assert.rejects(startReplacement(outfit(jacket))(packet([source])), /projectGarment/u)
})

// The same check, detach and commit order as humanoit_remove_garment.
class Removal extends OutfitEdit {
  /** @param {string} version - Version the caller read. */
  take(version) {
    this.check('live', version)
    const item = this.worn(stored.id)
    this.commit(() => {
      removeGarment(this.state.wardrobe, item.id)
      this.detach(item.id)
    })
  }
}

/** @typedef {Readonly<{clothing: Readonly<Record<string, unknown>>, mode: string, version: string}>} Options */

/**
 * @param {unknown} wardrobe - Live outfit.
 * @param {Options} options - Native hooks, how the edit treats its callback, and the version read.
 * @returns {string} Version used.
 */
const remove = (wardrobe, options) => {
  let state = {engine: 'epic', look: {}, wardrobe}
  const before = globalThis.structuredClone(state)
  const editor = {
    clothing: options.clothing,
    /** @param {() => void} write - Native edit callback. */
    edit: write => {
      if (options.mode === 'never') {
        assert.fail('A refused command must not start an edit.')
      }
      if (options.mode !== 'skip') {
        write()
      }
      if (options.mode === 'swap') {
        state = before
      }
    }
  }
  Object.defineProperty(editor, 's', {get: () => state})
  new Removal(editor).take(options.version)
  return options.version
}

await test('a refused removal restores detached tests and keeps the layer', () => {
  const calls = {restored: ''}
  const wardrobe = outfit(stored)
  const clothing = {
    clearTests: () => () => {
      calls.restored += 'x'
    },
    showOutfit: () => assert.fail('Removal must not open the outfit panel.')
  }
  assert.throws(() => remove(wardrobe, {clothing, mode: 'skip', version: 'live'}), /editor rejected/u)
  const open = {clothing: {pattern: {}}, mode: 'never', version: 'live'}
  assert.throws(() => remove(wardrobe, open), /exit Pattern/u)
  assert.throws(() => remove(wardrobe, {clothing, mode: 'never', version: 'old'}), /Outfit changed/u)
  assert.deepEqual([calls.restored, wardrobe.items.length], ['', outfit(stored).items.length])
  assert.throws(() => remove(wardrobe, {clothing, mode: 'swap', version: 'live'}), /editor rejected/u)
  assert.equal(calls.restored, 'x')
})

await test('an accepted removal keeps detached tests and clears the draft selection', () => {
  const calls = {restored: ''}
  const wardrobe = outfit(stored)
  const clothing = {
    clearTests: () => () => {
      calls.restored += 'x'
    },
    draftSelection: 'pick'
  }
  assert.doesNotThrow(() => remove(wardrobe, {clothing, mode: 'apply', version: 'live'}))
  assert.deepEqual(
    [calls.restored, Object.hasOwn(clothing, 'draftSelection'), wardrobe.items.length],
    ['', false, [sibling].length]
  )
})

await test('refuse oversized files before reading and redact malformed JSON', async () => {
  const replace = startReplacement(outfit(stored))
  const tooLarge = {name: 'big.json', size: 32_000_001, text: () => assert.fail('read oversized file')}
  await assert.rejects(replace(tooLarge), /32 MB/u)
  await assert.rejects(replace(new globalThis.File(['private'], 'bad.json')), /Choose a valid/u)
  await assert.rejects(replace(new globalThis.File([], 'mesh.glb')), PartReplacementError)
})

await test('check the captured slot again and preserve unrelated edits', async () => {
  const original = outfit(stored)
  const [other, target] = original.items
  assert.ok(target && other)
  const replace = startReplacement(original)
  other.name = 'Updated brooch'
  const next = await replace(packet([source]))
  assert.equal(next.items[0], other)
  target.name = 'Changed in place'
  await assert.rejects(replace(packet([source])), /mesh changed/iu)
})

await test('choosing another slot during the file read invalidates the pending edit', async () => {
  const {items, version} = outfit(stored)
  const live = {items, selected: stored.id, version}
  const pending = startReplacement(live)(packet([source]), () => assert.fail('committed stale data'))
  live.selected = sibling.id
  await assert.rejects(pending, PartReplacementError)
  assert.deepEqual(live.items, outfit(stored).items)
})

await test('a stale ID cannot authorize a swap through the native first-layer fallback', async () => {
  const {items, version} = outfit(stored)
  const live = {items, selected: sibling.id, version}
  const replace = startReplacement(live)
  live.selected = 'missing'
  await assert.rejects(replace(packet([source])), /mesh changed/iu)
  assert.throws(() => startReplacement(live), PartReplacementError)
})

await test('cancel and late project changes leave editor history untouched', async () => {
  let state = {engine: 'epic', wardrobe: outfit(stored)}
  const clothing = {showOutfit: () => assert.fail('changed outfit')}
  const editor = {
    clothing,
    edit: () => assert.fail('wrote history'),
    error: () => assert.fail('unexpected error'),
    notify: () => assert.fail('false success'),
    tab: 'Clothing'
  }
  // The native editor exposes its active project as .s. The getter follows a project switch.
  Object.defineProperty(editor, 's', {get: () => state})
  const cancel = importAction(editor, async () => {
    await Promise.resolve()
  })
  assert.ok(cancel !== false)
  await cancel.run()
  const changed = importAction(editor, async () => {
    await Promise.resolve()
    state = globalThis.structuredClone(state)
    return packet([source])
  })
  assert.ok(changed !== false)
  await changed.run()
})

const size = {block: 0.0136, edge: 0.02, grid: 1e-5, height: 0.5, thickness: 0.2, wall: 0.1, width: 0.3}
const depths = {blend: 0.018, clear: -0.05, deep: 0.06, least: 0.001, shallow: 0.005, sunk: 0.01, under: 0.0004}
const overlaps = [-0.001, 0.002, 0.005, 0.01, 0.012, 0.018, 0.024, 0.06]
const freed = -1
const box = new BoxGeometry(size.width, size.height, size.thickness).toNonIndexed().getAttribute('position')
const positions = Float32Array.from(box.array)
const support = {triangles: Uint32Array.from({length: box.count}, (unused, index) => index)}
/** @type {(depth: number) => Float32Array} */
const authoredAt = depth => {
  const front = size.wall - depth
  return Float32Array.from([0, 0, front, size.edge, 0, front, 0, size.edge, front])
}
/** @type {(type: string, depth: number, userData?: object) => Record<'contacts' | 'points', Float32Array> & Record<'tree' | 'userData', object>} */
const seat = (type, depth, userData = {}) => {
  const points = authoredAt(depth)
  const contacts = new Float32Array(points.length)
  const tree = seatLayer({type}, {userData}, {contacts, points, positions, support})
  return {contacts, points, tree, userData}
}
const {tree} = seat('projectGarment', depths.clear)
/** @type {(depth: number) => Float32Array} */
const plain = depth => {
  const points = authoredAt(depth)
  project(tree, points, new Float32Array(points.length))
  return points
}
await test('a rigid object keeps its authored points at every depth and frees its contacts', () => {
  for (const depth of overlaps) {
    const {contacts, points} = seat('projectProp', depth)
    assert.deepEqual(points, authoredAt(depth))
    assert.ok(contacts.every(contact => contact === freed))
  }
  const points = Float32Array.from([...authoredAt(depths.sunk), ...authoredAt(depths.sunk - size.block)])
  seatLayer({type: 'projectProp'}, {userData: {}}, {contacts: null, points, positions, support})
  const {max, min} = new Box3().setFromArray(points)
  assert.ok(Math.abs(max.z - min.z - size.block) < size.grid)
})
await test('other layers stay plain and a held rigid object stays whole', () => {
  const shoes = seat('projectShoes', depths.deep)
  assert.deepEqual(shoes.points, plain(depths.deep))
  assert.deepEqual(shoes.userData, {})
  const held = {drag: false, pins: new Map([[0, 0]]), points: authoredAt(depths.shallow), positions, support}
  seatHeld({type: 'projectProp'}, held)
  assert.deepEqual(held.points, authoredAt(depths.shallow))
})
await test('the overlap status names whole millimetres and clears under 1 mm', () => {
  const {userData} = seat('projectProp', depths.blend)
  assert.deepEqual(userData, {fitStatus: 'Overlaps body 18 mm'})
  assert.deepEqual(seat('projectProp', depths.least, userData).userData, {fitStatus: 'Overlaps body 1 mm'})
  assert.deepEqual(seat('projectProp', depths.under, userData).userData, {})
})
