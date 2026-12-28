/*
 * Small pure parts of the Unreal Engine 5.9 import.
 */

/*
 * The two layers an Unreal Engine 5.9 body adds to DNA 2.8 (#406). Identical in
 * every body checked. Their meaning is unknown, so any other content is refused
 * rather than dropped unread. Kept free of imports: the DNA reader and the app shell use it.
 */
const EXTRA = new Map([
  ['mlbe', new Uint8Array(20)],
  ['dsce', Uint8Array.of(0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0)]
])

const payloadOf = (layers: unknown, key: string): unknown => {
  if (!(layers instanceof Map)) {
    return null
  }
  const layer: unknown = layers.get(key)
  if (typeof layer === 'object' && layer !== null && 'payload' in layer) {
    return layer.payload
  }
  return null
}

/** Whether the layers carry exactly the 2.8 additions of a 5.9 body. */
const isBodyLayout = (layers: unknown): boolean => {
  for (const key of EXTRA.keys()) {
    const found = payloadOf(layers, key)
    const expected = EXTRA.get(key)
    if (!(found instanceof Uint8Array) || found.join(',') !== expected?.join(',')) {
      return false
    }
  }
  return true
}

const bytesOf = (value: unknown): Uint8Array => {
  if (!(value instanceof Uint8Array)) {
    throw new TypeError('Face DNA · Invalid layer data.')
  }
  return value
}

const floatsOf = (value: unknown): Float32Array => {
  if (!(value instanceof Float32Array)) {
    throw new TypeError('Face DNA · Invalid vertex data.')
  }
  return value
}

/**
 * A head mesh's vertex layout without its skin weights, which 5.9 changed and
 * the importer never uses. `topology` is the mesh record after its normals:
 * three vertex tables, the faces, the weights and the blend shapes.
 */
const surfaceLayout = (value: unknown): Uint8Array => {
  const topology = bytesOf(value)
  const view = new DataView(topology.buffer, topology.byteOffset, topology.byteLength)
  let at = 0
  // A damaged count moves past the end, where DataView throws.
  const count = (): number => {
    const value = view.getUint32(at)
    at += 4
    return value
  }
  for (let table = 0; table < 3; table += 1) {
    const size = count()
    at += size * 4
  }
  for (let faces = count(); faces > 0; faces -= 1) {
    const corners = count()
    at += corners * 4
  }
  const skinStart = at
  at += 2
  for (let vertices = count(); vertices > 0; vertices -= 1) {
    const weights = count()
    at += weights * 4
    const joints = count()
    at += joints * 2
  }
  const head = topology.subarray(0, skinStart)
  const tail = topology.subarray(at)
  const joined = new Uint8Array(head.length + tail.length)
  joined.set(head)
  joined.set(tail, head.length)
  return joined
}

/*
 * A 5.9 head sits at the height of its own body, while the editor places heads
 * from its template's height. Without this the neck stretches to close the gap.
 */
const heightAbove = (value: unknown, base: unknown): number => {
  const head = floatsOf(value)
  const template = floatsOf(base)
  let sum = 0
  for (let at = 1; at < head.length; at += 3) {
    sum += (head[at] ?? 0) - (template[at] ?? 0)
  }
  return (sum * 3) / head.length
}

/** Move flat XYZ positions down, in place, in DNA units. */
const lower = (value: unknown, height: number): void => {
  const positions = floatsOf(value)
  positions.set(positions.map((value, at) => (at % 3 === 1 ? value - height : value)))
}

/** What the editor applies after loading a 5.9 head, or null for any other result. */
const loadedFace = (state: unknown, result: unknown): object | null => {
  if (typeof result !== 'object' || result === null || !('info' in result) || !('name' in result)) {
    return null
  }
  const {info, name} = result
  if (typeof info !== 'object' || info === null || !('unreal59' in info) || info.unreal59 !== true) {
    return null
  }
  return {state, tab: 'Face', message: `Face loaded · ${String(name)} · expressions use Humanoit’s rig`}
}

export {bytesOf, heightAbove, isBodyLayout, loadedFace, lower, surfaceLayout}
