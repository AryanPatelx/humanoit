interface Layer {
  readonly item: {readonly name: string}
  readonly instance: {
    readonly group: {
      readonly children: readonly {
        readonly matrixWorld: unknown
        readonly geometry?: {readonly attributes: {readonly position?: {readonly count: number}}}
      }[]
    }
  }
}

interface Projection {
  readonly toArray: () => readonly number[]
  readonly fromBufferAttribute: (attribute: object, index: number) => Projection
  readonly applyMatrix4: (matrix: unknown) => Projection
  readonly project: (camera: unknown) => Projection
}

interface Editor {
  readonly motion: {readonly active: unknown; readonly clothing: unknown}
  readonly stage: {
    readonly onRender: {readonly add: (fn: () => void) => void; readonly delete: (fn: () => void) => void}
    readonly camera: {readonly position: {readonly clone: () => Projection}}
    readonly renderer: {readonly domElement: {readonly getBoundingClientRect: () => DOMRect}}
  }
  readonly dom: {readonly host: unknown; readonly finder: {readonly active: boolean}}
}

interface Tools {
  readonly mode: string
  readonly instances: () => readonly Layer[]
  readonly canInteract: () => boolean
}

type PickLayer = (position: {
  readonly clientX: number
  readonly clientY: number
}) => {readonly instance: unknown} | undefined

/** A candidate vertex can be on a hidden surface. Only show an anchor confirmed by the actual clothing picker. */
interface Binding {
  readonly ctx: unknown
  readonly tools: unknown
  readonly pick: PickLayer
  readonly signal: unknown
  readonly interrupt: (event: unknown) => void
}
interface Input {
  readonly ctx: Editor
  readonly tools: Tools
  readonly pick: PickLayer
}
const first = 0,
  half = 0.5,
  limit = 8,
  percent = 100,
  unit = 1
class LayerMarker {
  private readonly marker = globalThis.document.createElement('span')

  public bind({ctx, tools, pick, signal, interrupt}: Binding): void {
    if (signal instanceof globalThis.AbortSignal) {
      globalThis.addEventListener('blur', interrupt, {signal})
      if (LayerMarker.hasView(ctx) && LayerMarker.hasTools(tools)) {
        this.listen({ctx, pick, tools}, signal)
      }
    }
  }
  private static hasStage(stage: unknown): stage is Editor['stage'] {
    return (
      stage instanceof Object &&
      'onRender' in stage &&
      stage.onRender instanceof Set &&
      'renderer' in stage &&
      stage.renderer instanceof Object &&
      'domElement' in stage.renderer &&
      stage.renderer.domElement instanceof globalThis.HTMLCanvasElement &&
      'camera' in stage &&
      stage.camera instanceof Object &&
      'position' in stage.camera &&
      stage.camera.position instanceof Object &&
      'clone' in stage.camera.position &&
      typeof stage.camera.position.clone === 'function'
    )
  }
  private static hasView(value: unknown): value is Editor {
    if (!(value instanceof Object && 'dom' in value && 'stage' in value && 'motion' in value)) {
      return false
    }
    const {dom, motion, stage} = value
    return (
      dom instanceof Object &&
      'host' in dom &&
      dom.host instanceof globalThis.HTMLElement &&
      'finder' in dom &&
      dom.finder instanceof Object &&
      'active' in dom.finder &&
      motion instanceof Object &&
      LayerMarker.hasStage(stage)
    )
  }
  private static hasTools(value: unknown): value is Tools {
    return (
      value instanceof Object &&
      'instances' in value &&
      typeof value.instances === 'function' &&
      'canInteract' in value &&
      typeof value.canInteract === 'function' &&
      'mode' in value &&
      typeof value.mode === 'string'
    )
  }
  private timer = first
  private readonly clear = (): void => {
    globalThis.window.clearTimeout(this.timer)
    this.timer = first
    this.marker.remove()
  }
  private listen(input: Input, raw: unknown): void {
    if (!(raw instanceof globalThis.AbortSignal)) {
      return
    }
    const {onRender} = input.ctx.stage,
      options = {capture: true, signal: raw},
      // A drawing stage must not postpone a pending pick indefinitely.
      refresh = (): void => {
        if (this.marker.isConnected && !LayerMarker.enabled(input)) {
          this.clear()
        }
        if (this.timer === first) {
          const interval = 100
          this.timer = globalThis.window.setTimeout(() => {
            this.clear()
            const button =
              globalThis.document.querySelector('.garment-pick:hover') ??
              globalThis.document.querySelector('.garment-pick:focus')
            if (button && !button.closest('.invisible-garment')) {
              this.preview(input, button)
            } else {
              onRender.delete(refresh)
            }
          }, interval)
        }
      },
      show = (event: unknown): void => {
        if (
          event instanceof globalThis.Event &&
          event.target instanceof globalThis.HTMLButtonElement &&
          event.target.matches('.garment-pick')
        ) {
          this.clear()
          onRender.add(refresh)
          refresh()
        }
      },
      stop = (): void => {
        this.clear()
        onRender.delete(refresh)
      }
    this.marker.className = 'garment-marker'
    this.marker.setAttribute('aria-hidden', 'true')
    for (const name of ['focus', 'blur', 'pointerenter', 'pointerleave']) {
      globalThis.document.addEventListener(name, show, options)
    }
    globalThis.addEventListener('blur', stop, {signal: raw})
    raw.addEventListener('abort', stop, {once: true})
  }
  private static enabled({ctx, tools}: Input): boolean {
    const moving = Boolean(ctx.motion.active) || Boolean(ctx.motion.clothing)
    return tools.mode === 'select' && tools.canInteract() && !ctx.dom.finder.active && !moving
  }
  private preview(input: Input, button: unknown): void {
    if (!LayerMarker.enabled(input)) {
      return
    }
    const {ctx, tools, pick} = input
    if (
      button instanceof globalThis.HTMLButtonElement &&
      button.isConnected &&
      button.matches(':focus, :hover') &&
      !button.closest('.invisible-garment')
    ) {
      const layer = LayerMarker.unique(button.ariaLabel, tools.instances())
      if (layer !== false) {
        this.locate(layer, ctx, pick)
      }
    }
  }
  private static unique(name: string | null, layers: readonly Layer[]): Layer | false {
    const matches = layers.filter(layer => layer.item.name === name)
    if (matches.length === unit) {
      return matches.at(first) ?? false
    }
    return false
  }

  private locate(layer: Layer, ctx: Editor, pick: PickLayer): void {
    const mesh = layer.instance.group.children.at(first),
      position = LayerMarker.positions(mesh),
      rect = ctx.stage.renderer.domElement.getBoundingClientRect(),
      sample = ctx.stage.camera.position.clone()
    if (mesh && position !== false) {
      for (let index = first; index < limit; index += unit) {
        const vertex = Math.floor(((index + half) * position.count) / limit)
        sample.fromBufferAttribute(position, vertex).applyMatrix4(mesh.matrixWorld).project(ctx.stage.camera)
        if (this.tryPoint({ctx, layer, pick}, rect, sample.toArray())) {
          return
        }
      }
    }
  }
  private static positions(
    mesh: Layer['instance']['group']['children'][number] | undefined
  ): {readonly count: number} | false {
    if (!mesh) {
      return false
    }
    const {geometry} = mesh
    if (!geometry) {
      return false
    }
    return geometry.attributes.position ?? false
  }
  private tryPoint(
    {ctx, layer, pick}: {readonly ctx: Editor; readonly layer: Layer; readonly pick: PickLayer},
    rect: Readonly<Pick<DOMRect, 'left' | 'width' | 'top' | 'height'>>,
    [horizontal = unit, vertical = unit, depth = unit]: readonly number[]
  ): boolean {
    if (Math.abs(depth) < unit && Math.abs(horizontal) < unit && Math.abs(vertical) < unit) {
      const left = (horizontal + unit) * half,
        top = (unit - vertical) * half
      if (
        LayerMarker.matches(
          pick({clientX: rect.left + rect.width * left, clientY: rect.top + rect.height * top}),
          layer
        )
      ) {
        this.place(ctx.dom.host, left, top)
        return true
      }
    }
    return false
  }
  private static matches(hit: ReturnType<PickLayer>, layer: Layer): boolean {
    return Boolean(hit && hit.instance === layer.instance)
  }
  private place(host: unknown, left: number, top: number): void {
    if (host instanceof globalThis.HTMLElement) {
      this.marker.style.left = `${String(left * percent)}%`
      this.marker.style.top = `${String(top * percent)}%`
      host.append(this.marker)
    }
  }
}
export default LayerMarker
