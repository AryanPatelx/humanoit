// Synthetic bytes only. No Epic file or value is used here.
import {directory} from '../../src/dna/format.js'
import {isBodyLayout} from '../../src/dna/unreal59-layout.ts'
import {isBodySolvers, useTemplatePose} from '../../src/dna/unreal59.ts'

/** @type {(ok: boolean, message: string) => void} */
const check = (ok, message) => {
  if (!ok) {
    throw new Error(message)
  }
}

/** @type {(run: () => unknown, expected: string) => boolean} */
const refuses = (run, expected) => {
  try {
    run()
  } catch (error) {
    return String(error).includes(expected)
  }
  return false
}

/** @type {(values: readonly number[]) => Uint8Array} */
const words = values => {
  const bytes = new Uint8Array(values.length * 4)
  const view = new DataView(bytes.buffer)
  for (const [at, value] of values.entries()) {
    view.setUint32(at * 4, value)
  }
  return bytes
}

/** @type {(parts: readonly unknown[]) => Uint8Array} */
const join = parts =>
  Uint8Array.from(parts.flatMap(part => (part instanceof Uint8Array ? Array.from(part) : [])))

/** @type {(value: string) => Uint8Array} */
const text = value => new globalThis.TextEncoder().encode(value)

const empty = new Uint8Array(20)
const flags = Uint8Array.of(0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0)

/** @type {(minor: number, extra: Readonly<Record<string, unknown>>) => Uint8Array} */
const container = (minor, extra) => {
  const sections = {bhvr: words([3]), defn: words([2]), desc: words([1]), geom: words([4]), ...extra}
  const count = Object.keys(sections).length
  const table = []
  let offset = 11 + 16 * count
  const payloads = []
  for (const key of Object.keys(sections)) {
    const bytes = join([Reflect.get(sections, key)])
    payloads.push(bytes)
    table.push(text(key), words([0x1_00_01, offset, bytes.length]))
    offset += bytes.length
  }
  const header = join([text('DNA'), Uint8Array.of(0, 2, 0, minor), words([count])])
  return join([header, ...table, ...payloads])
}

// Only the checked 2.8 layout is read.
check(directory(container(5, {})).version === '2.5', 'A 2.5 file must open.')
const body = directory(container(8, {dsce: flags, mlbe: empty}))
check(body.version === '2.8' && isBodyLayout(body.layers), 'The checked 2.8 layout must open.')
for (const extra of [{}, {mlbe: empty}, {dsce: flags, mlbe: empty.map(() => 1)}]) {
  check(
    refuses(() => directory(container(8, extra)), 'Unrecognised 2.8 layout'),
    'Another 2.8 layout must be refused.'
  )
}
check(
  refuses(() => directory(container(7, {dsce: flags, mlbe: empty})), 'Received 2.7'),
  'Another version must be refused.'
)

// Any other file never reaches the solver hash and keeps its own pose data.
const stranger = new Map([['rbfb', {payload: empty}]])
const checkStranger = async () => {
  const solvers = await isBodySolvers(stranger)
  check(!solvers, 'A file without the 5.9 layers is not a 5.9 body.')
  await useTemplatePose(stranger, {rbfb: flags})
  check(stranger.get('rbfb')?.payload === empty, 'A file that is not 5.9 keeps its own pose data.')
}
checkStranger().catch((/** @type {unknown} */ error) => {
  globalThis.console.error(error)
  globalThis.process.exitCode = 1
})
