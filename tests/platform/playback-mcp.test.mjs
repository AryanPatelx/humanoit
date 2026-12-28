/** @typedef {Readonly<{after: (cleanup: () => void) => void}>} Context */

import {BoxGeometry, Group, Mesh, MeshBasicMaterial, ShaderMaterial} from 'three'
import {fiberState, lightFibers} from '../../src/portrait/fiber-light.js'
import assert from 'node:assert/strict'
import {mergeVertices} from 'three/addons/utils/BufferGeometryUtils.js'
import {runEditorCommand} from '../../src/automation/editor.js'
import test from 'node:test'
import {z} from 'zod'

// The editor asks the page whether a dialog is open. Each test file is its own process.
Reflect.set(globalThis, 'document', {querySelector: () => false})

const aComponent = z
    .looseObject({
      bounds: z.unknown().optional(),
      attachmentDistance: z.number().nullable().optional(),
      maxEdgeLengthChange: z.number().nullable().optional()
    })
    .readonly(),
  aFinding = z.looseObject({code: z.string(), component: z.string(), positions: z.unknown()}).readonly(),
  aFrame = z
    .looseObject({
      components: z.array(aComponent).readonly(),
      findings: z.array(aFinding).readonly(),
      time: z.number()
    })
    .readonly(),
  amount = {busy: 500, frames: 3, none: 0, one: 1, tick: 60, tooMany: 7, two: 2},
  // A clip that applies `change` often, so each wait of the tool sees a later moment.
  /** @type {(context: Context, ctx: Readonly<object>, change: () => void) => Readonly<object>} */
  animate = (context, ctx, change) => {
    const timer = globalThis.setInterval(change, amount.tick)
    context.after(() => {
      globalThis.clearInterval(timer)
    })
    return ctx
  },
  answer = z.looseObject({frames: z.array(aFrame).readonly(), reason: z.string().optional()}),
  /** @type {(ctx: Readonly<object>, frames: number, signal?: Readonly<AbortSignal>) => Promise<z.infer<typeof answer>>} */
  observe = async (ctx, frames, signal) => {
    const args = {
        components: [
          {against: 'body', id: 'figure/1'},
          {against: 'figure/1', id: 'body'}
        ],
        frames
      },
      /** @type {unknown} */
      result = await runEditorCommand(ctx, 'control', 'humanoit_observe_playback', args, {signal})
    return answer.parse(result)
  },
  refuse = () => assert.fail('Observation must not drive playback.'),
  // A closed body and a sleeve box, in an editor whose clip is playing. Playback controls all throw.
  scene = () => {
    const body = mergeVertices(new BoxGeometry().deleteAttribute('normal').deleteAttribute('uv')),
      group = new Group(),
      material = new MeshBasicMaterial(),
      mesh = new Mesh(body, material),
      motion = {id: 'Walk', pause: refuse, playing: true, seek: refuse, start: refuse, stop: refuse, time: 0},
      sleeve = new Mesh(new BoxGeometry(), material),
      stage = {figure: {geometry: body, group, mesh}},
      state = {body: {}, motion, origin: {id: 'play'}, pending: false, redo: [], stage, undo: []}
    group.add(mesh, sleeve)
    group.updateMatrixWorld()
    return {body: mesh, ctx: state, geometry: body, group, motion, sleeve}
  },
  // One observation of a fresh scene in which `change` happens after the first sample.
  /** @type {(context: Context, change: (parts: Readonly<{motion: object, sleeve: object}>) => void) => Promise<unknown[]>} */
  stopping = async (context, change) => {
    const {ctx, motion, sleeve} = scene(),
      playing = animate(context, ctx, () => {
        change({motion, sleeve})
      }),
      {frames, reason} = await observe(playing, amount.frames)
    return [reason, frames.length]
  },
  // The editor of a fresh scene whose sleeve is a facial fiber ribbon, posed on the GPU if `pose` is set.
  /** @type {(pose: unknown) => Readonly<object>} */
  strands = pose => {
    const {ctx, sleeve} = scene()
    lightFibers(sleeve, {}, 'brow')
    Object.assign(fiberState(sleeve), {pose})
    return ctx
  },
  // The editor of a fresh scene with a shader material on one mesh.
  /** @type {(name: 'body' | 'sleeve') => Readonly<object>} */
  tinted = name => {
    const parts = scene()
    Reflect.set(parts[name], 'material', new ShaderMaterial())
    return parts.ctx
  },
  // The editor of a fresh scene with one mesh hidden, as a baked take hides the garments it replaces.
  /** @type {(name: 'body' | 'group' | 'sleeve') => Readonly<object>} */
  hidden = name => {
    const parts = scene()
    Reflect.set(parts[name], 'visible', false)
    return parts.ctx
  },
  // Which of the sleeve and the body, each the other's neighbor, is left unmeasured.
  /** @type {(ctx: Readonly<object>) => Promise<boolean[]>} */
  unmeasured = async ctx => {
    const text = JSON.stringify(await observe(ctx, amount.one))
    return ['figure/1', 'body'].map(id => text.includes(`"id":"${id}","unavailable"`))
  }

const audited = z.looseObject({
  components: z.looseObject({attachmentDistance: z.number().nullable().optional()}).array(),
  findings: z.looseObject({code: z.string()}).array()
})

await test(
  'each sample of a playing clip has a later time and its own geometry',
  /** @param {Context} context - Restores globals. */
  async context => {
    const {ctx, geometry, motion, sleeve} = scene(),
      doubled = Float32Array.from(geometry.getAttribute('position').array, value => value * amount.two),
      playing = animate(context, Object.assign(ctx, {model: {restPositions: doubled}}), () => {
        motion.time += amount.one
        sleeve.position.setX(motion.time)
        sleeve.updateMatrixWorld()
      }),
      {frames, reason} = await observe(playing, amount.frames)
    assert.deepEqual([typeof reason, ctx.undo, ctx.redo], ['undefined', [], []])
    assert.equal(new Set(frames.map(frame => frame.time)).size, amount.frames)
    assert.equal(
      new Set(frames.map(frame => JSON.stringify(frame.components.map(part => part.bounds)))).size,
      amount.frames
    )
    assert.equal(
      new Set(
        frames.map(frame =>
          JSON.stringify(
            frame.findings.find(found => found.component === 'figure/1' && found.code === 'uvOverlap')
              ?.positions
          )
        )
      ).size,
      amount.frames,
      'positions follow the moving part'
    )
    assert.deepEqual(
      frames.slice(amount.one).map(frame => frame.components.map(part => typeof part.maxEdgeLengthChange)),
      [
        ['object', 'number'],
        ['object', 'number']
      ]
    )
  }
)

await test(
  'a limit is measured at each moment, on the joint of the neighbor',
  /** @param {Context} context - Restores globals. */
  async context => {
    const {ctx, geometry, motion, sleeve} = scene(),
      {count} = geometry.getAttribute('position'),
      playing = animate(context, ctx, () => {
        motion.time += amount.one
        sleeve.position.setX(motion.time)
        sleeve.updateMatrixWorld()
      }),
      attachment = {joint: 'head', maxDistance: amount.none, vertex: amount.none}
    Object.assign(ctx.body, {jointNames: ['head'], parents: [-1], skinIndices: new Uint8Array(count * 4)})
    Object.assign(ctx, {model: {joints: [amount.none, amount.none, amount.none]}})
    const components = [{against: 'body', id: 'figure/1'}, {id: 'body'}],
      chosen = {components, limits: {'figure/1': {attachment}}},
      /** @type {(name: string, query: object) => unknown} */
      run = (name, query) => runEditorCommand(playing, 'control', name, query, {}),
      {frames} = answer.parse(await run('humanoit_observe_playback', chosen)),
      still = audited.parse(await run('humanoit_audit_character', chosen)),
      unjointed = audited.parse(
        await run('humanoit_audit_character', {
          components,
          limits: {'figure/1': {attachment: {...attachment, joint: 'tail'}}}
        })
      ),
      parts = frames.flatMap(frame => frame.components),
      [first, , second] = parts.map(
        (/** @type {Readonly<{attachmentDistance?: number | null | undefined}>} */ part) =>
          Number(part.attachmentDistance)
      )
    assert.ok(Number(second) > Number(first), 'the distance follows the moving part')
    assert.ok(
      still.findings.some(
        (/** @type {Readonly<Record<string, unknown>>} */ found) => found.code === 'attachment'
      ),
      'over the limit is a finding'
    )
    assert.partialDeepStrictEqual(unjointed.components[amount.none], {
      attachmentDistance: null,
      unknown: ['attachment']
    })
    assert.throws(() => run('humanoit_audit_character', {components, limits: {other: {}}}))
    assert.ok(
      parts.every(
        (/** @type {Readonly<Record<string, unknown>>} */ part) =>
          part.id !== 'body' || !('attachmentDistance' in part)
      ),
      'no distance without the limit'
    )
  }
)

await test('a component or neighbor that the GPU moves is not measured', async () => {
  const seen = await Promise.all([
    unmeasured(tinted('sleeve')),
    unmeasured(tinted('body')),
    unmeasured(strands({})),
    unmeasured(strands(false))
  ])
  assert.deepEqual(seen, [
    [true, true],
    [false, false],
    [true, true],
    [false, false]
  ])
})

await test('a component or neighbor hidden during playback is not measured', async () => {
  const seen = await Promise.all(['sleeve', 'group', 'body'].map(name => unmeasured(hidden(name))))
  // The body is read from its CPU surface, which a hidden mesh keeps current.
  assert.deepEqual(seen, [
    [true, true],
    [true, true],
    [false, false]
  ])
  // Stopped, the hidden mesh is measured as before.
  const stopped = await runEditorCommand(hidden('sleeve'), 'control', 'humanoit_audit_character', {
    components: [{id: 'figure/1'}]
  })
  assert.doesNotMatch(JSON.stringify(stopped), /unavailable/u)
})

await test(
  'observation ends with a reason and keeps the frames already read',
  /** @param {Context} context - Restores globals. */
  async context => {
    const changed = await stopping(context, ({motion}) => {
        Reflect.set(motion, 'id', 'Run')
      }),
      replaced = await stopping(context, ({motion, sleeve}) => {
        Reflect.set(motion, 'time', amount.one)
        Reflect.set(sleeve, 'geometry', new BoxGeometry(amount.one, amount.one, amount.one, amount.two))
      }),
      stopped = await stopping(context, ({motion}) => {
        Reflect.set(motion, 'playing', false)
      }),
      covered = await stopping(context, ({motion, sleeve}) => {
        Reflect.set(motion, 'time', amount.one)
        Reflect.set(sleeve, 'visible', false)
      })
    assert.deepEqual(
      [stopped, changed, replaced, covered],
      [
        ['Playback stopped.', amount.one],
        ['The clip changed.', amount.one],
        ['Component figure/1 or its neighbor was replaced, hidden or removed.', amount.one],
        ['Component figure/1 or its neighbor was replaced, hidden or removed.', amount.one]
      ]
    )
  }
)

await test(
  'revoked control and a busy editor stop an observation between samples',
  /** @param {Context} context - Restores globals. */
  async context => {
    const control = new globalThis.AbortController(),
      {ctx, motion} = scene(),
      idle = scene().ctx,
      revoked = animate(context, ctx, () => {
        motion.time += amount.one
        control.abort()
      })
    await assert.rejects(observe(revoked, amount.two, control.signal), {name: 'AbortError'})
    // Busy only for a moment on a still clip: the check at each poll must see it.
    globalThis.setTimeout(() => {
      Object.assign(idle, {pending: true})
    }, amount.tick)
    globalThis.setTimeout(() => {
      Object.assign(idle, {pending: false})
    }, amount.busy)
    await assert.rejects(observe(idle, amount.two), /Finish the active edit/u)
  }
)

await test('observation stalls on a still clip, and is refused without playback or for bad input', async () => {
  const {ctx, motion} = scene()
  assert.partialDeepStrictEqual(await observe(ctx, amount.two), {reason: 'Playback stalled.'})
  await assert.rejects(observe(ctx, amount.tooMany), /Invalid editor arguments/u)
  motion.playing = false
  await assert.rejects(observe(ctx, amount.two), /Playback is not running/u)
  Reflect.deleteProperty(ctx, 'motion')
  await assert.rejects(observe(ctx, amount.two), /Playback is not running/u)
})
