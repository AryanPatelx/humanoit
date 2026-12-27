import {outfit, run} from '../../src/automation/outfit.js'
import assert from 'node:assert/strict'
import {createGarment} from '../../src/clothing/wardrobe.js'
import test from 'node:test'

await test('a refused removal restores detached tests and an accepted one clears the draft selection', () => {
  const anchor = 'shorts',
    base = {
      engine: 'epic',
      look: {},
      wardrobe: {items: [createGarment('sandShorts', {id: anchor})], selected: anchor}
    },
    calls = {restored: ''},
    cloth = {
      clearTests: () => () => {
        calls.restored += 'x'
      },
      draftSelection: 'pick',
      showOutfit: () => assert.fail('Removal must not open the outfit panel.')
    },
    copy = globalThis.structuredClone(base),
    ctx = Object.assign(Object.fromEntries([['s', base]]), {
      clothing: cloth,
      /** @param {() => void} write - Native edit callback. */
      edit(write) {
        if (!this.skip) {
          write()
        }
        Reflect.set(this, 's', this.swap)
      },
      skip: false,
      swap: copy
    }),
    remove = () => run(ctx, 'humanoit_remove_garment', {id: anchor, version: String(outfit(ctx).version)}),
    snapshot = outfit(ctx)
  assert.throws(remove, /editor rejected/u)
  Object.assign(ctx, {skip: true})
  assert.throws(remove, /editor rejected/u)
  Object.assign(ctx, {clothing: {pattern: {}}})
  assert.throws(remove, /exit Pattern/u)
  assert.deepEqual(outfit(ctx).layers, snapshot.layers)
  Object.assign(ctx, {clothing: Object.assign(cloth, {draftSelection: 'pick'}), skip: false})
  assert.doesNotThrow(remove)
  assert.deepEqual(
    [calls.restored, Object.hasOwn(cloth, 'draftSelection'), outfit(ctx).layers],
    ['x', false, []]
  )
})
