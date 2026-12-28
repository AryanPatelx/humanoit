/*
 * The default character has no foot or hand detail, so its skin compiles without those two calls.
 * A figure that gets detail keeps the full shader from then on. On the editor stage the full one
 * links in the background.
 */
import {Mesh, PerspectiveCamera, WebGLRenderTarget} from 'three'
import {fabricGLSL} from './fabric.js'
import {materialSource} from './material-variants.js'
import {keepProgram} from './shader-keep.ts'

type Fields = Readonly<Record<string, unknown>>
type Level = 'lean' | 'full'
interface Levels {
  readonly get: () => Level
  // Returns the level before.
  readonly set: (level: Level) => Level
}

// Each call and what stands in for it. footSkin's early return leaves footRecess at zero.
const calls = [
    ['footSkin(tissue,p,paint.specular,footRecess);', 'footRecess=0.;'],
    ['handSkin(tissue,p);', '']
  ] as const,
  keys = {full: '', lean: '|lean-skin'} as const,
  framePause = 250,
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
    set: (next: Level): Level => {
      const previous = level
      level = next
      Object.assign(material, {needsUpdate: true})
      return previous
    }
  }
}

/*
 * Submit a program on the drawn material, then put the current one back before the next draw.
 * Three keeps both on the material, so switching later reuses this program. Null before the first draw.
 */
function compileAt(
  figure: Fields,
  stage: Fields,
  material: unknown,
  levels: Levels,
  target: Level
): Fields | null {
  const renderer = fields(stage.renderer),
    drawn = (): unknown => call(fields(renderer.properties), 'get', material),
    last = fields(drawn())
  if (!isFields(last.currentProgram)) {
    return null
  }
  // Match the color space of the last draw: the canvas and its copies, or a linear buffer.
  const buffer = last.outputColorSpace === renderer.outputColorSpace ? null : new WebGLRenderTarget(1, 1),
    previous = call(renderer, 'getRenderTarget'),
    level = levels.set(target)
  try {
    call(renderer, 'setRenderTarget', buffer)
    const proxy = Object.assign(new Mesh(), {geometry: fields(figure.mesh).geometry, material})
    call(renderer, 'compile', proxy, call(stage, 'camera'), stage.scene)
    const context = fields(call(renderer, 'getContext')),
      program = fields(fields(drawn()).currentProgram)
    keepProgram(context, program)
    call(context, 'flush')
    return program
  } finally {
    levels.set(level)
    // A strand hair clone only picks up the original's version at its next draw.
    Object.assign(fields(material), {needsUpdate: true})
    call(renderer, 'setRenderTarget', previous)
    buffer?.dispose()
  }
}

// Returns the material the figure was last drawn with: strand hair draws the skin with a clone, which
// reads our key and text from the original.
function watchDraws(figure: Fields, material: Fields): () => unknown {
  const mesh = fields(figure.mesh),
    {onBeforeRender} = mesh
  let drawn: unknown = material
  Object.assign(mesh, {
    onBeforeRender: (...args: readonly unknown[]): void => {
      if (materialSource(args[4]) === material) {
        ;[, , , , drawn] = args
      }
      invoke(onBeforeRender, mesh, args)
    }
  })
  return () => drawn
}

// Links the full program once the editor is ready. Each yield is the pause before the next step.
function* links(
  renderer: Fields,
  level: () => Level,
  submitAt: (target: Level) => Fields | null
): Generator<number, void> {
  while (!isLost(renderer) && level() !== 'full') {
    if (globalThis.document.documentElement.dataset.ready === 'true' && submitAt('full')) {
      return
    }
    yield framePause
  }
}

// Runs the steps with their pauses. Returns how to stop them.
function drive(advance: () => IteratorResult<number, void>): () => void {
  let timer: ReturnType<typeof globalThis.setTimeout> | undefined = undefined
  function step(): void {
    const result = advance()
    if (result.done === false) {
      timer = globalThis.setTimeout(step, result.value)
    }
  }
  timer = globalThis.setTimeout(step, linkPause)
  return () => {
    globalThis.clearTimeout(timer)
  }
}

// Link the full program in the background, until the figure is disposed.
function prepare(figure: Fields, stage: Fields, levels: Levels): void {
  const renderer = fields(stage.renderer),
    material = fields(fields(figure.surface).material)
  // Without parallel compilation this would freeze the page, so wait for the first use.
  if (call(fields(renderer.extensions), 'has', 'KHR_parallel_shader_compile') !== true) {
    return
  }
  const drawn = watchDraws(figure, material),
    submitAt = (target: Level): Fields | null => compileAt(figure, stage, drawn(), levels, target),
    steps = links(renderer, levels.get, submitAt),
    stop = drive(() => steps.next())
  call(material, 'addEventListener', 'dispose', stop)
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

/** Use the lean skin on a figure until it gets detail. Pass the stage to prepare the full one. */
function leanSkin(figure: unknown, stage?: unknown): void {
  // A renamed call upstream leaves every figure on the full shader.
  if (leanShader(fabricGLSL) === fabricGLSL) {
    return
  }
  const parts = fields(figure),
    surface = fields(parts.surface),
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
  if (isFields(stage) && fields(parts.body).engine === 'epic') {
    prepare(parts, stage, levels)
  }
}

export {hasDetail, leanShader, leanSkin, previewReady, previewScene}
