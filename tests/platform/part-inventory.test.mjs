import {answer} from '../../scripts/fit/part-review.config.ts'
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
const reply = z.object({error: z.string().optional(), rows: z.array(row).default([])})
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
 */
const post = async (bytes, type, repeat = 1) => {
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
    }
  )
  return {...reply.parse(JSON.parse(sent.text)), chunks: sent.chunks, status: sent.status}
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
}
run().catch((/** @type {unknown} */ error) => {
  globalThis.console.error(error)
  globalThis.process.exitCode = 1
})
