import {
  BufferGeometry,
  DirectionalLight,
  Mesh,
  MeshStandardMaterial,
  RectAreaLight,
  Scene,
  Vector3
} from 'three/webgpu'
import {MotionBudget} from './motion-budget.ts'
import {PortraitLights} from './lighting.ts'
import {SurfaceFilter} from './surface-filter.ts'
import assert from 'node:assert/strict'
import {test} from 'node:test'

await test('motion limits respect the output and compact viewport', () => {
  assert.equal(new MotionBudget('max', 1024, false).side, 640)
  assert.equal(new MotionBudget('max', 512, false).side, 512)
  assert.equal(new MotionBudget('max', 1024, true).side, 256)
  assert.equal(new MotionBudget('30', 512, true).side, 128)
  assert.throws(() => new MotionBudget('30', 0, true), RangeError)
  assert.throws(() => new MotionBudget('120', 512, false), RangeError)
})

/**
 * @param {Readonly<MotionBudget>} budget - Active motion quality.
 * @param {number} ms - Completed frame time.
 * @param {number} count - Frames to observe.
 * @returns {void} Updates the controller.
 */
function feed(budget, ms, count) {
  for (let index = 0; index < count; index += 1) {
    budget.observe(ms, true)
  }
}

const windowFrames = 24
const slow = 40
const fast = 10
const longRun = 400
const firstRise = 384
const maxWork = 8
const reducedWork = 7

await test('raise resolution before path work and cut work first when slow', () => {
  const budget = new MotionBudget('30', 1024, false)
  const beforeRise = 43
  feed(budget, fast, beforeRise)
  assert.equal(budget.side, 256)
  feed(budget, fast, 1)
  assert.equal(budget.side, firstRise)
  feed(budget, fast, longRun)
  assert.deepEqual([budget.side, budget.units], [640, maxWork])
  feed(budget, slow, windowFrames)
  assert.deepEqual([budget.side, budget.units], [640, reducedWork])
})

await test('higher target reacts to the same workload', () => {
  const normal = new MotionBudget('30', 512, false)
  const quick = new MotionBudget('60', 512, false)
  const moderate = 25
  feed(normal, moderate, windowFrames)
  feed(quick, moderate, windowFrames)
  assert.equal(normal.side, 256)
  assert.ok(quick.side < 256)
})
await test('compact motion recovers after reaching the floor', () => {
  const compact = new MotionBudget('30', 1024, true)
  feed(compact, slow, longRun)
  assert.equal(compact.side, 80)
  feed(compact, fast, longRun)
  assert.equal(compact.side, 256)
})

await test('hidden frames, invalid times and isolated spikes do not affect quality', () => {
  const budget = new MotionBudget('30', 512, false)
  const almost = 23
  feed(budget, fast, almost)
  budget.observe(slow, true)
  budget.observe(slow, false)
  feed(budget, fast, windowFrames)
  budget.observe(Number.NaN, true)
  assert.equal(budget.side, 256)
})

await test('soft portrait preserves the actual Classic lights and subject', () => {
  const scene = new Scene()
  const classic = new DirectionalLight()
  scene.add(classic)
  const rig = new PortraitLights(scene, new Vector3(), new Vector3(1, 1, 1))
  rig.upload(() => {
    for (const light of scene.children) {
      assert.ok(light instanceof RectAreaLight)
    }
    assert.ok(scene.children.length > 0)
  })
  assert.equal(scene.children[0], classic)
  assert.throws(() => {
    rig.upload(() => {
      throw new Error('GPU error')
    })
  }, /GPU error/u)
  assert.equal(scene.children[0], classic)
})
await test('invalid lighting bounds cannot change the snapshot', () => {
  const scene = new Scene()
  assert.throws(() => new PortraitLights(scene, new Vector3(), new Vector3()), RangeError)
  assert.throws(() => new PortraitLights({}, new Vector3(), new Vector3()), TypeError)
  assert.equal(scene.children.length, 0)
})
await test('missing GPU queue cannot be treated as a completed frame', () => {
  assert.throws(() => MotionBudget.queue({}), TypeError)
  assert.throws(() => MotionBudget.queue({device: {queue: {onSubmittedWorkDone: true}}}), TypeError)
})

await test('source size preserves key flux while a different preset changes it', () => {
  const scene = new Scene()
  const rig = new PortraitLights(scene, new Vector3(), new Vector3(1, 1, 1))
  const sample = () => {
    let power = 0
    rig.upload(() => {
      const [light] = scene.children
      assert.ok(light instanceof RectAreaLight)
      power = light.width * light.height * light.intensity
    })
    return power
  }
  const initial = sample()
  const double = 200
  rig.adjust('soft', 0, double)
  assert.equal(sample(), initial)
  rig.adjust('neon', 0, double)
  assert.notEqual(sample(), initial)
  rig.dispose()
})
await test('invalid controls never enter the tracer', () => {
  const rig = new PortraitLights(new Scene(), new Vector3(), new Vector3(1, 1, 1))
  assert.throws(() => {
    rig.adjust('unknown', 0, 0)
  }, RangeError)
  assert.throws(() => {
    rig.adjust('soft', Number.NaN, 0)
  }, RangeError)
  assert.throws(() => {
    rig.adjust('soft', 0, 0)
  }, RangeError)
  rig.dispose()
})
await test('opaque guidance skips transparent or grouped surfaces', () => {
  const scene = new Scene()
  const material = new MeshStandardMaterial()
  const mesh = new Mesh(new BufferGeometry(), material)
  scene.add(mesh)
  assert.equal(SurfaceFilter.canGuide(scene), true)
  material.transparent = true
  assert.equal(SurfaceFilter.canGuide(scene), false)
  scene.clear().add(new Mesh(mesh.geometry, [new MeshStandardMaterial()]))
  assert.equal(SurfaceFilter.canGuide(scene), false)
})
