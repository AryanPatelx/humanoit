import {
  BufferGeometry,
  DirectionalLight,
  Mesh,
  MeshStandardMaterial,
  RectAreaLight,
  Scene,
  Vector3
} from 'three/webgpu'
import {argv, stdout} from 'node:process'
import {MotionBudget} from './motion-budget.ts'
import {PortraitLights} from './lighting.ts'
import {SurfaceFilter} from './surface-filter.ts'
import assert from 'node:assert/strict'
import path from 'node:path'
import {readFile} from 'node:fs/promises'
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
  const fixed = new MotionBudget('max', 1024, true)
  feed(fixed, slow, longRun)
  assert.deepEqual([fixed.side, fixed.units], [256, maxWork])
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

const second = 1000
const seconds = 15
const duration = seconds * second
const percentile = 0.95

/**
 * Count empty seconds and include any stall at either end of the fixed window.
 * @param {readonly number[]} times - Ordered completion offsets in ms.
 * @returns {{counts:number[], gaps:number[]}} Window bins and intervals.
 */
function intervals(times) {
  const counts = Array.from({length: seconds}, () => 0)
  const gaps = []
  let previous = 0
  for (const time of times) {
    assert.ok(Number.isFinite(time) && time >= previous && time < duration)
    const index = Math.floor(time / second)
    counts[index] = (counts[index] ?? 0) + 1
    gaps.push(time - previous)
    previous = time
  }
  return {counts, gaps: [...gaps, duration - previous]}
}

/**
 * A fast average cannot compensate for a slow second.
 * @param {readonly number[]} times - Queue completions in ms since warm-up ended.
 * @param {30 | 60} target - Requested FPS.
 * @returns {{fps:number, slowest:number, p95:number, misses:number, pass:boolean}} Wall pacing.
 */
function pacing(times, target) {
  const {counts, gaps} = intervals(times)
  gaps.sort((left, right) => left - right)
  const p95 = gaps[Math.ceil(gaps.length * percentile) - 1] ?? duration
  const fps = times.length / seconds
  const slowest = Math.min(...counts)
  const deadline = second / target
  const misses = gaps.filter(gap => gap > deadline).length
  return {fps, misses, p95, pass: fps >= target && slowest >= target && p95 <= deadline, slowest}
}

await test('frame pacing rejects a hidden stall despite a fast average', () => {
  const interval = 20
  const times = Array.from({length: duration / interval}, (unused, index) => index * interval)
  assert.ok(pacing(times, 30).pass)
  assert.equal(pacing(times, 60).pass, false)
  const stalled = pacing(times.slice(second / interval), 30)
  assert.ok(stalled.fps > 30 && stalled.misses > 0)
  assert.equal(stalled.pass, false)
  assert.equal(pacing([], 30).pass, false)
  assert.throws(() => pacing([1, 0], 30))
  assert.throws(() => pacing([Number.NaN], 30))
})
const origin = 'http://127.0.0.1'
/** @returns {Promise<(route: Pick<import('playwright-core').Route,'request'|'abort'|'fulfill'>)=>Promise<void>>} Intercept every request in memory. */
async function pages() {
  const {build} = await import('esbuild')
  const html = await readFile(new globalThis.URL('viewer.html', import.meta.url), 'utf8')
  const {outputFiles} = await build({
    absWorkingDir: import.meta.dirname,
    bundle: true,
    define: {__PHOTO_LIVE__: 'false'},
    entryPoints: ['orbit.ts', 'viewer.js'],
    external: ['oidn-webgpu'],
    format: 'esm',
    outdir: 'preview',
    write: false
  })
  const files = new Map([
    [`${origin}/`, '<!doctype html><body><script type="module" src="/__photo/orbit.js"></script>'],
    [`${origin}/__photo/`, html.replace('RENDER_KEY', '')]
  ])
  for (const file of outputFiles) {
    files.set(`${origin}/__photo/${path.basename(file.path)}`, file.text)
  }
  /** @param {Pick<import('playwright-core').Route,'request'|'abort'|'fulfill'>} route - Local page request. */
  async function respond(route) {
    const url = route.request().url()
    const body = files.get(url)
    if (typeof body !== 'string') {
      await route.abort()
      return
    }
    let contentType = 'text/html'
    if (url.endsWith('.js')) {
      contentType = 'text/javascript'
    }
    await route.fulfill({body, contentType})
  }
  return respond
}

/** @param {Readonly<Pick<import('playwright-core').Page,'frameLocator'|'locator'>> & {readonly mouse: Pick<import('playwright-core').Mouse,'down'|'up'>}} page - Orbit controls. */
async function drag(page) {
  await page.locator('#prepared').waitFor({state: 'attached'})
  await page.frameLocator('iframe').locator('canvas').hover()
  await page.mouse.down()
  await page.locator('#release').waitFor({state: 'attached'})
  await page.mouse.up()
  await page.locator('#finished').waitFor({state: 'attached'})
}
/** @returns {Promise<void>} Render through an isolated page with no network access. */
async function orbit() {
  const {chromium} = await import('playwright-core')
  const respond = await pages()
  const browser = await chromium.launch({channel: 'msedge'})
  async function measure() {
    const page = await browser.newPage({serviceWorkers: 'block'})
    page.setDefaultTimeout(60 * second)
    await page.route('**/*', respond)
    await page.goto(origin)
    await drag(page)
    const times = await page.evaluate(() => {
      const offsets = []
      for (const entry of globalThis.performance.getEntriesByName('completed')) {
        offsets.push(entry.startTime)
      }
      return offsets
    })
    const result = pacing(times, 30)
    stdout.write(`${browser.version()} ${await page.title()} ${JSON.stringify(result)}\n`)
    assert.ok(result.pass)
  }
  try {
    await measure()
  } finally {
    await browser.close()
  }
}
if (argv.includes('--orbit')) {
  await test('WebGPU camera orbit', orbit)
}
