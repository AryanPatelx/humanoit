// Compare one component of two GLBs. Reads only stdin: the candidate file, then the approved reference.
import {compareParts, measurePart} from '../src/conform/quality-profile.js'
import {inspectGLB} from './inspect-glb.mjs'
import {z} from 'zod'

/** @typedef {Readonly<ArrayLike<number> & {byteLength: number}>} Bytes */
let size = 0
const FILES = 2,
  // A GLB header is 12 bytes. Its last four hold the byte length of the whole file.
  HEADER = 12,
  LENGTH_AT = 8,
  // The inspector's own limit for one file.
  LIMIT = 134_217_728,
  OVERSIZED = 'Each GLB can be up to 128 MiB.',
  QUERY_AT = 2,
  START = 0,
  binary = z.instanceof(Uint8Array),
  chunks = z.array(binary).parse([]),
  component = z.string().regex(/^node:\d{1,9}\/primitive:\d{1,9}$/u),
  // Messages are fixed, so nothing from the files or the query is printed.
  /** @type {(message: string) => void} */
  fail = message => {
    globalThis.process.exitCode = 1
    globalThis.console.error(message)
    globalThis.process.stdin.destroy()
  },
  // An empty list from here on means that the failure is already reported.
  /** @type {(side: string, id: string, bytes: Bytes) => ReturnType<typeof measurePart>[]} */
  measure = (side, id, bytes) => {
    try {
      return [measurePart({bytes, id, inspect: inspectGLB})]
    } catch {
      fail(`The ${side} is invalid or unsupported. Use a GLB with embedded binary data.`)
      return []
    }
  },
  query = z.strictObject({candidate: component, reference: component}),
  /** @type {(chunk: unknown) => void} */
  receive = chunk => {
    const bytes = binary.parse(chunk)
    chunks.push(bytes)
    size += bytes.length
    if (size > FILES * LIMIT) {
      fail(OVERSIZED)
    }
  },
  /** @type {() => Bytes[]} */
  split = () => {
    const data = globalThis.Buffer.concat(chunks),
      /** @type {(from: number) => number} */
      declared = from => {
        if (from + HEADER <= data.length) {
          return data.readUInt32LE(from + LENGTH_AT)
        }
        return Number.NaN
      },
      first = declared(START),
      second = declared(first)
    if (first > LIMIT || second > LIMIT) {
      fail(OVERSIZED)
      return []
    }
    // A missing header gives NaN, which equals no length.
    if (first + second !== data.length) {
      fail('Send exactly two complete GLB files: the candidate, then the reference.')
      return []
    }
    return [data.subarray(START, first), data.subarray(first)]
  }

try {
  const ids = query.parse(JSON.parse(globalThis.process.argv[QUERY_AT] ?? '')),
    {stdin} = globalThis.process
  stdin.on('data', receive)
  stdin.on('error', () => {
    fail('Standard input could not be read.')
  })
  stdin.on('end', () => {
    const [changed, approved] = split()
    if (changed && approved) {
      // The reference is measured only for a supported candidate, so one failure prints once.
      for (const candidate of measure('candidate', ids.candidate, changed)) {
        for (const reference of measure('reference', ids.reference, approved)) {
          globalThis.console.log(JSON.stringify(compareParts(reference, candidate)))
        }
      }
    }
  })
} catch {
  fail('Choose both components: {"candidate":"node:0/primitive:0","reference":"node:0/primitive:0"}.')
}
