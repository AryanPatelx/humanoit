/*
 * Unreal Engine 5.9 MetaHuman body DNA (2.8), accepted only in the layout
 * checked in #406. This module holds hashes and layer framing only, never Epic
 * data. The upstream readers stay unchanged for other files: they ask here first.
 */
import {fingerprint} from '../state/source.js'
import {bytesOf, isBodyLayout} from './unreal59-layout.ts'

interface Layer {
  payload: Uint8Array
}
// SHA-256 pin, matched by six stock characters.
const BODY_SOLVERS = '3e2f72abc561eff96fcbf77480cedca532344a64a58dfcfb999686fbae918d80'

const isLayer = (value: unknown): value is Layer =>
  typeof value === 'object' && value !== null && 'payload' in value && value.payload instanceof Uint8Array

const layer = (layers: unknown, key: string): Layer | null => {
  if (!(layers instanceof Map)) {
    return null
  }
  const value: unknown = layers.get(key)
  if (isLayer(value)) {
    return value
  }
  return null
}

const payload = (layers: unknown, key: string): Uint8Array => {
  const found = layer(layers, key)
  if (found === null) {
    throw new Error(`Body DNA · Missing ${key} layer.`)
  }
  return found.payload
}

const span = async (value: unknown): Promise<[number, string]> => {
  const data = bytesOf(value)
  const print = await fingerprint(data)
  return [data.length, print]
}

const digest = async (value: unknown): Promise<string> => {
  const print = await fingerprint(new globalThis.TextEncoder().encode(JSON.stringify(value)))
  return print
}

/*
 * Body skin weights in the behaviour table differ per character, so they are
 * cleared before hashing. Everything else matched all six.
 */
const isBodySolvers = async (layers: unknown): Promise<boolean> => {
  if (!isBodyLayout(layers)) {
    return false
  }
  // Loaded on demand: it reads the local rig tables.
  const {visitGroups} = await import('./rig.js')
  const behaviour = Uint8Array.from(payload(layers, 'bhvr'))
  visitGroups(behaviour, (_row: number, _column: number, at: number) => {
    behaviour.fill(0, at, at + 4)
  })
  const rest = ['mlbh', 'rbfb', 'rbfe', 'twsw', 'jbmd'].map(key => payload(layers, key))
  const print = await digest(
    await Promise.all(
      [behaviour, ...rest].map(async (part: unknown) => {
        const item = await span(part)
        return item
      })
    )
  )
  return print === BODY_SOLVERS
}

/*
 * The upstream body import accepts only the template's pose data, which 5.9
 * changed by under 0.04 degrees. Use the template's, so that a later DNA export
 * holds nothing a 2.5 reader rejects.
 */
const useTemplatePose = async (layers: unknown, table: unknown): Promise<void> => {
  if (!(await isBodySolvers(layers))) {
    return
  }
  const pose = layer(layers, 'rbfb')
  if (pose !== null && typeof table === 'object' && table !== null && 'rbfb' in table) {
    pose.payload = bytesOf(table.rbfb)
  }
}

export {isBodySolvers, useTemplatePose}
