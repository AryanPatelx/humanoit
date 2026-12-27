import {inspectGLB} from '../inspect-glb.mjs'
import {z} from 'zod'

interface PartAddress {
  readonly nodeIndex: number
  readonly primitiveIndex: number
}

const address = /^node:(?<node>\d+)\/primitive:(?<primitive>\d+)$/u,
  index = z.coerce.number().int().nonnegative(),
  indices = z.tuple([z.string(), index, index]),
  keyLength = 64,
  partKey = z.object({id: z.string().max(keyLength), partId: z.string().regex(/^p[\da-f]{16}-\d+$/u)}),
  partPage = z.object({rows: z.tuple([partKey])}),
  /**
   * The component address picks the instance. Its paired part ID also binds that address to these bytes.
   * @param {unknown} bytes - Operator-supplied binary GLB.
   * @param {unknown} input - Native inspection row containing both identifiers.
   * @returns {PartAddress} Zero-based node and primitive indices of the selected instance.
   */
  resolveStaticPart = (bytes: unknown, input: unknown): PartAddress => {
    const {id, partId} = partKey.parse(input),
      [, node, primitive] = indices.parse(address.exec(id)),
      {
        rows: [row]
      } = partPage.parse(inspectGLB(z.instanceof(Uint8Array).parse(bytes), {id}))
    if (row.id !== id || row.partId !== partId) {
      throw new Error('Unknown or stale selection. Inspect the original GLB again.')
    }
    return {nodeIndex: node, primitiveIndex: primitive}
  }

export {resolveStaticPart}
