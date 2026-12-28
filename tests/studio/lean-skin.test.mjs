import {BufferGeometry, Mesh, MeshStandardMaterial, Scene, ShaderLib} from 'three'
import {hasDetail, leanShader, leanSkin, previewReady, previewScene} from '../../src/studio/lean-skin.ts'
import {fabricGLSL} from '../../src/studio/fabric.js'

/** @type {(passed: boolean, message: string) => void} */
const expect = (passed, message) => {
    if (!passed) {
      throw new Error(message)
    }
  },
  foot = 'footSkin(tissue,p,paint.specular,footRecess);',
  hand = 'handSkin(tissue,p);',
  lean = leanShader(fabricGLSL),
  side = {left: {}}

// The real shader: each call once, and nothing else differs. A call renamed upstream fails here.
expect(fabricGLSL.split(foot).length === 2 && fabricGLSL.split(hand).length === 2, 'A skin call moved')
expect(
  lean === fabricGLSL.replace(foot, 'footRecess=0.;').replace(hand, ''),
  'The lean text differs by more than the two calls'
)
for (const missing of [fabricGLSL.replace(foot, ''), fabricGLSL.replace(hand, ''), fabricGLSL + hand]) {
  expect(leanShader(missing) === missing, 'A missing or repeated call must keep the full text')
}

const looks = [
  undefined,
  {},
  {footDetail: {}, handDetail: {}},
  {footDetail: side},
  {handDetail: side},
  {footDetail: {right: {}}}
]
expect(
  looks.map((/** @type {unknown} */ look) => Number(hasDetail(look))).join('') === '000111',
  'Detail misjudged'
)

// A figure without a GPU.
const stock = () => ({
    fragmentShader: ShaderLib.standard.fragmentShader,
    uniforms: {},
    vertexShader: ShaderLib.standard.vertexShader
  }),
  setup = () => {
    const material = new MeshStandardMaterial(),
      fullKey = 'original',
      /** @type {(readonly unknown[])[]} */
      received = [],
      /** @type {(...args: readonly unknown[]) => void} */
      record = (...args) => {
        received.push(args)
      },
      figure = {surface: {material, update: record}}
    Object.assign(material, {
      customProgramCacheKey: () => fullKey,
      onBeforeCompile: (/** @type {Readonly<{uniforms: object}>} */ shader) => {
        Object.assign(shader.uniforms, {skinColor: {value: 1}})
        Object.assign(shader, {fragmentShader: fabricGLSL})
      }
    })
    const compile = () => {
      const shader = stock()
      Reflect.apply(Reflect.get(material, 'onBeforeCompile'), material, [shader])
      return shader
    }
    leanSkin(figure)
    return {
      build: () => compile().fragmentShader,
      figure,
      fullKey,
      key: () => material.customProgramCacheKey(),
      material,
      received
    }
  }

const made = setup()
expect(made.build() === lean && made.key().endsWith('|lean-skin'), 'A new figure must start lean')

// Detail of either digit switches to full, and the update keeps its arguments.
for (const look of [{footDetail: side}, {handDetail: side}]) {
  const changed = setup(),
    {version} = changed.material
  changed.figure.surface.update(look, 'tint', true)
  expect(changed.material.version > version, 'Detail must ask for a new program')
  const [got = []] = changed.received
  expect(got[0] === look && got[1] === 'tint' && got[2] === true, 'An update lost arguments')
  expect(changed.build() === fabricGLSL, 'Detail must bring back the full text')
  expect(changed.key() === changed.fullKey, 'Full must use the original key')
}

// A renderer without a GPU. Timers run by hand, so the background work is deterministic.
/** @type {Map<number, () => void>} */
const timers = new Map()
let count = 0
Object.assign(globalThis, {
  clearTimeout: (/** @type {number} */ id) => timers.delete(id),
  setTimeout: (/** @type {() => void} */ run) => {
    count += 1
    timers.set(count, run)
    return count
  }
})
const tick = () => {
  const [next] = timers
  if (next) {
    const [id, run] = next
    timers.delete(id)
    run()
  }
}

const view = (parallel = true) => {
  const bound = {target: /** @type {unknown} */ ('canvas'), face: 0, level: 0},
    shadowMap = {enabled: false},
    state = {lost: false, refused: false, shown: false},
    // The pictures' program links on its own.
    pictures = {isReady: () => state.shown, program: {}},
    /** @type {string[]} */
    compiled = [],
    /** @type {unknown[]} */
    kept = [],
    /** @type {{target: unknown, shadows: boolean}[]} */
    states = [],
    /** @type {(...ignored: readonly unknown[]) => void} */
    skip = () => {
      compiled.at(0)
    },
    renderer = {
      compile: (/** @type {Readonly<{children: readonly Readonly<{material?: unknown}>[]}>} */ object) => {
        if (state.refused) {
          throw new Error('No compile.')
        }
        compiled.push('picture')
        states.push({shadows: shadowMap.enabled, target: bound.target})
        return new Set([object.children[0]?.material])
      },
      extensions: {has: () => parallel},
      getActiveCubeFace: () => bound.face,
      getActiveMipmapLevel: () => bound.level,
      getContext: () => ({
        flush: skip,
        // Only the shader saving reads the attached shaders.
        getAttachedShaders: (/** @type {unknown} */ linking) => {
          kept.push(linking)
          // Saving is optional, so failing here leaves no timer behind.
          throw new Error('No shaders in this fake.')
        },
        isContextLost: () => state.lost
      }),
      getRenderTarget: () => bound.target,
      properties: {get: () => ({currentProgram: pictures})},
      setRenderTarget: (/** @type {unknown} */ target, face = 0, level = 0) => {
        Object.assign(bound, {face, level, target})
      },
      shadowMap
    }
  return {bound, compiled, kept, renderer, state, states}
}

// The preview waits for its own program.
const fail = (/** @type {unknown} */ error) => {
    throw error
  },
  flush = async () => {
    await new Promise(resolve => {
      globalThis.setImmediate(resolve)
    })
  },
  settled = async (/** @type {Readonly<Promise<void>>} */ promise) => {
    let done = false
    const watch = async () => {
      await promise
      done = true
    }
    watch().catch(fail)
    await flush()
    return done
  },
  shownCard = () => ({isConnected: true}),
  // A studio's scene, with the one skin its pictures share.
  studio = (body = {}) => {
    const scene = new Scene(),
      skin = new MeshStandardMaterial({name: 'picture'})
    skin.customProgramCacheKey = () => 'picture'
    scene.add(new Mesh(new BufferGeometry(), skin))
    previewScene(body, scene, 'preview')
    return body
  },
  preview = async (
    /** @type {object} */ renderer,
    /** @type {object} */ card = shownCard(),
    /** @type {Readonly<{stage?: object, body?: object}>} */ moved = {},
    /** @type {object} */ body = studio()
  ) => {
    const stage = {renderer}
    await previewReady(stage, body, card, Object.assign({body, stage}, moved))
  },
  // Runs timers one by one, letting each waiting picture go on in between.
  advance = async (steps = 8) => {
    await flush()
    if (steps > 0) {
      tick()
      await advance(steps - 1)
    }
  },
  outcome = async (/** @type {Readonly<Promise<void>>} */ promise) => {
    try {
      await promise
      return 'shown'
    } catch {
      return 'failed'
    }
  },
  // The program is saved, each drawn state is restored, and a picture waits for its own link.
  checkSaved = async () => {
    timers.clear()
    const saved = view()
    saved.bound.target = 'cube'
    Object.assign(saved.bound, {face: 2, level: 1})
    const shown = preview(saved.renderer)
    await advance()
    expect(saved.kept.length === 1, 'The preview program was not saved')
    expect(
      saved.states[0]?.target === 'preview' && saved.states[0].shadows,
      'The preview was submitted with other state'
    )
    expect(
      saved.bound.target === 'cube' && saved.bound.face === 2 && saved.bound.level === 1,
      'The render target was not restored'
    )
    expect(!saved.renderer.shadowMap.enabled, 'The shadow state was not restored')
    expect(!(await settled(shown)), 'The preview must wait for its own link')
    saved.state.shown = true
    await advance()
    expect(await settled(shown), 'A linked preview must start')
  },
  // Nothing may hold a picture for ever.
  checkReleased = async () => {
    const refused = view()
    refused.state.refused = true
    expect((await outcome(preview(refused.renderer))) === 'failed', 'A failed picture must reject')
    const serial = view(false)
    expect(await settled(preview(serial.renderer)), 'No parallel compile must not wait')
    expect(serial.compiled.length === 0, 'No parallel compile must mean no early submit')
    const lost = view(),
      rejected = outcome(preview(lost.renderer))
    lost.state.lost = true
    await advance()
    expect((await rejected) === 'failed', 'A lost context must reject')
  },
  // A picture nobody wants is never submitted.
  unwanted = async (
    /** @type {object} */ card,
    /** @type {Readonly<{stage?: object, body?: object}>} */ moved
  ) => {
    const early = view()
    expect(
      (await settled(preview(early.renderer, card, moved))) && early.compiled.length === 0,
      'An unwanted picture was compiled'
    )
  },
  checkPreview = async () => {
    await checkReleased()
    await checkSaved()
    await unwanted({isConnected: false}, {})
    await unwanted(shownCard(), {stage: {}})
    await unwanted(shownCard(), {body: {}})
  }

checkPreview().catch(fail)
