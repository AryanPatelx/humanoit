import {addedEngines} from '../../src/app/added-engines.ts'
import {inheritTables} from '../../src/epic/worker-tables.js'
import {z} from 'zod'

/** @type {(label: string, passed: boolean) => void} */
const verify = (label, passed) => {
  if (!passed) {
    throw new Error(label)
  }
}
const refusal = 'This file needs the “synthetic” engine. Open it in a version of Humanoit that supports it.'
/** @type {(read: (doc: Readonly<{engine: string}>) => unknown) => boolean} */
const refuses = read => {
  try {
    read({engine: 'synthetic'})
  } catch (error) {
    return error instanceof Error && error.message === refusal
  }
  return false
}
// The character tables are private files. Hand the app empty ones, the way a worker inherits them.
// Momentum resolves its file against the page address before fetching it.
Object.assign(globalThis, {DedicatedWorkerGlobalScope: Object, document: {baseURI: 'http://localhost/'}})
inheritTables({
  'posing/solver-data.js': {count: 0, drivers: [], packed: 'H4sIAAAAAAAAAwMAAAAAAAAAAAA=', twists: {}}
})
// Momentum can only load by fetching its body files.
let fetches = 0
globalThis.fetch = async () => {
  fetches += 1
  const reply = await Promise.reject(new Error('Momentum must not load'))
  return reply
}

/** @type {(value: unknown) => value is (doc: Readonly<{engine: string}>) => unknown} */
const isReader = value => typeof value === 'function'
const opened = z.object({root: z.unknown()})
const body = {engine: 'synthetic'}
let loads = 0
const load = async (/** @type {((fraction: number) => void) | undefined} */ onProgress) => {
  loads += 1
  if (loads === 1) {
    throw new Error('first load fails')
  }
  onProgress?.(0.5)
  const reply = await Promise.resolve(body)
  return reply
}

const run = async () => {
  // The query gives a second copy of the module, built while the record is still empty.
  const copy = '../../src/app/studio-presets.js?empty'
  const empty = z.object({engines: z.unknown(), savedEngine: z.unknown()}).parse(await import(copy))
  verify('the record starts empty', Object.keys(addedEngines).length === 0)
  verify(
    'built-in engines only',
    JSON.stringify(empty.engines) === '{"epic":"MetaHuman","momentum":"Momentum"}'
  )
  verify('an unregistered ID is refused', isReader(empty.savedEngine) && refuses(empty.savedEngine))

  Object.assign(addedEngines, {
    epic: {load, name: 'Imposter'},
    momentum: {load, name: 'Imposter'},
    synthetic: {load, name: 'Synthetic'}
  })
  const {engines, savedEngine} = await import('../../src/app/studio-presets.js')
  const listed = '[["epic","MetaHuman"],["momentum","Momentum"],["synthetic","Synthetic"]]'
  verify(
    'added after the built-in two, which win a clash',
    JSON.stringify(Object.entries(engines)) === listed
  )
  verify('listing loads nothing', loads === 0)
  verify('a registered ID is accepted', savedEngine({engine: 'synthetic'}) === 'synthetic')

  const {engineFor} = await import('../../src/app/runtime.js')
  let failure = ''
  try {
    await engineFor('synthetic')
  } catch (error) {
    failure = error instanceof Error ? error.message : ''
  }
  verify('the first failure is reported', failure === 'first load fails')
  /** @type {number[]} */
  const seen = []
  const first = opened.parse(
    await engineFor('synthetic', (/** @type {number} */ fraction) => seen.push(fraction))
  )
  verify('progress reaches the caller', seen.join(',') === '0.5')
  const second = opened.parse(await engineFor('synthetic'))
  verify('a retry returns the added body', first.root === body && second.root === body)
  verify('one failed and one successful load', loads === 2)
  verify('Momentum never loads', fetches === 0)

  let refused = false
  try {
    await engineFor('momentum')
  } catch {
    refused = true
  }
  verify('an entry never replaces Momentum', refused && fetches > 0 && loads === 2)
}

run().catch((/** @type {unknown} */ error) => {
  throw error
})
