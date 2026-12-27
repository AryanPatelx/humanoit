/** @typedef {Readonly<{signal: Readonly<{throwIfAborted: () => void}>}>} Context */

import {controls, faceSettings} from '../../src/head/catalog.js'
import assert from 'node:assert/strict'
import {commands} from '../../src/automation/controls-protocol.js'
import {readFile} from 'node:fs/promises'
import {run} from '../../src/automation/controls.js'
import test from 'node:test'

const {humanoit_list_controls: list, humanoit_set_controls: set} = commands

// The untouched Petite-like state: real face controls and proportion table, no character files.
/** @param {unknown} head */
const baseState = head => ({
  detail: {},
  digits: {left: {}, right: {}},
  engine: 'epic',
  head,
  layers: [],
  look: {},
  targets: {}
})

const editor = () => {
  /** @type {string[]} */
  const edits = []
  const state = baseState(faceSettings())
  return {
    body: {controls: [], head: {controls, expressions: [], rawControls: [], teethControls: []}},
    bounds: [],
    // One edit call is one Undo entry, so a batch must open exactly one, on the untouched start.
    /** @param {() => void} write */
    edit(write) {
      assert.deepEqual(state, baseState(faceSettings()))
      edits.push('edit')
      write()
    },
    edits,
    model: {values: []},
    s: state
  }
}

const guide = await readFile(`${import.meta.dirname}/../../docs/native-looks.md`, 'utf8'),
  lookCount = 4,
  // Each look is a JSON batch under its own heading, in LF or CRLF checkouts.
  pattern = /^## (?<title>[^\r\n]+)\r?\n\r?\n```json\r?\n(?<json>[^`]*)```/gmu
assert.equal([...guide.matchAll(pattern)].length, lookCount)

const pending = []
for (const {groups: {json = '', title = ''} = {}} of guide.matchAll(pattern)) {
  /** @type {(context: Context) => void} */
  const check = ({signal}) => {
    const {changes} = set.inputSchema.parse(JSON.parse(json)),
      ctx = editor(),
      // The two commands ignore progress text; run() still requires a callback and the signal.
      options = {files: {}, progress: String, signal},
      query = list.inputSchema.parse({ids: changes.map(({id}) => id)}),
      read = () =>
        list.outputSchema
          .parse(run(ctx, 'humanoit_list_controls', query, options))
          .controls.map(({id, readOnly, value}) => ({id, readOnly, value})),
      requested = changes.map(({id, value}) => ({id, readOnly: false, value})),
      submit = () => set.outputSchema.parse(run(ctx, 'humanoit_set_controls', {changes}, options)).applied,
      zeros = changes.map(({id}) => ({id, readOnly: false, value: 0}))
    assert.deepEqual(
      [read(), submit(), read()],
      [zeros, changes.map(({id, value}) => ({id, value})), requested]
    )
    assert.throws(submit, /Slider changed/u)
    assert.deepEqual([read(), ctx.edits], [requested, ['edit']])
  }
  pending.push(test(title, check))
}
await Promise.all(pending)
