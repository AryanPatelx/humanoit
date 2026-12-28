/*
 * The default character has no foot or hand detail, so its skin compiles without those two calls.
 * A figure that gets detail keeps the full shader from then on.
 */
import {PerspectiveCamera} from 'three'
import {fabricGLSL} from './fabric.js'
import {keepProgram} from './shader-keep.ts'

type Fields = Readonly<Record<string, unknown>>
type Level = 'lean' | 'full'
interface Levels {
  readonly get: () => Level
  readonly set: (level: Level) => void
}

// Each call and what stands in for it. footSkin's early return leaves footRecess at zero.
const calls = [
    ['footSkin(tissue,p,paint.specular,footRecess);', 'footRecess=0.;'],
    ['handSkin(tissue,p);', '']
  ] as const,
  keys = {full: '', lean: '|lean-skin'} as const,
  linkPause = 16,
  isFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null,
  isCallable = (value: unknown): value is (...args: readonly unknown[]) => unknown =>
    typeof value === 'function',
  isSet = (value: unknown): value is ReadonlySet<unknown> => value instanceof Set,
  // The preview scene and target made for each body.
  previews = new WeakMap<object, readonly [unknown, unknown]>()

// The stage and figure come from untyped modules, so every part is checked where it is used.
function fields(value: unknown): Fields {
  if (isFields(value)) {
    return value
  }
  throw new TypeError('Missing skin part.')
}

function invoke(method: unknown, target: Fields, args: readonly unknown[]): unknown {
  if (isCallable(method)) {
    return Reflect.apply(method, target, args)
  }
  throw new TypeError('Missing skin method.')
}

function call(target: Fields, name: string, ...args: readonly unknown[]): unknown {
  return invoke(target[name], target, args)
}

/** The shader without the two calls, or unchanged unless each appears exactly once. */
function leanShader(source: string): string {
  if (calls.some(([text]) => source.split(text).length !== 2)) {
    return source
  }
  return calls.reduce((result, [text, standIn]) => result.replace(text, standIn), source)
}

/** True when a look holds any foot or hand detail, even detail whose values are all zero. */
function hasDetail(look: unknown): boolean {
  if (!isFields(look)) {
    return false
  }
  return [look.footDetail, look.handDetail].some(detail => isFields(detail) && Object.keys(detail).length > 0)
}

function isLost(renderer: Fields): boolean {
  return call(fields(call(renderer, 'getContext')), 'isContextLost') === true
}

// False once the program linked, or never will because it or the context is gone.
function isLinking(renderer: Fields, program: Fields): boolean {
  return !isLost(renderer) && program.program !== undefined && call(program, 'isReady') !== true
}

// Give the figure's material a program per level. It starts lean.
function addLevels(material: Fields): Levels {
  const {onBeforeCompile} = material,
    // Read before wrapping, so the full key stays the one unwrapped figures share.
    key = String(call(material, 'customProgramCacheKey'))
  let level: Level = 'lean'
  Object.assign(material, {
    customProgramCacheKey: (): string => key + keys[level],
    onBeforeCompile: (shader: unknown, renderer: unknown): void => {
      invoke(onBeforeCompile, material, [shader, renderer])
      const {fragmentShader} = fields(shader)
      if (level === 'lean' && typeof fragmentShader === 'string') {
        Object.assign(fields(shader), {fragmentShader: leanShader(fragmentShader)})
      }
    }
  })
  return {
    get: (): Level => level,
    set: (next: Level): void => {
      level = next
      Object.assign(material, {needsUpdate: true})
    }
  }
}

// Submit a scene as a draw into the target would, and restore the renderer before anything else draws.
function submit(renderer: Fields, scene: unknown, target: unknown): readonly Fields[] {
  const shadowMap = fields(renderer.shadowMap),
    {enabled} = shadowMap,
    previous = [
      call(renderer, 'getRenderTarget'),
      call(renderer, 'getActiveCubeFace'),
      call(renderer, 'getActiveMipmapLevel')
    ]
  try {
    call(renderer, 'setRenderTarget', target)
    Object.assign(shadowMap, {enabled: true})
    const materials = call(renderer, 'compile', scene, new PerspectiveCamera())
    if (!isSet(materials)) {
      throw new TypeError('Missing skin materials.')
    }
    return Array.from(materials, material => {
      const program = fields(fields(call(fields(renderer.properties), 'get', material)).currentProgram)
      keepProgram(call(renderer, 'getContext'), program)
      return program
    })
  } finally {
    Object.assign(shadowMap, {enabled})
    call(renderer, 'setRenderTarget', ...previous)
  }
}

// Waits, without blocking the page, for as long as something is pending.
async function waitWhile(pending: () => boolean): Promise<void> {
  if (pending()) {
    await new Promise(resolve => {
      globalThis.setTimeout(resolve, linkPause)
    })
    await waitWhile(pending)
  }
}

/** Note the scene and target a body's preview pictures draw with. */
function previewScene(body: unknown, scene: unknown, target: unknown): void {
  previews.set(fields(body), [scene, target])
}

/**
 * Resolves when a body's preview scene can draw without blocking the page. Nothing is submitted for a
 * picture no longer wanted: its card left the page, or the editor moved to another stage or body.
 */
async function previewReady(stage: unknown, body: unknown, card: unknown, editor: unknown): Promise<void> {
  const parts = fields(fields(stage).renderer),
    [scene, target] = previews.get(fields(body)) ?? [],
    wanted = (): boolean =>
      fields(card).isConnected === true && fields(editor).stage === stage && fields(editor).body === body
  if (call(fields(parts.extensions), 'has', 'KHR_parallel_shader_compile') !== true) {
    return
  }
  const programs = isLost(parts) || !wanted() ? [] : submit(parts, scene, target)
  await waitWhile(() => programs.some(program => isLinking(parts, program)))
  if (isLost(parts)) {
    throw new Error('The graphics context was lost.')
  }
}

/** Use the lean skin on a figure until it gets detail. */
function leanSkin(figure: unknown): void {
  // A renamed call upstream leaves every figure on the full shader.
  if (leanShader(fabricGLSL) === fabricGLSL) {
    return
  }
  const surface = fields(fields(figure).surface),
    levels = addLevels(fields(surface.material)),
    {update} = surface
  // Every look reaches the skin here: figure updates call it too, except while a thigh band slides.
  Object.assign(surface, {
    update: (look: unknown, ...rest: readonly unknown[]): void => {
      if (levels.get() !== 'full' && hasDetail(look)) {
        levels.set('full')
      }
      invoke(update, surface, [look, ...rest])
    }
  })
}

export {hasDetail, leanShader, leanSkin, previewReady, previewScene}
