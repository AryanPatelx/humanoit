import assert from 'node:assert/strict'
import {editorSession} from '../../src/automation/session.js'
import {pairedTab} from '../wizard/paired-tab.mjs'
import {registerHooks} from 'node:module'
import {setImmediate} from 'node:timers/promises'
import test from 'node:test'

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
  load(url, context, nextLoad) {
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
const {versionOf} = await import('../../src/automation/outfit.js')

async function garmentTab(context) {
  const wardrobe = createWardrobe()
  const item = addGarment(wardrobe, 'custom', {name: 'Draft'})
  const key = 'a'.repeat(24)
  const base = new Float32Array([0, 0, 0, 0.05, 0, 0, 0.05, 0.05, 0])
  const solved = Promise.withResolvers()
  item.drape = {key, offsets: 'AAAAAAAA', rotations: [0, 0, 0, 1], version: 1}
  const scene = {drape: item.drape, item}
  const instance = {bakeInput: () => ({base, key, rotations: [0, 0, 0, 1], valid: () => true}), reset() {}}
  function solve(_item, _snapshot, signal) {
    scene.solver = signal
    return solved.promise
  }
  function bakeGarment(target, request) {
    return bakeProjectDrape(ctx, target, instance, {...request, interactive: false, solve})
  }
  const ctx = {
    clothing: {bakeGarment, baked: () => true, hasDraft: () => false},
    edit(change) {
      change(this.s)
    },
    files: {folderId: null},
    motion: {},
    origin: {},
    panel() {},
    s: {engine: 'epic', look: {}, wardrobe}
  }
  scene.pair = async () => {
    Object.assign(scene, await pairedTab(context, editorSession, ctx))
    // The solver only runs for a local editor.
    location.hostname = '127.0.0.1'
  }
  scene.send = async (name, args) => {
    const packet = {api: 2, args, id: crypto.randomUUID(), name: 'humanoit_' + name}
    await scene.socket.onmessage({data: JSON.stringify(packet)})
    return scene.socket.last
  }
  scene.version = () => versionOf(ctx)
  scene.finish = async () => {
    const positions = Array.from(base, value => value + 0.001)
    solved.resolve({positions, stats: {backend: 'cpu', meanMovementMm: 1}})
    await setImmediate()
  }
  await scene.pair()
  return scene
}

function upload(name, target) {
  return async scene => {
    const input = {...target(scene), version: scene.version()}
    const sendAt = offset => scene.send(name, {...input, chunk: {data: 'AAAA', final: false, offset}})
    const started = await sendAt(0)
    assert.equal(started.result?.nextOffset, 4)
    return {
      async dropped() {
        const reply = await sendAt(4)
        assert.match(reply.error, /upload changed or interrupted/)
      },
      async kept() {
        const reply = await sendAt(4)
        assert.equal(reply.result?.nextOffset, 8)
      }
    }
  }
}

async function bake(scene) {
  const {id} = scene.item
  const started = await scene.send('bake_garment', {id, version: scene.version()})
  async function status() {
    const reply = await scene.send('garment_bake_status', {id, job: started.result.job})
    return reply.result?.status
  }
  return {
    async dropped() {
      assert.equal(scene.solver.aborted, true)
      await scene.finish()
      assert.equal(scene.item.drape, scene.drape)
    },
    async kept() {
      assert.equal(await status(), 'baking')
      await scene.finish()
      assert.equal(await status(), 'baked')
    }
  }
}

const garmentWork = {
  bake,
  'garment upload': upload('import_garment', () => ({format: 'garment.json'})),
  'map upload': upload('set_garment_map', scene => ({id: scene.item.id, key: 'normalMap'}))
}
const stops = {
  'closing the page': () => window.dispatchEvent(new Event('pagehide')),
  'disabling MCP': assistant => assistant.disable(),
  'leaving the project': assistant => assistant.leaveProject(),
  'turning off editor control': assistant => assistant.setPermission('control', false)
}

for (const [work, begin] of Object.entries(garmentWork)) {
  for (const scope of ['capture', 'files']) {
    const label = scope === 'capture' ? 'captures' : 'project files'
    test(`turning off ${label} keeps a running ${work}`, async context => {
      const scene = await garmentTab(context)
      const running = await begin(scene)
      scene.assistant.setPermission(scope, false)
      await running.kept()
    })
  }
  for (const [stop, apply] of Object.entries(stops)) {
    test(`${stop} drops a running ${work}`, async context => {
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
  }
}

test('turning off captures still stops wizard provider work and its pending image upload', async context => {
  const scene = await garmentTab(context)
  const args = {nodeId: 'head', revision: 1, slot: 'eyes', wizardId: crypto.randomUUID()}
  function sendAt(offset) {
    const chunk = {data: 'AAAA', final: false, mimeType: 'image/png', offset}
    return scene.send('wizard_publish', {...args, chunk})
  }
  const started = await sendAt(0)
  assert.equal(started.result?.nextOffset, 4)
  const provider = globalThis.wizardSignal
  scene.assistant.setPermission('capture', false)
  assert.equal(provider.aborted, true)
  scene.assistant.setPermission('capture', true)
  const reply = await sendAt(4)
  assert.match(reply.error, /upload changed or interrupted/)
})

test('renewing a reconnecting pairing keeps a bake running and revocable', async context => {
  const scene = await garmentTab(context)
  await bake(scene)
  scene.socket.onclose()
  scene.assistant.replacePairing()
  assert.equal(scene.solver.aborted, false)
  scene.assistant.disable()
  assert.equal(scene.solver.aborted, true)
})
