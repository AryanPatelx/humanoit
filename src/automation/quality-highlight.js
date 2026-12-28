import {Box3, Matrix4, Triangle, Vector3} from 'three'
import {CommandError} from './errors.js'
import {commands} from './controls-protocol.js'
import {layout} from '../conform/surface-audit.js'
import {z} from 'zod'

/**
 * @typedef {Readonly<{elements: readonly number[]}>} Matrix
 * @typedef {Readonly<{matrixWorldInverse: Matrix, projectionMatrix: Matrix}>} Camera
 * @typedef {Readonly<{
 *   count: number,
 *   getX: (i: number) => number,
 *   getY: (i: number) => number,
 *   getZ: (i: number) => number,
 *   isGLBufferAttribute?: boolean
 * }>} Attribute
 * @typedef {Readonly<{array: ArrayLike<number>, count: number, getX: (i: number) => number}>} Index
 * @typedef {Readonly<{attributes: Readonly<{position?: Attribute}>, index: Index | null}>} Geometry
 * @typedef {Readonly<{
 *   children: readonly Node[],
 *   isInstancedMesh?: boolean,
 *   isMesh?: boolean,
 *   parent: Node | null,
 *   visible: boolean
 * }>} Node
 * @typedef {Node & Readonly<{
 *   geometry: Geometry,
 *   getVertexPosition: (i: number, target: Readonly<Vector3>) => unknown,
 *   matrixWorld: Matrix
 * }>} Mesh
 * @typedef {Readonly<{body: boolean, geometry: Geometry, mesh: Mesh, position: Attribute}>} Target
 * @typedef {Readonly<{faces: readonly number[], id: string, target: Target}>} Choice
 * @typedef {Readonly<{face: number, vertices: readonly number[] | null, world: ReadonlyArray<readonly number[]> | null}>} Place
 * @typedef {Readonly<{setAttribute: (name: string, value: string) => void}>} Outline
 * @typedef {Readonly<{
 *   after: (node: Readonly<{remove: () => void}>) => void,
 *   clientHeight: number,
 *   clientWidth: number,
 *   isConnected: boolean
 * }>} Canvas
 * @typedef {Readonly<{
 *   assistant?: Readonly<{control: boolean, enabled: boolean}>,
 *   motion?: Readonly<{playing: boolean}>,
 *   stage: Readonly<{
 *     camera: Camera,
 *     figure: Readonly<{geometry: Geometry, group: Node, mesh: Mesh}>,
 *     renderer: Readonly<{domElement: Canvas}>
 *   }>
 * }>} Editor
 */

/**
 * @param {Node | undefined} node - A scene object.
 * @returns {node is Mesh} Whether it is a mesh drawn once.
 */
function isPlainMesh(node) {
  return node?.isMesh === true && node.isInstancedMesh !== true
}

const corners = 3,
  lifetime = 15_000,
  viewport = new Box3(new Vector3(-1, -1, -1), new Vector3(1, 1, 1)),
  // The tool boundary: the rest trusts the editor's own shape.
  /** @type {import('zod').ZodType<Editor>} */
  editorState = z.custom(value => typeof value === 'object' && value !== null && 'stage' in value),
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
    if (!isPlainMesh(node) || (node === figure.mesh) !== body) {
      return null
    }
    const geometry = body ? figure.geometry : node.geometry,
      {position} = geometry.attributes
    if (position === undefined || position.isGLBufferAttribute === true) {
      return null
    }
    return {body, geometry, mesh: node, position}
  },
  /** @type {(mesh: Node) => boolean} - Whether it or a parent is hidden. */
  hidden = mesh => {
    /** @type {Node | null} */
    let node = mesh
    while (node) {
      if (!node.visible) {
        return true
      }
      node = node.parent
    }
    return false
  },
  /** @type {(ctx: unknown, id: string) => boolean} - False for an unknown ID. */
  isHidden = (ctx, id) => {
    const target = find(editorState.parse(ctx), id)
    return target !== null && hidden(target.mesh)
  },
  /** @type {(ctx: Editor, mesh: Node) => string} */
  refusal = (ctx, mesh) => {
    if (ctx.assistant?.enabled !== true || !ctx.assistant.control) {
      return 'Editor control is off.'
    }
    if (ctx.motion?.playing === true) {
      return 'A clip is playing. Stop it, then try again.'
    }
    if (!ctx.stage.renderer.domElement.isConnected) {
      return 'The editor view is not on screen.'
    }
    if (hidden(mesh)) {
      return 'The mesh is hidden. Show it, then try again.'
    }
    return ''
  },
  /**
   * World positions of the chosen corners, and a key that changes with them, their indices or the matrix.
   * @type {(target: Target, faces: readonly number[]) => {ids: number[], key: string, points: Readonly<Vector3>[]}}
   */
  read = ({body, geometry, mesh, position}, faces) => {
    const ids = faces.flatMap(face =>
        Array.from({length: corners}, (_unused, offset) => {
          const corner = face * corners + offset
          return geometry.index === null ? corner : geometry.index.getX(corner)
        })
      ),
      matrix = new Matrix4().fromArray(mesh.matrixWorld.elements),
      /** @type {Readonly<Vector3>[]} */
      points = ids.map(id => {
        const point = new Vector3()
        // The body is audited on its CPU surface, every other mesh as deformed.
        if (body) {
          point.set(position.getX(id), position.getY(id), position.getZ(id))
        } else {
          mesh.getVertexPosition(id, point)
        }
        return point.applyMatrix4(matrix)
      })
    return {
      ids,
      key: String([...mesh.matrixWorld.elements, ...ids, ...points.flatMap(point => point.toArray())]),
      points
    }
  },
  /**
   * The corner vertex numbers and world positions in metres of audited faces. Both are null for a face
   * that cannot be read. It reads synchronously, so right after an audit nothing has moved.
   * @type {(ctx: unknown, id: string, faces: readonly number[]) => Place[]}
   */
  locateFaces = (ctx, id, faces) => {
    const target = find(editorState.parse(ctx), id)
    return faces.map(face => {
      // Past the last triangle a skinned mesh would throw instead of reading NaN.
      if (target && face < (target.geometry.index?.count ?? target.position.count) / corners) {
        const {ids, points} = read(target, [face]),
          world = points.map(point => point.toArray())
        // A missing or broken position reads as NaN.
        if (world.flat().every(value => Number.isFinite(value))) {
          return {face, vertices: ids, world}
        }
      }
      return {face, vertices: null, world: null}
    })
  },
  /**
   * @type {(polygon: Outline, triangle: readonly Readonly<Vector3>[], view: Readonly<{
   *   camera: Camera, height: number, width: number
   * }>) => boolean} - Whether the triangle projects into the view. Occlusion is not tested.
   */
  trace = (polygon, triangle, {camera, height, width}) => {
    const inverse = new Matrix4().fromArray(camera.matrixWorldInverse.elements),
      projection = new Matrix4().fromArray(camera.projectionMatrix.elements),
      /** @type {Readonly<Vector3>[]} */
      screen = triangle.map(point => point.clone().applyMatrix4(inverse).applyMatrix4(projection)),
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
        polygon.setAttribute('stroke', '#ff5200b0')
        polygon.setAttribute('stroke-width', '10')
        return polygon
      }),
      draw = () => {
        const {clientHeight: height, clientWidth: width} = renderer.domElement,
          view = {camera: ctx.stage.camera, height, width}
        return polygons.filter((/** @type {Outline} */ polygon, index) =>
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
    svg.style.cssText =
      'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;stroke-linejoin:round'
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
   * @type {(ctx: unknown, query: unknown) => {shown: number}}
   */
  highlightFaces = (ctx, query) => {
    const editor = editorState.parse(ctx),
      {expectedLayout, faces, id} = commands.humanoit_highlight_faces.inputSchema.parse(query)
    if (id === undefined && expectedLayout === undefined && faces === undefined) {
      current.remove?.()
      return {shown: 0}
    }
    if (id === undefined || expectedLayout === undefined || faces === undefined) {
      throw new CommandError('Give id, expectedLayout and faces together, or {} to clear.')
    }
    if (new Set(faces).size !== faces.length) {
      throw new CommandError('List each face once.')
    }
    const target = find(editor, id)
    if (!target) {
      throw new CommandError('Unknown or unavailable component ID. Audit the figure again.')
    }
    const {index} = target.geometry
    if (layout({index: index?.array, world: {length: target.position.count * corners}}) !== expectedLayout) {
      throw new CommandError('The layout changed. Audit this ID again.')
    }
    const triangles = Math.floor((index?.count ?? target.position.count) / corners)
    if (faces.some(face => face >= triangles)) {
      throw new CommandError('Unknown triangle. Use face numbers from the audit of this ID.')
    }
    const reason = refusal(editor, target.mesh)
    if (reason) {
      throw new CommandError(reason)
    }
    return {shown: show(editor, {faces, id, target})}
  }

export {highlightFaces, isHidden, locateFaces}
