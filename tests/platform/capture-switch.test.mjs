import assert from 'node:assert/strict'
import {editorSession} from '../../src/automation/session.js'
import {pairedTab} from '../wizard/paired-tab.mjs'
import {registerHooks} from 'node:module'
import test from 'node:test'

/**
 * @typedef {Readonly<{id: string, drape?: unknown}>} Layer
 * @typedef {Readonly<{error: string, result: Readonly<{job: string, nextOffset: number, status: string}>}>} Reply
 * @typedef {Readonly<{onclose: () => void, onmessage: (event: Readonly<{data: string}>) => Promise<void>, last: Reply}>} Socket
 * @typedef {Readonly<Pick<ReturnType<typeof editorSession>,
 *   'disable' | 'enabled' | 'leaveProject' | 'replacePairing' | 'setPermission'>>} Assistant
 * @typedef {Readonly<{assistant: Assistant, socket: Socket}>} Tab
 * @typedef {Readonly<{aborted: boolean}>} Signal
 * @typedef {Readonly<{mock: Readonly<{timers: Readonly<{reset: () => void}>}>}>} Context
 * @typedef {Readonly<{signal: Signal, valid: () => boolean, progress: (value: number) => void}>} Bake
 * @typedef {Tab & Readonly<{drape: unknown, item: Layer, solver: Readonly<{signal?: Signal}>,
 *   finish: () => Promise<void>, pair: () => Promise<void>, send: (name: string, args: object) => Promise<Reply>,
 *   version: () => unknown}>} Scene
 * @typedef {Readonly<{dropped: () => Promise<void>, kept: () => Promise<void>}>} Work
 */

// Empty private tables, and a wizard provider that only records the signal its work would hold.
const stubs = {
  '/src/epic/tables.js': 'export default {}',
  '/src/posing/solver-data.js':
    'export const drivers=[],twists={},count=0,rows=[],columns=[],basis=[],packed=null,predictor=null',
  '/src/wizard/controller.js': `export async function wizardCommand(name,args,signal){
    globalThis.wizardSignal=signal
    return {id:args.wizardId,revision:args.revision??args.since}
  }`
}
registerHooks({
  /** @type {(url: string, context: object, next: Parameters<import('node:module').LoadHookSync>[2]) =>
   *   ReturnType<import('node:module').LoadHookSync>} */
  load: (url, context, nextLoad) => {
    for (const [path, source] of Object.entries(stubs)) {
      if (url.endsWith(path)) {
        return {format: 'module', shortCircuit: true, source}
      }
    }
    return nextLoad(url, context)
  }
})
const {addGarment, createWardrobe} = await import('../../src/clothing/wardrobe.js')
const {bakeProjectDrape} = await import('../../src/clothing/project-bake.js')
const {packDrape} = await import('../../src/clothing/drape.js')
const {versionOf} = await import('../../src/automation/outfit.js')

const fixture = {chunk: 'AAAA', coordinates: 9, drift: 0.001, keyLength: 24, offset: 0, quaternion: 4}

/** @type {(value: unknown) => value is Layer} */
const isLayer = value => typeof value === 'object' && value !== null && 'id' in value

const heldSolver = () => {
  /** @type {TransformStream<unknown, unknown>} */
  const release = new globalThis.TransformStream()
  const reader = release.readable.getReader()
  /** @type {{writer: WritableStreamDefaultWriter<unknown>, signal?: Signal, baked?: unknown}} */
  const solver = {writer: release.writable.getWriter()}
  /** @type {(layer: unknown, taken: unknown, signal: Signal) => Promise<unknown>} */
  const solve = async (_layer, _taken, signal) => {
    solver.signal = signal
    const {value} = await reader.read()
    return value
  }
  return {solve, solver}
}

const drapedLayer = () => {
  const wardrobe = createWardrobe()
  /** @type {unknown} */
  const item = addGarment(wardrobe, 'custom', {name: 'Draft'})
  assert.ok(isLayer(item))
  const base = new Float32Array(fixture.coordinates)
  const rotations = new Float32Array(fixture.quaternion)
  const snapshot = {base, key: 'a'.repeat(fixture.keyLength), rotations, valid: () => true}
  Object.assign(item, {drape: packDrape(snapshot, [...base])})
  return {base, item, snapshot, wardrobe}
}

const editorContext = () => {
  const {base, item, snapshot, wardrobe} = drapedLayer()
  const instance = {
    bakeInput: () => snapshot,
    reset() {
      // The fake mesh has nothing to reset.
    }
  }
  const {solve, solver} = heldSolver()
  const state = {engine: 'epic', look: {}, wardrobe}
  const ctx = {
    clothing: {
      /** @type {(target: Layer, request: Bake) => unknown} */
      bakeGarment: (target, request) => {
        const options = Object.assign(request, {interactive: false, solve})
        solver.baked = bakeProjectDrape(ctx, target, instance, options)
        return solver.baked
      },
      baked: () => true,
      hasDraft: () => false
    },
    /** @type {(change: (state: object) => void) => void} */
    edit(change) {
      change(state)
    },
    files: {},
    motion: {},
    origin: {},
    panel() {
      // The test has no panel to redraw.
    }
  }
  // `s` is the editor's own key for its project state.
  Reflect.set(ctx, 's', state)
  const finish = async () => {
    const positions = Array.from(base, value => value + fixture.drift)
    await solver.writer.write({positions, stats: {backend: 'cpu', meanMovementMm: 1}})
    // The editor attached its handlers first, so they have run once this settles.
    await Promise.allSettled([solver.baked])
  }
  return {ctx, finish, item, solver}
}

/** @type {(value: unknown) => value is Tab} */
const isTab = value =>
  typeof value === 'object' && value !== null && 'assistant' in value && 'socket' in value

/** @type {(context: Context) => Promise<Scene>} */
const garmentTab = async context => {
  const {ctx, finish, item, solver} = editorContext()
  /** @type {() => Promise<Tab>} */
  const pair = async () => {
    /** @type {unknown} */
    const tab = await pairedTab(context, editorSession, ctx)
    // The solver only runs for a local editor.
    globalThis.location.hostname = '127.0.0.1'
    assert.ok(isTab(tab))
    return tab
  }
  const tab = await pair()
  return Object.assign(tab, {
    drape: item.drape,
    finish,
    item,
    pair: async () => {
      Object.assign(tab, await pair())
    },
    /** @type {(name: string, args: object) => Promise<Reply>} */
    send: async (name, args) => {
      const packet = {api: 2, args, id: globalThis.crypto.randomUUID(), name: `humanoit_${name}`}
      await tab.socket.onmessage({data: JSON.stringify(packet)})
      return tab.socket.last
    },
    solver,
    /** @returns {unknown} The outfit version a command has to quote. */
    version: () => versionOf(ctx)
  })
}

/** @type {(name: string, target: (scene: Scene) => object, mimeType?: string) => (scene: Scene) => Promise<Work>} */
const upload = (name, target, mimeType) => async scene => {
  const input = target(scene)
  /** @type {(offset: number) => Promise<Reply>} */
  const sendAt = async offset => {
    const chunk = {data: fixture.chunk, final: false, mimeType, offset}
    const reply = await scene.send(name, Object.assign(input, {chunk}))
    return reply
  }
  const started = await sendAt(fixture.offset)
  assert.equal(started.result.nextOffset, fixture.chunk.length)
  return {
    dropped: async () => {
      const reply = await sendAt(fixture.chunk.length)
      assert.match(reply.error, /upload changed or interrupted/u)
    },
    kept: async () => {
      const reply = await sendAt(fixture.chunk.length)
      assert.equal(reply.result.nextOffset, fixture.chunk.length + fixture.chunk.length)
    }
  }
}

/** @type {(scene: Scene, aborted: boolean) => void} */
const assertAborted = (scene, aborted) => {
  assert.ok(scene.solver.signal)
  assert.equal(scene.solver.signal.aborted, aborted)
}

/** @type {(scene: Scene) => Promise<Work>} */
const bake = async scene => {
  const {id} = scene.item
  const started = await scene.send('bake_garment', {id, version: scene.version()})
  const status = async () => {
    const reply = await scene.send('garment_bake_status', {id, job: started.result.job})
    return reply.result.status
  }
  return {
    dropped: async () => {
      assertAborted(scene, true)
      await scene.finish()
      assert.equal(scene.item.drape, scene.drape)
    },
    kept: async () => {
      assert.equal(await status(), 'baking')
      await scene.finish()
      assert.equal(await status(), 'baked')
    }
  }
}

const garmentWork = {
  bake,
  'garment upload': upload('import_garment', scene => ({format: 'garment.json', version: scene.version()})),
  'map upload': upload('set_garment_map', scene => ({
    id: scene.item.id,
    key: 'normalMap',
    version: scene.version()
  }))
}
const wizardImage = upload(
  'wizard_publish',
  () => ({nodeId: 'head', revision: 1, slot: 'eyes', wizardId: globalThis.crypto.randomUUID()}),
  'image/png'
)
/** @type {Record<string, (assistant: Assistant) => void>} */
const stops = {
  'closing the page': () => {
    globalThis.window.dispatchEvent(new globalThis.Event('pagehide'))
  },
  'disabling MCP': assistant => {
    assistant.disable()
  },
  'leaving the project': assistant => {
    assistant.leaveProject()
  },
  'turning off editor control': assistant => {
    assistant.setPermission('control', false)
  }
}

/** @type {(name: string, run: (context: Context) => Promise<void>) => Promise<void>} */
const scenario = async (name, run) => {
  await test(name, run)
}

const tests = []
for (const [work, begin] of Object.entries(garmentWork)) {
  for (const [scope, label] of Object.entries({capture: 'captures', files: 'project files'})) {
    tests.push(
      scenario(`turning off ${label} keeps a running ${work}`, async context => {
        const scene = await garmentTab(context)
        const running = await begin(scene)
        scene.assistant.setPermission(scope, false)
        await running.kept()
      })
    )
  }
  for (const [stop, apply] of Object.entries(stops)) {
    tests.push(
      scenario(`${stop} drops a running ${work}`, async context => {
        const scene = await garmentTab(context)
        const running = await begin(scene)
        apply(scene.assistant)
        // Grant control again: in the same tab, or through a new pairing after a full stop.
        if (scene.assistant.enabled) {
          scene.assistant.setPermission('control', true)
        } else {
          context.mock.timers.reset()
          await scene.pair()
        }
        await running.dropped()
      })
    )
  }
}
await Promise.all(tests)

await scenario('turning off captures still stops wizard work and its image upload', async context => {
  const scene = await garmentTab(context)
  const running = await wizardImage(scene)
  /** @type {unknown} */
  const provider = Reflect.get(globalThis, 'wizardSignal')
  assert.ok(provider instanceof globalThis.AbortSignal)
  scene.assistant.setPermission('capture', false)
  assert.equal(provider.aborted, true)
  scene.assistant.setPermission('capture', true)
  await running.dropped()
})

await scenario('renewing a reconnecting pairing keeps a bake running and revocable', async context => {
  const scene = await garmentTab(context)
  await bake(scene)
  scene.socket.onclose()
  scene.assistant.replacePairing()
  assertAborted(scene, false)
  scene.assistant.disable()
  assertAborted(scene, true)
})
