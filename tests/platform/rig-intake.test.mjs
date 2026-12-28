import assert from 'node:assert/strict'
import test, {mock, afterEach} from 'node:test'
import {BufferGeometry, Matrix4, Skeleton} from 'three'
import {loadRigPair} from '../../src/rig-preview/intake.ts'
import {writeGlb} from '../../src/rig/sparse.js'

// One triangle, a joint outside the mesh hierarchy, and an attached marker.
function rig(animated = true) {
  const bytes = new Uint8Array(200)
  new Float32Array(bytes.buffer, 0, 9).set([0, 0, 0, 1, 0, 0, 0, 1, 0])
  new Float32Array(bytes.buffer, 48, 12).set([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0])
  bytes.set([0, 1, 2], 96)
  new Float32Array(bytes.buffer, 100, 16).set(new Matrix4().toArray())
  new Float32Array(bytes.buffer, 164, 8).set([0, 1, 0, 0, 0, 0, 1, 0])
  const view = (/** @type {number} */ byteOffset, /** @type {number} */ byteLength) => ({
    buffer: 0,
    byteOffset,
    byteLength
  })
  const attr = (
    /** @type {number} */ bufferView,
    /** @type {string} */ type,
    count = 3,
    componentType = 5126
  ) => ({bufferView, componentType, count, type})
  const pos = {...attr(0, 'VEC3'), min: [0, 0, 0], max: [1, 1, 0]}
  const attributes = {POSITION: 0, JOINTS_0: 1, WEIGHTS_0: 2}
  const target = {node: 1, path: 'translation'}
  const clip = {channels: [{sampler: 0, target}], samplers: [{input: 5, output: 6}]}
  const doc = {
    asset: {version: '2.0'},
    scenes: [{nodes: [0, 1]}],
    nodes: [{mesh: 0, skin: 0}, {name: 'root', children: [2]}, {name: 'prop'}],
    meshes: [{primitives: [{attributes, indices: 3}]}],
    skins: [{joints: [1], inverseBindMatrices: 4}],
    buffers: [{byteLength: bytes.length}],
    bufferViews: [
      view(0, 36),
      view(36, 12),
      view(48, 48),
      view(96, 3),
      view(100, 64),
      view(164, 8),
      view(172, 24)
    ],
    accessors: [
      pos,
      attr(1, 'VEC4', 3, 5121),
      attr(2, 'VEC4'),
      attr(3, 'SCALAR', 3, 5121),
      attr(4, 'MAT4', 1),
      attr(5, 'SCALAR', 2),
      attr(6, 'VEC3', 2)
    ],
    animations: animated ? [clip] : []
  }
  return {bytes, doc, target, pos, pack: () => writeGlb(doc, bytes)}
}
afterEach(() => {
  mock.reset()
})
const source = rig().pack()
const neutral = rig(false).pack()
await test('preserve GLB order and immutable inputs through local edits and disposal', async () => {
  const before = source.slice()
  const original = neutral.slice()
  const pair = await loadRigPair(source, neutral, 0)
  const joint = pair.receiver.objects.at(1)
  assert.ok(joint)
  assert.equal(pair.receiver.objects.at(2)?.parent, joint)
  assert.equal(pair.receiver.nodes.at(2)?.parent, 1)
  assert.deepEqual(pair.receiver.joints, [1])
  assert.deepEqual(pair.source.channels, [{node: 1, path: 'translation'}])
  assert.equal(pair.source.clip.tracks.at(0)?.name, 'root.position')
  joint.position.y = 9
  assert.equal(pair.receiver.nodes.at(1)?.position.at(1), 0)
  assert.equal(pair.source.objects.at(1)?.position.y, 0)
  pair.dispose()
  assert.deepEqual(pair.receiver.scene.children, [])
  assert.deepEqual(source, before)
  assert.deepEqual(neutral, original)
})
await test('reject remote, malformed or unsupported data before preview', async () => {
  const network = mock.method(globalThis, 'fetch', () => {
    throw new Error('Unexpected fetch')
  })
  const bad = rig()
  const reject = async (/** @type {Readonly<object>} */ patch) => {
    const result = await loadRigPair(writeGlb({...bad.doc, ...patch}, bad.bytes), neutral, 0)
    result.dispose()
  }
  await assert.rejects(reject({buffers: [{byteLength: 200, uri: 'external.bin'}]}), /buffers/u)
  await assert.rejects(reject({images: [{uri: 'https://example.invalid/a'}]}), /Unsupported/u)
  await assert.rejects(reject({nodes: [{children: [0]}, {}]}), /cyclic/u)
  await assert.rejects(reject({nodes: [{scale: [2, 1, 1]}, {}]}), /scale/u)
  await assert.rejects(loadRigPair(source.slice(1), neutral, 0), /Invalid/u)
  await assert.rejects(loadRigPair(source, neutral, -1), /clip index/u)
  await assert.rejects(loadRigPair(source, source, 0), /neutral/u)
  await assert.rejects(reject({extensionsUsed: ['Unsupported']}), /Unsupported/u)
  await assert.rejects(reject({skins: [{joints: [1, 1], inverseBindMatrices: 4}]}), /joint list/u)
  await assert.rejects(loadRigPair(source, neutral, 1), /clip index/u)
  bad.target.path = 'scale'
  await assert.rejects(reject({}), /animations/u)
  bad.target.path = 'translation'
  const data = new DataView(bad.bytes.buffer)
  data.setFloat32(48, Number.NaN, true)
  await assert.rejects(reject({}), /Non-finite/u)
  data.setFloat32(48, 0.25, true)
  await assert.rejects(reject({}), /weights/u)
  data.setFloat32(48, 1, true)
  bad.bytes[96] = 255
  await assert.rejects(reject({}), /triangles/u)
  bad.pos.count = 100_000_000
  await assert.rejects(reject({}), /accessor/u)
  assert.equal(network.mock.callCount(), 0)
})
await test('release owned geometry and skeletons once on cancel, late failure and success', async () => {
  const geometry = mock.method(BufferGeometry.prototype, 'dispose')
  const skeleton = mock.method(Skeleton.prototype, 'dispose')
  const controller = new globalThis.AbortController()
  const pending = loadRigPair(source, neutral, 0, controller.signal)
  controller.abort()
  await assert.rejects(pending, {name: 'AbortError'})
  assert.equal(geometry.mock.callCount(), 1)
  const invalid = rig(false)
  new DataView(invalid.bytes.buffer).setFloat32(148, 1, true)
  await assert.rejects(loadRigPair(source, invalid.pack(), 0), /inverse bind/u)
  assert.equal(geometry.mock.callCount(), 3)
  const pair = await loadRigPair(source, neutral, 0)
  pair.dispose()
  pair.dispose()
  assert.equal(geometry.mock.callCount(), 5)
  assert.equal(skeleton.mock.callCount(), 5)
})

await test('accept the byte and node limits and reject the next size', async () => {
  const {doc, bytes} = rig()
  const nodes = [...doc.nodes, ...Array.from({length: 125}, () => ({}))]
  const scenes = [{nodes: [0, 1, ...Array.from({length: 125}, (_, i) => i + 3)]}]
  // The fixture consumes 195 bytes each as views, accessor arrays and references.
  // Two aliasing views use the rest of the 24 MiB work limit.
  const half = 12 * 1024 * 1024
  const last = {buffer: 0, byteLength: half - 3 * 195}
  const bufferViews = [...doc.bufferViews, {buffer: 0, byteLength: half}, last]
  const full = {...doc, nodes, scenes, bufferViews, buffers: [{byteLength: 16_777_216}]}
  const size = 16_777_216 - writeGlb(full, new Uint8Array()).length
  const payload = new Uint8Array(size)
  payload.set(bytes)
  const packed = writeGlb({...full, buffers: [{byteLength: size}]}, payload)
  assert.equal(packed.byteLength, 16_777_216)
  const pair = await loadRigPair(packed, neutral, 0)
  assert.equal(pair.source.nodes.length, 128)
  pair.dispose()
  last.byteLength += 1
  const over = writeGlb({...full, buffers: [{byteLength: size}]}, payload)
  await assert.rejects(loadRigPair(over, neutral, 0), /budget/u)
  await assert.rejects(loadRigPair(new Uint8Array(16_777_217), neutral, 0), /size/u)
  await assert.rejects(loadRigPair(writeGlb({...doc, nodes: [...nodes, {}]}, bytes), neutral, 0), /nodes/u)
})

await test('bound JSON before parsing at 256 KiB', async () => {
  const {doc, bytes} = rig()
  const pack = (/** @type {number} */ n) =>
    writeGlb({...doc, asset: {version: '2.0', generator: 'x'.repeat(n)}}, bytes)
  const room = 262_144 - new DataView(pack(0).buffer).getUint32(12, true)
  const pair = await loadRigPair(pack(room), neutral, 0)
  pair.dispose()
  await assert.rejects(loadRigPair(pack(room + 4), neutral, 0), /JSON size/u)
})
