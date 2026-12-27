import {afterEach, beforeEach, test} from 'node:test'
import {checkWardrobeSize, wardrobeBudget} from '../../src/clothing/wardrobe-size.js'
import {createWardrobe, normalizeWardrobe} from '../../src/clothing/wardrobe.js'
import assert from 'node:assert/strict'
import {commands} from '../../src/automation/outfit-protocol.js'
import {runEditorCommand} from '../../src/automation/editor.js'
import {templateOptions} from '../clothing/project-geometry-fixture.mjs'

const adjust = 'humanoit_adjust_garment',
  grant = {files: true},
  identify = 'humanoit_identify_layer',
  list = 'humanoit_list_outfit',
  target = 'sleeve'

// The Node dispatcher checks for an open modal before allowing editing.
beforeEach(() => {
  assert.ok(!Object.hasOwn(globalThis, 'document'))
  Object.assign(globalThis, {document: {querySelector: () => null}})
})
afterEach(() => {
  Reflect.deleteProperty(globalThis, 'document')
})

const sampleWardrobe = () => {
  /** @type {import('../../src/clothing/project-parts.ts').Wardrobe | undefined} */
  const wardrobe = normalizeWardrobe({
    items: [
      {id: 'other', type: 'stocking'},
      {
        geometry: templateOptions('projectGarment').geometry,
        id: target,
        name: 'Left',
        type: 'projectGarment'
      },
      {geometry: templateOptions('projectProp').geometry, id: 'pin', name: 'Right', type: 'projectProp'}
    ],
    selected: 'pin',
    version: createWardrobe().version
  })
  assert.ok(wardrobe)
  return wardrobe
}

const session = () => {
  /** @type {import('../../src/clothing/project-parts.ts').Wardrobe[]} */
  const history = [],
    wardrobe = sampleWardrobe(),
    [, sleeve] = wardrobe.items
  assert.ok(sleeve)
  Object.assign(sleeve.regions, {cuff: globalThis.structuredClone(sleeve.regions.whole)})
  Object.assign(sleeve, {region: 'cuff'})
  const editor = {
    clothing: {
      hasDraft: () => false,
      /**
       * @param {string} selected - Native worn ID.
       * @param {string} region - Active inspector region on this layer.
       */
      select(selected, region) {
        assert.equal(selected, sleeve.id)
        Object.assign(sleeve, {region})
        Object.assign(wardrobe, {selected})
      }
    },
    /** @param {() => void} apply - Single native history operation. */
    edit(apply) {
      history.push(globalThis.structuredClone(wardrobe))
      apply()
    },
    s: {engine: 'epic', look: {clothing: true}, wardrobe},
    tab: 'Clothing'
  }
  return {
    editor,
    history,
    snapshot: async () =>
      commands.humanoit_list_outfit.outputSchema.parse(await runEditorCommand(editor, 'control', list, {})),
    wardrobe
  }
}

await test('ordinary listing and identity keep layer names private', async () => {
  const {editor, snapshot} = session(),
    {layers, version} = await snapshot(),
    identity = commands.humanoit_identify_layer.outputSchema.parse(
      await runEditorCommand(editor, 'control', identify, {id: target, version})
    )
  for (const layer of layers) {
    assert.ok(!Object.hasOwn(layer, 'name'))
  }
  assert.deepEqual(identity, {id: target, selected: false, version})
  assert.throws(
    () => runEditorCommand(editor, 'control', identify, {id: target, includeName: true, version}),
    /files/iu
  )
  assert.throws(
    () => runEditorCommand(editor, 'control', adjust, {id: target, name: 'Brooch', version}),
    /files/iu
  )
  assert.throws(
    () => runEditorCommand(editor, 'inspect', adjust, {id: target, select: true, version}),
    /Inspect only/u
  )
})

await test('refuse unknown, nonproject, incompatible or mixed edits without mutating history', async () => {
  const {editor, history, snapshot, wardrobe} = session(),
    beforeEdit = globalThis.structuredClone(wardrobe),
    {version} = await snapshot()
  await assert.rejects(
    Promise.resolve(runEditorCommand(editor, 'control', identify, {id: 'unknown', version})),
    /unknown/iu
  )
  await assert.rejects(
    Promise.resolve(runEditorCommand(editor, 'control', adjust, {id: 'other', select: true, version})),
    /project mesh/iu
  )
  await assert.rejects(
    Promise.resolve(runEditorCommand(editor, 'control', adjust, {id: 'pin', name: 'Jacket', version}, grant)),
    /projectGarment/iu
  )
  await assert.rejects(
    Promise.resolve(
      runEditorCommand(
        editor,
        'control',
        adjust,
        {id: target, name: 'Brooch', version, visible: false},
        grant
      )
    ),
    /separately/iu
  )
  assert.deepEqual(wardrobe, beforeEdit)
  assert.deepEqual(history, [])
})

await test('select a project layer without changing geometry or adding history', async () => {
  const {editor, history, snapshot, wardrobe} = session(),
    beforeEdit = globalThis.structuredClone(wardrobe),
    {version} = await snapshot()
  await runEditorCommand(editor, 'control', adjust, {id: target, select: true, version})
  const current = await snapshot(),
    identity = commands.humanoit_identify_layer.outputSchema.parse(
      await runEditorCommand(editor, 'control', identify, {
        id: target,
        version: current.version
      })
    )
  assert.deepEqual(identity, {id: target, selected: true, version: current.version})
  assert.deepEqual(wardrobe.items, beforeEdit.items)
  assert.deepEqual(history, [])
})

/**
 * @param {Readonly<{items: readonly Readonly<{id: string; name: string}>[]}>} previous - Detached pre-edit history.
 * @param {unknown} current - Live editor wardrobe.
 */
const assertRenamed = (previous, current) => {
  const expected = globalThis.structuredClone(previous),
    [, original] = expected.items
  assert.ok(original)
  assert.equal(original.id, target)
  Object.assign(original, {name: 'Brooch'})
  assert.deepEqual(current, expected)
}

await test('rename once, preserve neighbors and reject stale requests', async () => {
  const {editor, history, snapshot, wardrobe} = session(),
    beforeEdit = globalThis.structuredClone(wardrobe),
    initial = await snapshot(),
    request = {id: target, name: 'Brooch', version: initial.version}
  await runEditorCommand(editor, 'control', adjust, request, grant)
  const current = await snapshot(),
    identity = commands.humanoit_identify_layer.outputSchema.parse(
      await runEditorCommand(
        editor,
        'control',
        identify,
        {id: target, includeName: true, version: current.version},
        grant
      )
    )
  assert.deepEqual(identity, {id: target, name: 'Brooch', selected: false, version: current.version})
  await assert.rejects(
    Promise.resolve(runEditorCommand(editor, 'control', adjust, request, grant)),
    /changed/iu
  )
  assert.deepEqual(history, [beforeEdit])
  assertRenamed(beforeEdit, wardrobe)
})

await test('refuse a rename if the editor rolls back to a fresh wardrobe', async () => {
  const {editor, snapshot, wardrobe} = session(),
    previous = globalThis.structuredClone(wardrobe),
    {version} = await snapshot()
  editor.edit = apply => {
    apply()
    editor.s.wardrobe = previous
  }
  await assert.rejects(
    Promise.resolve(
      runEditorCommand(editor, 'control', adjust, {id: target, name: 'Brooch', version}, grant)
    ),
    /project mesh/iu
  )
  assert.equal(editor.s.wardrobe, previous)
})

await test('reject a UTF-8 name beyond the native save budget before editing', async () => {
  const {editor, history, snapshot, wardrobe} = session(),
    [neighbor, sleeve] = wardrobe.items
  assert.ok(neighbor && sleeve)
  // Synthetic padding exercises the real byte counter without loading a large mesh.
  Object.assign(neighbor, {padding: ''})
  Object.assign(neighbor, {padding: 'x'.repeat(wardrobeBudget - checkWardrobeSize(wardrobe).bytes.length)})
  assert.equal(checkWardrobeSize(wardrobe).bytes.length, wardrobeBudget)
  const {version} = await snapshot()
  await assert.rejects(
    Promise.resolve(runEditorCommand(editor, 'control', adjust, {id: target, name: '雪花', version}, grant)),
    /Cannot save this rename.*32 MB/u
  )
  assert.equal(sleeve.name, 'Left')
  assert.deepEqual(history, [])
})
