import {createHash, randomUUID} from 'node:crypto'
import {mkdir, realpath, rename, rm, writeFile} from 'node:fs/promises'
import {bakeProfileMaps} from './index.mjs'
import files from '../pack-files.json' with {type: 'json'}
import path from 'node:path'
import {readVerified} from '../package-store.mjs'

/** @typedef {Readonly<Uint8Array<Readonly<ArrayBufferLike>>>} Bytes */
/** @typedef {(surface: object) => Promise<ReadonlyMap<string | undefined, unknown>>} Bake */
/** @typedef {Readonly<Record<string, Readonly<{bytes: number, sha256: string}>>>} Pins */

const ao = 'Runtime/studio/epic.ao'
const skin = 'Runtime/studio/epic.skin'

/**
 * Name the folder after the geometry, so a changed model bakes again.
 * @param {object} surface - Decoded preview body.
 * @returns {string} Folder, relative to home, for maps baked from exactly these arrays.
 */
const mapFolder = surface => {
  const hash = createHash('sha256')
  for (const name of ['base', 'quads', 'diagonal', 'baseIndex']) {
    /** @type {unknown} */
    const view = Reflect.get(surface, name)
    if (!ArrayBuffer.isView(view)) {
      throw new TypeError(`Expected the preview array ${name}`)
    }
    hash
      .update(`${name}:${String(view.byteLength)}:`)
      .update(new Uint8Array(view.buffer, view.byteOffset, view.byteLength))
  }
  return path.join('PrivateAssets', 'PreviewMaps', hash.digest('hex'))
}

/**
 * @param {unknown} data - A map read or baked.
 * @returns {Bytes} The same bytes.
 */
const bytesOf = data => {
  if (!(data instanceof Uint8Array)) {
    throw new TypeError('Expected map bytes')
  }
  return data
}

/**
 * Publish a whole file or nothing.
 * @param {string} target - Map path inside the geometry folder.
 * @param {Bytes} data - Map that already matched its catalog digest.
 * @returns {Promise<void>} Rejects if the map could not be saved.
 */
const save = async (target, data) => {
  const folder = path.dirname(target)
  await mkdir(folder, {mode: 0o700, recursive: true})
  if ((await realpath(folder)) !== folder) {
    throw new Error('Unexpected link in the preview map folder')
  }
  const temporary = `${target}.${randomUUID()}.part`
  try {
    await writeFile(temporary, data, {flag: 'wx', mode: 0o600})
    await rename(temporary, target)
  } finally {
    await rm(temporary, {force: true})
  }
}

/**
 * Keep baked maps for the next launch. Rejects only if home cannot be resolved.
 * @param {string} home - Private preview directory.
 * @param {string} folder - Geometry folder relative to home.
 * @param {ReadonlyArray<Readonly<[string, Bytes]>>} maps - Freshly baked maps.
 * @returns {Promise<void>} Settles once every write has been tried.
 */
const keep = async (home, folder, maps) => {
  const target = path.join(await realpath(home), folder)
  const writes = []
  for (const [key, data] of maps) {
    writes.push(save(path.join(target, key), data))
  }
  await Promise.allSettled(writes)
}

/**
 * Reuse the maps an earlier launch baked from the same geometry. Every read checks the
 * pinned digest and rejects any link below home, so a missing, damaged or redirected
 * map is baked again.
 * @param {string} home - Private preview directory.
 * @param {Readonly<{bake?: Bake, pins?: Pins}>} [standIns] - Only tests replace the baker or the catalog pins.
 * @returns {(surface: object) => Promise<ReadonlyMap<string, Bytes>>} Loader for both verified maps.
 */
const previewBaker =
  (home, {bake = bakeProfileMaps, pins = files} = {}) =>
  async surface => {
    const folder = mapFolder(surface)
    /** @type {(key: string) => Promise<Bytes>} */
    const read = async key => bytesOf(await readVerified(home, path.join(folder, key), pins[key]))
    try {
      return new Map([
        [ao, await read(ao)],
        [skin, await read(skin)]
      ])
    } catch {
      const result = await bake(surface)
      const maps = new Map([
        [ao, bytesOf(result.get(ao))],
        [skin, bytesOf(result.get(skin))]
      ])
      // A missing home or a read-only or full disk only costs the next launch another bake.
      await Promise.allSettled([keep(home, folder, [...maps])])
      return maps
    }
  }

export {previewBaker}
