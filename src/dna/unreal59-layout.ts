/*
 * Small pure parts of the Unreal Engine 5.9 body import.
 */

/*
 * The two layers an Unreal Engine 5.9 body adds to DNA 2.8 (#406). Identical in
 * every body checked. Their meaning is unknown, so any other content is refused
 * rather than dropped unread. Kept free of imports: the DNA reader uses it.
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
    throw new TypeError('Body DNA · Invalid layer data.')
  }
  return value
}

export {bytesOf, isBodyLayout}
