// HAIR_BROWSER=1 node --test tests/hair-studio/saved-job.test.mjs
// A saved hair job is cleared only once its draft is shown. No network or provider requests.
import assert from 'node:assert/strict'
import {build} from 'esbuild'
import {chromium} from 'playwright-core'
import test from 'node:test'

/**
 * @import {Browser, Page, Route} from 'playwright-core'
 */
/** @typedef {Readonly<{job: string, label: string, passed: string, recent: number, route: string}>} Job */
/** @typedef {Readonly<Pick<Route, 'fulfill' | 'request'>>} Request */
/** @typedef {Readonly<Pick<Page, 'evaluate' | 'getByRole' | 'getByText' | 'goto' | 'locator' | 'waitForFunction'>>} Screen */
/**
 * @typedef {object} Context The parts of node:test's TestContext used here.
 * @property {(hook: () => Promise<void>) => void} after Runs once the test ends.
 * @property {(name: string, body: () => Promise<void>) => Promise<void>} test Adds a subtest.
 */
/** @typedef {Readonly<{errors: readonly string[], page: Screen}>} Opened */

/** @type {readonly Job[]} */
const jobs = [
  {job: '.meshy', label: 'Resume Meshy job', passed: 'undefined', recent: 0, route: 'poll'},
  {job: '', label: 'Resume earlier 3D job', passed: 'lime', recent: 0, route: 'poll'},
  {job: '.safe', label: 'Resume 3D Hair', passed: '-12', recent: 1, route: 'safe-poll'}
]
const jobKey = 'forma.hair.task.test.fixture'
const timeout = 5000
const none = 0
const origin = 0
const edge = 0.1
const version = 2
const wordBytes = 4
// The GLB header has three words and each of its two chunks has two more.
const glbWords = 7
// The provider requests of the case on screen, without the status checks.
/** @type {string[]} */
const sent = []
/*
 * Storage is in memory. Thumbnails need a real WebGL renderer. For the 'hold' outcome the first save
 * waits for a 'release' event, so a case can act while a draft is being saved.
 */
const stubs = {
  '/app/storage.js': `let held=location.search.endsWith('=hold')
export async function saveAsset(){
  if(held){held=false;document.body.dataset.holding='true'
    await new Promise(release=>addEventListener('release',release,{once:true}))}
  return {id:crypto.randomUUID()}
}
export const getAsset=0,listHairstyles=0,saveHairstyle=0,removeHairstyle=0,listRecentHairstyles=0
export const removeRecentHairstyle=0
export function saveRecentHairstyle(){document.body.dataset.recent=1+Number(document.body.dataset.recent??0)}`,
  '/mannequin.js': 'export const hairThumbnail=()=>"",mannequin=0'
}

/** @type {(text: string) => Uint8Array} */
const ascii = text => new globalThis.TextEncoder().encode(text)
/** @type {(...values: readonly number[]) => Uint8Array} */
const words = (...values) => new Uint8Array(new Uint32Array(values).buffer)

/*
 * A single embedded triangle with some depth, which the real fitter needs. The JSON is space-padded to
 * a multiple of four bytes, followed by 36 bytes of positions.
 */
/** @type {() => Buffer} */
const mesh = () => {
  const points = new Float32Array([origin, origin, origin, edge, origin, origin, origin, edge, edge])
  const json =
    '{"asset":{"version":"2.0"},"scene":0,"scenes":[{"nodes":[0]}],"nodes":[{"mesh":0}],' +
    '"meshes":[{"primitives":[{"attributes":{"POSITION":0}}]}],"buffers":[{"byteLength":36}],' +
    '"bufferViews":[{"buffer":0,"byteLength":36}],"accessors":[{"bufferView":0,"componentType":5126,' +
    '"count":3,"type":"VEC3","min":[0,0,0],"max":[0.1,0.1,0.1]}]}'
  const text = ascii(json.padEnd(Math.ceil(json.length / wordBytes) * wordBytes))
  const total = wordBytes * glbWords + text.length + points.byteLength
  return globalThis.Buffer.concat([
    ascii('glTF'),
    words(version, total, text.length),
    ascii('JSON'),
    text,
    words(points.byteLength),
    ascii('BIN\0'),
    new Uint8Array(points.buffer)
  ])
}

// The smallest strand file the fitter accepts: 480 two-point strands around a scalp.
/** @type {() => Buffer} */
const strands = () => {
  const count = 480
  const points = 2
  const radius = 100
  const root = 40
  const tip = -60
  // RGB 05219a.
  const color = 336_282
  const ids = Array.from({length: count}, (_unused, id) => id)
  const coordinates = ids.flatMap(id => {
    const across = radius * Math.sin(id)
    const depth = radius * Math.cos(id)
    return [across, root, depth, across, tip, depth]
  })
  return globalThis.Buffer.concat([
    words(count, points, color),
    ascii('SHF1'),
    words(...ids),
    new Uint8Array(new Float32Array(coordinates).buffer)
  ])
}

// Answers the panel's provider requests, so nothing leaves the test.
/** @type {(route: Request, name: string) => Promise<void>} */
const provide = async (route, name) => {
  if (name === 'status') {
    await route.fulfill({json: {concept: true, meshy: true, safeHair: true, shape: true}})
    return
  }
  sent.push(name)
  if (name === 'safe-poll') {
    await route.fulfill({
      body: strands(),
      contentType: 'application/octet-stream',
      headers: {'X-Hair-Edge': '-12'}
    })
    return
  }
  await route.fulfill({body: mesh(), contentType: 'model/gltf-binary'})
}

/** @type {() => Promise<string>} */
const bundle = async () => {
  const result = await build({
    bundle: true,
    entryPoints: ['tests/hair-studio/saved-job.page.ts'],
    external: ['*/storage.js', '*/mannequin.js', 'virtual:*'],
    format: 'esm',
    loader: {'.css': 'empty'},
    outdir: 'out',
    write: false
  })
  const [script] = result.outputFiles
  assert.ok(script)
  return script.text
}

/** @type {(route: Request, script: string) => Promise<void>} */
const serve = async (route, script) => {
  const files = new Map(Object.entries(stubs)).set('/page.js', script)
  const {pathname} = new globalThis.URL(route.request().url())
  if (pathname.startsWith('/api/forma-hair/')) {
    await provide(route, pathname.slice('/api/forma-hair/'.length))
    return
  }
  const body = files.get(pathname)
  if (typeof body === 'string') {
    await route.fulfill({body, contentType: 'text/javascript'})
    return
  }
  await route.fulfill({body: '<script type="module" src="/page.js"></script>', contentType: 'text/html'})
}

// Every case loads a fresh page with one saved job and resumes it.
/** @type {(page: Screen, job: Job, outcome: string) => Promise<void>} */
const resume = async (page, {job, label}, outcome) => {
  sent.length = none
  await page.goto(`https://editor.test/?job=${job}&outcome=${outcome}`)
  await page.getByRole('button', {exact: true, name: label}).click()
}
/** @type {(page: Screen, name: string) => Promise<void>} */
const signal = async (page, name) => {
  await page.evaluate(type => globalThis.dispatchEvent(new globalThis.Event(type)), name)
}
/** @type {(page: Screen, job: Job) => Promise<void>} */
const kept = async (page, {job}) => {
  const value = await page.evaluate(key => globalThis.localStorage.getItem(key), `${jobKey}${job}`)
  assert.equal(value, 'saved-task')
}
/** @type {(page: Screen, job: Job) => Promise<void>} */
const offered = async (page, {label}) => {
  await page.locator('button:enabled', {hasText: label}).waitFor()
}
// Starts an unrelated draft from the panel which is on screen.
/** @type {(page: Screen) => Promise<void>} */
const practice = async page => {
  await page.getByText('Legacy mesh tools').click()
  await page.getByRole('button', {name: 'Try a practice wig'}).click()
  await page.getByRole('heading', {name: 'Fit the wig'}).waitFor()
}

// Holds the job's draft while it is being saved, lets the case act, then lets the save finish.
/** @type {(page: Screen, job: Job, meanwhile: () => Promise<void>) => Promise<void>} */
const held = async (page, job, meanwhile) => {
  await resume(page, job, 'hold')
  await page.locator('body[data-holding]').waitFor()
  await meanwhile()
  await signal(page, 'release')
  await kept(page, job)
}
/** @type {(page: Screen, job: Job) => Promise<void>} */
const closed = async (page, job) => {
  await held(page, job, async () => {
    await signal(page, 'reopen')
  })
  await offered(page, job)
  assert.deepEqual(sent, [job.route])
}
// Another draft mounts first, in a new panel or in the same one.
/** @type {(page: Screen, job: Job) => Promise<void>} */
const replaced = async (page, job) => {
  await held(page, job, async () => {
    await signal(page, 'reopen')
    await practice(page)
  })
}
/** @type {(page: Screen, job: Job) => Promise<void>} */
const overtaken = async (page, job) => {
  await held(page, job, async () => {
    await practice(page)
  })
}

/** @type {(page: Screen, job: Job) => Promise<void>} */
const shown = async (page, job) => {
  await resume(page, job, 'shown')
  await page.getByRole('heading', {name: /^(?:Fit the wig|Review hairstyle)$/u}).waitFor()
  await page.waitForFunction(key => !Object.hasOwn(globalThis.localStorage, key), `${jobKey}${job.job}`)
  // Only the finished SAFE-Hair draft goes to Recent. The meshes still need fitting.
  assert.equal(await page.locator('body[data-recent="1"]').count(), job.recent)
}

/** @type {(page: Screen, job: Job) => Promise<void>} */
const unmounted = async (page, job) => {
  await resume(page, job, 'unmounted')
  await page.getByText('Draft could not be mounted').waitFor()
  await kept(page, job)
  assert.equal(await page.locator('body[data-recent]').count(), none)
}

// Like cancelling the Remove mannequin dialog: the panel stays, with no job status left behind.
/** @type {(page: Screen, job: Job) => Promise<void>} */
const declined = async (page, job) => {
  await resume(page, job, 'declined')
  await offered(page, job)
  const statuses = await page.getByRole('status', {includeHidden: true}).allTextContents()
  assert.deepEqual(statuses.filter(Boolean), ['SAFE-Hair runs on this computer.'])
  assert.equal(await page.locator('body').getAttribute('data-passed'), job.passed)
  await kept(page, job)
}

/** @type {(browser: Readonly<Pick<Browser, 'newPage'>>, script: string) => Promise<Opened>} */
const openPage = async (browser, script) => {
  const page = await browser.newPage()
  /** @type {string[]} */
  const errors = []
  /** @type {(error: Readonly<Error>) => void} */
  const record = error => {
    errors.push(error.message)
  }
  /** @type {(route: Request) => Promise<void>} */
  const answer = async route => {
    await serve(route, script)
  }
  page.setDefaultTimeout(timeout)
  page.on('pageerror', record)
  await page.route('**/*', answer)
  return {errors, page}
}

/** @type {(context: Readonly<Context>) => Promise<void>} */
const run = async context => {
  const browser = await chromium.launch({channel: 'chrome', headless: true})
  context.after(async () => {
    await browser.close()
  })
  const {errors, page} = await openPage(browser, await bundle())
  // The cases share one page. Node runs subtests of one test in turn.
  await Promise.all(
    jobs.flatMap(job =>
      [closed, replaced, overtaken, shown, unmounted, declined].map(async check => {
        await context.test(`${job.label}: ${check.name}`, async () => {
          await check(page, job)
        })
      })
    )
  )
  assert.deepEqual(errors, [])
}

if (globalThis.process.env.HAIR_BROWSER === '1') {
  await test('saved hair jobs', run)
}
