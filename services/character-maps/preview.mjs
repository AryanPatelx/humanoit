import {TextEncoder, promisify} from 'node:util'
import {createHash, randomUUID} from 'node:crypto'
import {lstat, mkdir, open, realpath, rename, unlink} from 'node:fs/promises'
import {platform, userInfo} from 'node:os'
import {constants} from 'node:fs'
import {env} from 'node:process'
import {execFile} from 'node:child_process'
import files from '../pack-files.json' with {type: 'json'}
import path from 'node:path'
import recipe from './recipe.json' with {type: 'json'}

/** @typedef {{readonly base: Readonly<Float32Array>, readonly quads: Readonly<Uint32Array>, readonly diagonal: Readonly<Uint8Array>, readonly baseIndex: Readonly<Uint32Array>}} Surface */

const ao = 'Runtime/studio/epic.ao'
const checkout = path.resolve(import.meta.dirname, '../..')
const noAccess = 0
const otherAccess = 0o077
const permissionTimeout = 3000
const privateFolder = 0o700
const privateMode = 0o600
const singleLink = 1
const skin = 'Runtime/studio/epic.skin'

/** @param {string} root - Canonical private directory in the OS account.
 * @param {boolean} setup - Create only during setup.
 * @returns {Promise<void>} Reject unverified storage without writing to existing ACLs. */
// Pass paths as data only. Refuse broad existing ACLs without rewriting them.
const checkWindows = async (root, setup) => {
  const command = path.join(import.meta.dirname, 'preview-access.ps1')
  const executable = path.join(
    env.SystemRoot ?? '',
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe'
  )
  if (!path.isAbsolute(executable)) {
    throw new Error('Unknown system directory')
  }
  const result = await promisify(execFile)(
    executable,
    ['-NoLogo', '-NoProfile', '-NonInteractive', '-File', command],
    {
      env: {
        CREATE_PROOF: String(Number(setup)),
        PROOF_FILE: path.join(root, 'preview-maps-v1'),
        PROOF_ROOT: root,
        SystemRoot: env.SystemRoot
      },
      timeout: permissionTimeout,
      windowsHide: true
    }
  )
  if (result.stdout.trim() !== 'private') {
    throw new Error('Unverified account storage')
  }
}

/** @param {string} parent - Canonical root.
 * @param {string} child - Candidate directory.
 * @returns {boolean} True only for a distinct path outside the root. */
const outside = (parent, child) => {
  const relative = path.relative(parent, child)
  return relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)
}

/** @param {string} root - Account directory.
 * @param {boolean} setup - Create only during setup.
 * @returns {Promise<void>} Verify Windows permissions or create the POSIX directory. */
const ensureDirectory = async (root, setup) => {
  if (platform() === 'win32') {
    await checkWindows(root, setup)
  } else if (setup) {
    await mkdir(root, {mode: privateFolder, recursive: true})
  }
}

/** @param {string} home - Selected package root.
 * @param {boolean} setup - Only setup may create local state.
 * @returns {Promise<string>} Validated user-specific proof location. */
const proofPath = async (home, setup) => {
  const account = userInfo()
  const root = path.join(account.homedir, '.humanoit-preview')
  if (
    !outside(home, root) ||
    !outside(await realpath(checkout), root) ||
    !outside(root, home) ||
    (await realpath(home)) !== home ||
    (await realpath(account.homedir)) !== account.homedir
  ) {
    throw new Error('Expected independent local storage')
  }
  await ensureDirectory(root, setup)
  const directory = await lstat(root)
  if (
    !directory.isDirectory() ||
    (await realpath(root)) !== root ||
    (platform() !== 'win32' && (directory.uid !== account.uid || (directory.mode & otherAccess) !== noAccess))
  ) {
    throw new Error('Expected private storage')
  }
  return path.join(root, 'preview-maps-v1')
}

/** @param {string} target - Validated proof location.
 * @param {string} value - Expected proof.
 * @param {{readonly ino:number, readonly dev:number}} state - Expected file identity.
 * @returns {Promise<boolean>} Whether the same regular file matches. */
const readProof = async (target, value, state) => {
  const handle = await open(target, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const file = await handle.stat()
    if (
      file.ino !== state.ino ||
      file.dev !== state.dev ||
      file.nlink !== singleLink ||
      (platform() !== 'win32' && (file.uid !== userInfo().uid || (file.mode & otherAccess) !== noAccess))
    ) {
      throw new Error('Invalid proof owner or link')
    }
    return file.size === value.length && (await handle.readFile('utf8')) === value
  } finally {
    await handle.close()
  }
}

/** @param {string} target - Private proof path.
 * @param {string} value - Expected proof of a successful bake.
 * @returns {Promise<boolean>} False for missing or stale evidence. */
const matchesProof = async (target, value) => {
  try {
    const state = await lstat(target)
    if (!state.isFile() || state.nlink !== singleLink) {
      throw new Error('Unexpected setup proof')
    }
    return await readProof(target, value, state)
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return false
    }
    throw error
  }
}

/** @param {object} value - Geometry added dynamically by the legacy model decoder.
 * @returns {value is Surface} Whether the map inputs have the expected storage types. */
const isSurface = value =>
  'base' in value &&
  value.base instanceof Float32Array &&
  'quads' in value &&
  value.quads instanceof Uint32Array &&
  'diagonal' in value &&
  value.diagonal instanceof Uint8Array &&
  'baseIndex' in value &&
  value.baseIndex instanceof Uint32Array

/** @param {object} surface - Geometry supplied by the decoder.
 * @param {string} [home] - Canonical package directory.
 * @returns {string} Recipe and geometry fingerprint to compare after a verified bake. */
const mapSignature = (surface, home = '') => {
  if (!isSurface(surface)) {
    throw new TypeError('Invalid surface')
  }
  const hash = createHash('sha256')
    .update('preview-maps-v1')
    .update(JSON.stringify([home, recipe]))
  hash.update(files[ao].sha256).update(files[skin].sha256)
  for (const view of [surface.base, surface.quads, surface.diagonal, surface.baseIndex]) {
    hash.update(`${view.constructor.name}:${view.byteLength}:`).update(view)
  }
  return hash.update(`${files[ao].bytes}:${files[skin].bytes}`).digest('hex')
}

/** @param {unknown} occlusion - Verified ambient map.
 * @param {unknown} thickness - Verified skin map.
 * @returns {Map<string, Uint8Array>} Complete pair. */
const pair = (occlusion, thickness) => {
  if (!(occlusion instanceof Uint8Array) || !(thickness instanceof Uint8Array)) {
    throw new TypeError('Invalid preview map pair')
  }
  return new Map([
    [ao, occlusion],
    [skin, thickness]
  ])
}

/** @param {string} home - Private root selected by the launcher.
 * @returns {Promise<Map<string, Uint8Array> | false>} Missing or invalid pairs require a fresh bake. */
const installed = async home => {
  try {
    const {readVerified} = await import('../package-store.mjs')
    return pair(
      await readVerified(home, 'PrivateAssets/PreviewMaps/epic.ao', files[ao]),
      await readVerified(home, 'PrivateAssets/PreviewMaps/epic.skin', files[skin])
    )
  } catch {
    return false
  }
}

/** @param {object} surface - Reconstructed preview geometry.
 * @returns {Promise<Map<string, Uint8Array>>} The complete catalog-verified pair. */
const bake = async surface => {
  const {bakeProfileMaps} = await import('./index.mjs')
  const baked = await bakeProfileMaps(surface)
  return pair(baked.get(ao), baked.get(skin))
}

/** @param {unknown} home - Private preview home selected by the launcher.
 * @returns {(surface: object) => Promise<Map<string, Uint8Array>>} Read-only preview loader. */
const previewBaker = home => async surface => {
  if (typeof home === 'string') {
    try {
      const target = await proofPath(home, false)
      if (await matchesProof(target, mapSignature(surface, home))) {
        const maps = await installed(home)
        if (maps !== false) {
          return maps
        }
      }
    } catch {
      return bake(surface)
    }
  }
  return bake(surface)
}

/** @param {string} target - Setup-owned map under the verified private directory.
 * @param {Readonly<Uint8Array<Readonly<ArrayBufferLike>>>} bytes - Verified output of the full bake.
 * @returns {Promise<void>} Publish a whole file or remove our temporary output. */
const publish = async (target, bytes) => {
  const temp = `${target}.${randomUUID()}.part`
  const file = await open(temp, 'wx', privateMode)
  try {
    try {
      await file.writeFile(bytes)
    } finally {
      await file.close()
    }
    await rename(temp, target)
  } catch (error) {
    await unlink(temp)
    throw error
  }
}

/** @param {string} home - Selected preview directory.
 * @param {object} surface - Geometry already matched to this recipe.
 * @returns {Promise<void>} Finish both independent writes before setup exits. */
const storePair = async (home, surface) => {
  const {privateDirectory} = await import('../character-download.mjs')
  const assets = await privateDirectory(home, 'PrivateAssets')
  const folder = await privateDirectory(assets, 'PreviewMaps')
  const writes = []
  for (const [key, bytes] of await bake(surface)) {
    const target = path.join(folder, path.basename(key))
    writes.push(publish(target, bytes))
  }
  /** @type {ReadonlyArray<{readonly status: 'fulfilled' | 'rejected'}>} */
  const settled = await Promise.allSettled(writes)
  if (settled.some(result => result.status === 'rejected') || (await installed(home)) === false) {
    throw new Error('Incomplete preview maps')
  }
}

/** @param {string} home - Existing private directory selected during local setup.
 * @param {object} body - Decoded by local setup.
 * @returns {Promise<boolean>} Bake only during setup. A partial pair is never used. */
const prepare = async (home, body) => {
  if ('surfaceFit' in body || !isSurface(body)) {
    return true
  }
  const target = await proofPath(home, true)
  const signature = mapSignature(body, home)
  if (!(await matchesProof(target, signature)) || (await installed(home)) === false) {
    await storePair(home, body)
    await publish(target, new TextEncoder().encode(signature))
  }
  return true
}

/** @param {string} home - Selected private package.
 * @param {() => Promise<object>} loadBody - Load only for optional setup.
 * @returns {Promise<boolean>} Cache failure leaves normal baking available. */
const prepareMaps = async (home, loadBody) => {
  try {
    return await prepare(home, await loadBody())
  } catch {
    return false
  }
}

export {mapSignature, prepareMaps, previewBaker}
