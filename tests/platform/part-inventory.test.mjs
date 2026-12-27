import {answer, review} from '../../scripts/fit/part-review.config.ts'
import {inspectGLB} from '../../scripts/inspect-glb.mjs'
import {writeGlb} from '../../src/rig/sparse.js'
import {z} from 'zod'

/** @type {(label: string, passed: boolean) => void} */
const verify = (label, passed) => {
  if (!passed) {
    throw new Error(label)
  }
}
const row = z.object({id: z.string(), partId: z.string().nullish()})
const reply = z.object({
  error: z.string().optional(),
  rest: z.number().optional(),
  rows: z.array(row).default([]),
  selected: z.number().optional()
})
// Nine instances of one triangle, so the inventory needs a second inspector page.
const positions = new Uint8Array(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]).buffer)
const glb = writeGlb(
  {
    accessors: [{bufferView: 0, componentType: 5126, count: 3, type: 'VEC3'}],
    asset: {version: '2.0'},
    bufferViews: [{buffer: 0, byteLength: positions.length}],
    buffers: [{byteLength: positions.length}],
    meshes: [{primitives: [{attributes: {POSITION: 0}}]}],
    nodes: Array.from({length: 9}, () => ({mesh: 0})),
    scene: 0,
    scenes: [{nodes: [0, 1, 2, 3, 4, 5, 6, 7, 8]}]
  },
  positions
)

/**
 * @param {Readonly<Pick<Blob, 'arrayBuffer'>>} bytes - Request body.
 * @param {string} type - Content type header.
 * @param {number} [repeat] - How often the body chunk is sent.
 * @param {typeof review} [read] - Route, the inventory unless given.
 */
const post = async (bytes, type, repeat = 1, read) => {
  const sent = {chunks: 0, status: 0, text: ''}
  await answer(
    {
      headers: {'content-type': type},
      async *[Symbol.asyncIterator]() {
        const chunk = new Uint8Array(await bytes.arrayBuffer())
        while (sent.chunks < repeat) {
          sent.chunks += 1
          yield chunk
        }
      }
    },
    {
      /** @param {string} text - Response body. */
      end: text => {
        sent.text = text
      },
      /** @param {number} status - Response status. */
      writeHead: status => {
        sent.status = status
      }
    },
    read
  )
  return {...reply.parse(JSON.parse(sent.text)), chunks: sent.chunks, status: sent.status}
}

// Two triangles sharing an edge in one part, so a mask can leave a face on each side.
const quad = new Uint8Array(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1, 1, 0]).buffer)
/** @param {string} name - Node name, which changes the source bytes and so the part ID. */
const pair = name =>
  writeGlb(
    {
      accessors: [{bufferView: 0, componentType: 5126, count: 6, type: 'VEC3'}],
      asset: {version: '2.0'},
      bufferViews: [{buffer: 0, byteLength: quad.length}],
      buffers: [{byteLength: quad.length}],
      meshes: [{primitives: [{attributes: {POSITION: 0}}]}],
      nodes: [{mesh: 0, name}],
      scene: 0,
      scenes: [{nodes: [0]}]
    },
    quad
  )

const checkMasks = async () => {
  const id = 'node:0/primitive:0'
  const [listed] = reply.parse(inspectGLB(pair('first'), {id})).rows
  /** @type {(faces: readonly unknown[], name?: string) => ReturnType<typeof post>} */
  const check = async (faces, name = 'first') => {
    const mask = JSON.stringify({faces, id: listed?.partId})
    const body = new globalThis.Blob([pair(name), JSON.stringify({id, mask})])
    const sent = await post(body, 'model/gltf-binary', 1, review)
    return sent
  }
  const good = await check([1])
  verify('a valid mask reports both sides', good.status === 200 && good.selected === 1 && good.rest === 1)
  const refused = await Promise.all([
    check([]),
    check([0, 1]),
    check([0, 0]),
    check([2]),
    check([null]),
    check([1], 'changed'),
    post(new globalThis.Blob([pair('first'), '{}']), 'model/gltf-binary', 1, review)
  ])
  const reasons = [
    /each side/u,
    /each side/u,
    /repeated/u,
    /out of range/u,
    /whole number/u,
    /stale/iu,
    /^Select a part/u
  ]
  for (const [slot, {error = '', status}] of refused.entries()) {
    verify(`refusal ${String(slot)}: ${error}`, status === 400 && reasons[slot]?.test(error) === true)
  }
}

const run = async () => {
  const good = await post(new globalThis.Blob([glb]), 'model/gltf-binary')
  // Nine node rows and nine part rows, eight to a page.
  const expected = [0, 8, 16].flatMap(offset => reply.parse(inspectGLB(glb, {offset})).rows)
  verify('IDs of every page match the inspector', JSON.stringify(good.rows) === JSON.stringify(expected))
  const malformed = await post(new globalThis.Blob(['no']), 'model/gltf-binary')
  verify('malformed bytes are refused', malformed.status === 400 && typeof malformed.error === 'string')
  const wrongType = await post(new globalThis.Blob([glb]), 'text/plain')
  verify('another content type is refused', wrongType.status === 400)
  // 1 MiB chunks: reading must stop at the first one past 128 MiB.
  const huge = await post(new globalThis.Blob([new Uint8Array(1_048_576)]), 'model/gltf-binary', 200)
  verify('an oversized upload is not read to the end', huge.status === 400 && huge.chunks === 129)
  await checkMasks()
}
run().catch((/** @type {unknown} */ error) => {
  globalThis.console.error(error)
  globalThis.process.exitCode = 1
})
