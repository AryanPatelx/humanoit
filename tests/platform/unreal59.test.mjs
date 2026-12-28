// Synthetic bytes only. No Epic file or value is used here.
import {directory} from '../../src/dna/format.js'
import {heightAbove, isBodyLayout, loadedFace, lower, surfaceLayout} from '../../src/dna/unreal59-layout.ts'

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

// Two layout entries, one triangle, then per-vertex weights and an empty tail.
/** @type {(weights: readonly (readonly number[])[]) => Uint8Array} */
const topology = weights => {
  const skin = weights.map(list =>
    join([words([list.length, ...list]), words([list.length]), new Uint8Array(list.length * 2)])
  )
  const tables = [words([2, 0, 1]), words([2, 0, 1]), words([2, 0, 1]), words([1, 3, 0, 1, 0])]
  return join([...tables, Uint8Array.of(0, 8), words([weights.length]), ...skin, words([0])])
}

// A vertex layout ignores skin weights and nothing else.
const one = topology([[1], [2]])
const layout = String(surfaceLayout(one))
check(layout === String(surfaceLayout(topology([[1, 2, 3], [4]]))), 'Weights must not change a layout.')
const changed = one.slice()
changed[changed.indexOf(3)] = 4
check(layout !== String(surfaceLayout(changed)), 'A changed face must change the layout.')
check(
  refuses(() => surfaceLayout(one.subarray(0, 40)), 'RangeError'),
  'A truncated record must be refused.'
)

// A head is lowered by its mean height over the template.
const head = Float32Array.of(0, 22, 0, 1, 34, 1)
const height = heightAbove(head, Float32Array.of(0, 10, 0, 1, 20, 1))
lower(head, height)
check(height === 13 && String(head) === '0,9,0,1,21,1', 'A head must come down to the template.')

check(loadedFace({}, {info: {}, name: 'A'}) === null, 'A 2.5 face keeps the usual message.')
check(loadedFace({}, {info: {unreal59: true}, name: 'A'}) !== null, 'A 5.9 face says whose rig it uses.')
