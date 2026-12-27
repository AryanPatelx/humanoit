import {mkdir, mkdtemp, readdir, rm, symlink, writeFile} from 'node:fs/promises'
import assert from 'node:assert/strict'
import {previewBaker} from '../../services/character-maps/preview.mjs'
import test from 'node:test'
import {tmpdir} from 'node:os'

// Stand-in maps are zeros as long as their key, pinned by the SHA-256 of those bytes.
const pins = {
  'Runtime/studio/epic.ao': {
    bytes: 'Runtime/studio/epic.ao'.length,
    sha256: '6a4875ddaceaa91fb3369f0f6d962f77442daf1b1d97733457d12bcabdf79441'
  },
  'Runtime/studio/epic.skin': {
    bytes: 'Runtime/studio/epic.skin'.length,
    sha256: '9d908ecfb6b256def8b49a7c504e6c889c4b0e41fe6ce3e01863dd7b61a20aa0'
  }
}
const skinName = 'Runtime/studio/epic.skin'
const keys = ['Runtime/studio/epic.ao', skinName]
const seed = keys.length
const noBake = 0
const oneBake = 1
const savedMaps = 'PrivateAssets/PreviewMaps'
/** @typedef {(home: string) => Promise<void>} Check */

/** @type {(changed: string) => object} */
const surfaceWith = changed => {
  /** @type {(name: string) => number} */
  const value = name => seed + Number(name === changed)
  return {
    base: Float32Array.of(value('base')),
    baseIndex: Uint32Array.of(value('baseIndex')),
    diagonal: Uint8Array.of(value('diagonal')),
    quads: Uint32Array.of(value('quads'))
  }
}

// One launch: checks the returned bytes and how many bakes it took.
/** @type {(home: string, bakes: number, changed?: string) => Promise<void>} */
const expectLaunch = async (home, bakes, changed = '') => {
  let count = noBake
  const bake = async () => {
    count += oneBake
    return new Map(await Promise.resolve(keys.map(key => [key, new Uint8Array(key.length)])))
  }
  const maps = await previewBaker(home, {bake, pins})(surfaceWith(changed))
  assert.deepEqual(
    {count, maps: keys.map(key => new Uint8Array(maps.get(key) ?? []))},
    {count: bakes, maps: keys.map(key => new Uint8Array(key.length))}
  )
}

/** @type {(home: string, changed?: string) => Promise<void>} */
const expectBakedOnce = async (home, changed) => {
  await expectLaunch(home, oneBake, changed)
  await expectLaunch(home, noBake, changed)
}

/** @type {(check: Check) => Promise<void>} */
const inHome = async check => {
  const home = await mkdtemp(`${tmpdir()}/humanoit-preview-`)
  try {
    await check(home)
  } finally {
    await rm(home, {force: true, recursive: true})
  }
}

/** @type {(damage: (file: string) => Promise<void>) => Check} */
const rebakesAfter = damage => async home => {
  await expectBakedOnce(home)
  const [folder = ''] = await readdir(`${home}/${savedMaps}`)
  await damage(`${home}/${savedMaps}/${folder}/${skinName}`)
  await expectBakedOnce(home)
}

/** @type {(changed: string) => Check} */
const rebakesFor = changed => async home => {
  await expectBakedOnce(home)
  await expectBakedOnce(home, changed)
}

/** @type {(home: string, target: string) => Promise<void>} */
const linkMaps = async (home, target) => {
  await mkdir(`${home}/PrivateAssets`)
  await symlink(target, `${home}/${savedMaps}`, 'junction')
}

/** @type {ReadonlyArray<readonly [string, Check]>} */
const previewCases = [
  ['are reused', expectBakedOnce],
  [
    'are rebaked after same-size corruption',
    rebakesAfter(async file => {
      await writeFile(file, 'x'.repeat(skinName.length))
    })
  ],
  [
    'are rebaked after truncation',
    rebakesAfter(async file => {
      await writeFile(file, 'short')
    })
  ],
  [
    'are rebaked when a file is missing',
    rebakesAfter(async file => {
      await rm(file)
    })
  ],
  ['follow a changed base', rebakesFor('base')],
  ['follow changed quads', rebakesFor('quads')],
  ['follow a changed diagonal', rebakesFor('diagonal')],
  ['follow a changed baseIndex', rebakesFor('baseIndex')],
  [
    'survive an unwritable folder',
    async home => {
      await mkdir(`${home}/PrivateAssets`)
      await writeFile(`${home}/${savedMaps}`, 'blocked')
      await expectLaunch(home, oneBake)
      await expectLaunch(home, oneBake)
    }
  ],
  [
    'are not written through a redirected folder',
    async home => {
      await inHome(async target => {
        await linkMaps(home, target)
        await expectLaunch(home, oneBake)
        await expectLaunch(home, oneBake)
        const names = await readdir(target, {recursive: true})
        assert.equal(
          names.some(name => name.includes('epic.')),
          false
        )
      })
    }
  ],
  [
    'are not read through a redirected folder',
    async home => {
      await inHome(async donor => {
        await expectBakedOnce(donor)
        await linkMaps(home, `${donor}/${savedMaps}`)
        await expectLaunch(home, oneBake)
      })
    }
  ]
]

await Promise.all(
  previewCases.map(async ([name, check]) => {
    await test(`preview maps ${name}`, async () => {
      await inHome(check)
    })
  })
)
