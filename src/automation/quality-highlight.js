import {Box3, InstancedMesh, Mesh, Triangle, Vector3} from 'three'
import {CommandError} from './errors.js'
import {commands} from './controls-protocol.js'
import {layout} from '../conform/surface-audit.js'

/**
 * @typedef {import('three').BufferGeometry} Geometry
 * @typedef {import('three').Object3D} Node
 * @typedef {Readonly<{body: boolean, geometry: Geometry, mesh: Mesh}>} Target
 * @typedef {Readonly<{faces: readonly number[], id: string, target: Target}>} Choice
 * @typedef {Readonly<{
 *   assistant?: Readonly<{control: boolean, enabled: boolean}>,
 *   motion?: Readonly<{playing: boolean}>,
 *   stage: Readonly<{
 *     camera: import('three').Camera,
 *     figure: Readonly<{geometry: Geometry, group: Node, mesh: Mesh}>,
 *     renderer: Readonly<{domElement: HTMLCanvasElement}>
 *   }>
 * }>} Editor
 */

const corners = 3,
  lifetime = 15_000,
  viewport = new Box3(new Vector3(-1, -1, -1), new Vector3(1, 1, 1)),
  // One page has one editor view, so there is at most one outline.
  /** @type {{remove?: () => void}} */
  current = {},
  /**
   * The mesh the audit names `id`, if its triangles can be read on the CPU.
   * @type {(ctx: Editor, id: string) => Target | null}
   */
  find = (ctx, id) => {
    const {figure} = ctx.stage,
      [root, ...steps] = id.split('/'),
      body = id === 'body'
    if (!body && root !== 'figure') {
      return null
    }
    /** @type {Node | undefined} */
    let node = figure.group
    for (const step of steps) {
      node = node?.children.find((_child, index) => String(index) === step)
    }
    if (body) {
      node = figure.mesh
    }
    // The audit calls the fitted body `body`, never by its path.
    if (!(node instanceof Mesh) || node instanceof InstancedMesh || (node === figure.mesh) !== body) {
      return null
    }
    /** @type {Geometry} */
    const geometry = body ? figure.geometry : node.geometry
    if (!geometry.hasAttribute('position') || 'isGLBufferAttribute' in geometry.getAttribute('position')) {
      return null
    }
    return {body, geometry, mesh: node}
  },
  /** @type {(ctx: Editor, mesh: Node) => string} */
  refusal = (ctx, mesh) => {
    if (!ctx.assistant?.enabled || !ctx.assistant.control) {
      return 'Editor control is off.'
    }
    if (ctx.motion?.playing) {
      return 'A clip is playing. Stop it, then try again.'
    }
    if (!ctx.stage.renderer.domElement.isConnected) {
      return 'The editor view is not on screen.'
    }
    /** @type {Node | null} */
    let node = mesh
    while (node) {
      if (!node.visible) {
        return 'The mesh is hidden. Show it, then try again.'
      }
      node = node.parent
    }
    return ''
  },
  /**
   * World positions of the chosen corners, and a key that changes with them, their indices or the matrix.
   * @type {(target: Target, faces: readonly number[]) => {key: string, points: Vector3[]}}
   */
  read = ({body, geometry, mesh}, faces) => {
    const position = geometry.getAttribute('position'),
      ids = faces.flatMap(face =>
        Array.from({length: corners}, (_unused, offset) => {
          const corner = face * corners + offset
          return geometry.index ? geometry.index.getX(corner) : corner
        })
      ),
      points = ids.map(id => {
        const point = new Vector3()
        // The body is audited on its CPU surface, every other mesh as deformed.
        if (body) {
          point.fromBufferAttribute(position, id)
        } else {
          mesh.getVertexPosition(id, point)
        }
        return point.applyMatrix4(mesh.matrixWorld)
      })
    return {
      key: String([...mesh.matrixWorld.elements, ...ids, ...points.flatMap(point => point.toArray())]),
      points
    }
  },
  /**
   * @type {(polygon: Element, triangle: readonly Vector3[], view: Readonly<{
   *   camera: import('three').Camera, height: number, width: number
   * }>) => boolean} - Whether the triangle projects into the view. Occlusion is not tested.
   */
  trace = (polygon, triangle, {camera, height, width}) => {
    const screen = triangle.map(point => point.clone().project(camera)),
      [first, second, third] = screen,
      // ponytail: a triangle that crosses the near or far plane is not drawn. Clip it if that matters.
      inside =
        width > 0 &&
        height > 0 &&
        screen.every(point => Number.isFinite(point.x + point.y) && Math.abs(point.z) <= 1) &&
        viewport.intersectsTriangle(new Triangle(first, second, third))
    let outline = ''
    if (inside) {
      outline = screen
        .map(point => `${String(((1 + point.x) * width) / 2)},${String(((1 - point.y) * height) / 2)}`)
        .join(' ')
    }
    polygon.setAttribute('points', outline)
    return inside
  },
  /**
   * Replaces any earlier outline. It follows the camera until the selection changes or time runs out.
   * @type {(ctx: Editor, choice: Choice) => number} - Triangles drawn at first.
   */
  show = (ctx, {faces, id, target}) => {
    const {renderer} = ctx.stage,
      {key, points} = read(target, faces),
      space = 'http://www.w3.org/2000/svg',
      svg = globalThis.document.createElementNS(space, 'svg'),
      polygons = faces.map(() => {
        const polygon = globalThis.document.createElementNS(space, 'polygon')
        polygon.setAttribute('fill', '#ffb30088')
        polygon.setAttribute('stroke', '#ff5200')
        polygon.setAttribute('stroke-width', '2')
        return polygon
      }),
      draw = () => {
        const {clientHeight: height, clientWidth: width} = renderer.domElement,
          view = {camera: ctx.stage.camera, height, width}
        return polygons.filter((polygon, index) =>
          trace(polygon, points.slice(index * corners, (index + 1) * corners), view)
        ).length
      },
      shown = draw(),
      pending = {frame: 0},
      follow = () => {
        const now = find(ctx, id)
        if (
          now?.mesh !== target.mesh ||
          now.geometry !== target.geometry ||
          refusal(ctx, now.mesh) ||
          read(now, faces).key !== key
        ) {
          current.remove?.()
          return
        }
        draw()
        pending.frame = globalThis.requestAnimationFrame(follow)
      }
    svg.setAttribute('aria-hidden', 'true')
    svg.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none'
    svg.append(...polygons)
    current.remove?.()
    // Beside the canvas, so panels and dialogs still cover it.
    renderer.domElement.after(svg)
    pending.frame = globalThis.requestAnimationFrame(follow)
    const timer = globalThis.setTimeout(() => {
      current.remove?.()
    }, lifetime)
    current.remove = () => {
      globalThis.cancelAnimationFrame(pending.frame)
      globalThis.clearTimeout(timer)
      svg.remove()
      delete current.remove
    }
    return shown
  },
  /**
   * Outline up to eight audited triangles, or clear with `{}`. A refused request keeps the earlier outline.
   * @type {(ctx: Editor, query: unknown) => {shown: number}}
   */
  highlightFaces = (ctx, query) => {
    const {expectedLayout, faces, id} = commands.humanoit_highlight_faces.inputSchema.parse(query)
    if (!id && !expectedLayout && !faces) {
      current.remove?.()
      return {shown: 0}
    }
    if (!id || !expectedLayout || !faces) {
      throw new CommandError('Give id, expectedLayout and faces together, or {} to clear.')
    }
    if (new Set(faces).size !== faces.length) {
      throw new CommandError('List each face once.')
    }
    const target = find(ctx, id)
    if (!target) {
      throw new CommandError('Unknown or unavailable component ID. Audit the figure again.')
    }
    const {index} = target.geometry,
      {count} = target.geometry.getAttribute('position')
    if (layout({index: index?.array, world: {length: count * corners}}) !== expectedLayout) {
      throw new CommandError('The layout changed. Audit this ID again.')
    }
    const triangles = Math.floor((index?.count ?? count) / corners)
    if (faces.some(face => face >= triangles)) {
      throw new CommandError('Unknown triangle. Use face numbers from the audit of this ID.')
    }
    const reason = refusal(ctx, target.mesh)
    if (reason) {
      throw new CommandError(reason)
    }
    return {shown: show(ctx, {faces, id, target})}
  }

export {highlightFaces}
