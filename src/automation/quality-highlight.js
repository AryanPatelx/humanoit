import {Box3, Matrix4, Triangle, Vector3} from 'three'
/**
 * @typedef {Readonly<{elements:readonly number[]}>} Matrix
 * @typedef {Readonly<{matrixWorldInverse:Matrix,projectionMatrix:Matrix}>} Camera
 * @typedef {Readonly<{isConnected:boolean,getBoundingClientRect:()=>DOMRect}>} Canvas
 * @typedef {Readonly<{stage:Readonly<{camera:Camera,renderer:Readonly<{domElement:Canvas}>}>,motion?:Readonly<{playing:boolean}>}>} Editor
 * @typedef {Readonly<{count:number,getX:(i:number)=>number,getY:(i:number)=>number,getZ:(i:number)=>number}>} Attribute
 * @typedef {Readonly<{index:Attribute|null,attributes:Readonly<{position?:Attribute}>}>} Geometry
 * @typedef {Readonly<{matrixWorld:Matrix,getVertexPosition:(i:number,target:Readonly<Vector3>)=>Vector3}>} Mesh
 * @typedef {Readonly<{visible:boolean,parent:Branch|null}>} Branch
 * @typedef {Readonly<{node:Mesh & Branch,geometry:Geometry,body:boolean,world:ArrayLike<number>,corners?:ArrayLike<number>,valid:()=>boolean}>} Binding
 * @typedef {Readonly<{id:string,binding?:Binding}>} Entry
 * @typedef {Readonly<{id:string,profile?:unknown}>} Report
 * @typedef {Readonly<{highlight?:string,faces?:readonly number[]}>} Request
 * @typedef {Readonly<{corner:number,id:number,point:Readonly<Vector3>}>} Corner
 */

class Session {
  static limits = {
    cornersPerFace: 3,
    half: 0.5,
    origin: 0,
    overlayLifetimeMs: 15_000,
    tokenLifetimeMs: 60_000,
    unit: 1
  }
  static viewport = new Box3(
    new Vector3().setScalar(-Session.limits.unit),
    new Vector3().setScalar(Session.limits.unit)
  )
  /** @type {WeakMap<Editor,Session>} */
  static sessions = new WeakMap()
  /** @type {Map<string,Binding>} */
  targets = new Map()
  frame = Session.limits.origin

  /** @param {Editor} ctx - Editor bound by the control bridge.
   * @returns {Session} Editor-local highlight state.
   */
  static forEditor(ctx) {
    const session = Session.sessions.get(ctx) ?? new Session()
    Session.sessions.set(ctx, session)
    return session
  }
  expireBindings() {
    globalThis.clearTimeout(this.expiry)
    this.expiry = globalThis.setTimeout(this.targets.clear.bind(this.targets), Session.limits.tokenLifetimeMs)
    Session.releaseTimer(this.expiry)
  }
  /** @param {number | Readonly<{unref(): void}>} timer - Browser ID or Node handle. */
  static releaseTimer(timer) {
    if (typeof timer !== 'number') {
      timer.unref()
    }
  }

  /** @param {Editor} ctx - Current editor.
   * @param {readonly Entry[]} items - Geometry snapshots taken by this audit.
   * @param {readonly Report[]} reports - Successful reports receive a temporary token.
   */
  static bindHighlights = (ctx, items, reports) => {
    const session = Session.forEditor(ctx)
    session.targets.clear()
    session.expireBindings()
    for (const row of reports) {
      const {binding} = items.find(item => item.id === row.id) ?? {}
      if (typeof row.profile === 'object' && row.profile !== null && binding) {
        const token = globalThis.crypto.randomUUID()
        session.targets.set(token, binding)
        Object.assign(row, {highlight: token})
      }
    }
  }
  /** @param {Binding} target - Audited mesh.
   * @param {number} face - Mesh-local triangle ID.
   * @returns {Corner[]} Original indices and world positions.
   */
  static snapshot(target, face) {
    const {corners = [], geometry, world} = target,
      {position} = geometry.attributes,
      start = face * Session.limits.cornersPerFace
    if (!position) {
      throw new Error('Missing vertex positions. Repeat the audit.')
    }
    if (
      !Number.isInteger(face) ||
      face < Session.limits.origin ||
      start + Session.limits.cornersPerFace > (geometry.index ?? position).count
    ) {
      throw new Error('Unknown triangle.')
    }
    return Array.from({length: Session.limits.cornersPerFace}, (unused, offset) => {
      const corner = start + offset,
        id = corners[corner] ?? corner
      return {corner, id, point: new Vector3().fromArray(world, id * Session.limits.cornersPerFace)}
    })
  }
  /** @param {Binding} target - Snapshot of the fitted body or an accessory.
   * @param {Attribute} position - Native position attribute.
   * @param {number} id - Vertex index in the source geometry.
   * @returns {Vector3} Current local coordinates before applying the world transform.
   */
  static vertex(target, position, id) {
    const vertex = new Vector3()
    if (target.body) {
      return vertex.set(position.getX(id), position.getY(id), position.getZ(id))
    }
    return target.node.getVertexPosition(id, vertex)
  }
  /** @param {Binding} target - Live mesh.
   * @param {readonly Corner[]} points - Audited corners.
   * @returns {string} Stale selection error or empty string.
   */
  static changed(target, points) {
    const {geometry, node} = target,
      matrix = new Matrix4().fromArray(node.matrixWorld.elements),
      {position} = geometry.attributes
    if (!position) {
      return 'Missing vertex positions. Repeat the audit.'
    }
    for (const {corner, id, point} of points) {
      if (geometry.index && geometry.index.getX(corner) !== id) {
        return 'Triangle changed. Repeat the audit.'
      }
      if (!point.equals(Session.vertex(target, position, id).applyMatrix4(matrix))) {
        return 'Geometry changed. Repeat the audit.'
      }
    }
    return ''
  }

  static createOverlay() {
    const svg = globalThis.document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    svg.setAttribute('aria-hidden', 'true')
    svg.dataset.geometryHighlight = ''
    svg.style.cssText = 'position:fixed;pointer-events:none;overflow:hidden;z-index:30'
    return svg
  }
  static createPolygon() {
    const polygon = globalThis.document.createElementNS('http://www.w3.org/2000/svg', 'polygon')
    polygon.setAttribute('fill', '#ffb30088')
    polygon.setAttribute('stroke', '#ff5200')
    polygon.setAttribute('stroke-width', '3')
    return polygon
  }
  /** @param {readonly Readonly<Vector3>[]} projected - Triangle in normalized device coordinates.
   * @returns {boolean} Whether its projection intersects the viewport, ignoring occlusion.
   */
  static intersectsViewport = projected => {
    const [first, second, third] = projected
    for (const point of projected) {
      if (
        !Number.isFinite(point.x) ||
        !Number.isFinite(point.y) ||
        !(Math.abs(point.z) <= Session.limits.unit)
      ) {
        return false
      }
    }
    return Session.viewport.intersectsTriangle(new Triangle(first, second, third))
  }
  /** @param {Camera} camera - Current stage camera.
   * @param {readonly Corner[]} points - Mesh triangle in world space.
   * @param {Readonly<{width:number,height:number}>} rect - Current viewport in CSS pixels.
   * @returns {string} SVG coordinates of a projected triangle or empty if outside.
   */
  static project(camera, points, {width, height}) {
    const inverse = new Matrix4().fromArray(camera.matrixWorldInverse.elements),
      path = [],
      projection = new Matrix4().fromArray(camera.projectionMatrix.elements),
      screen = points.map(({point}) => point.clone().applyMatrix4(inverse).applyMatrix4(projection))
    if (
      width <= Session.limits.origin ||
      height <= Session.limits.origin ||
      !Session.intersectsViewport(screen)
    ) {
      return ''
    }
    for (const point of screen) {
      path.push(
        `${(Session.limits.unit + point.x) * width * Session.limits.half},${(Session.limits.unit - point.y) * height * Session.limits.half}`
      )
    }
    return path.join(' ')
  }
  clear() {
    if (this.svg) {
      globalThis.cancelAnimationFrame(this.frame)
      globalThis.clearTimeout(this.timer)
      this.svg.remove()
      delete this.svg
    }
  }

  /** @param {Editor} ctx - Current editor.
   * @param {Binding} target - Current selection.
   * @returns {boolean} Whether the active mesh is stationary and unchanged.
   */
  static valid(ctx, target) {
    const {playing = false} = ctx.motion ?? {}
    /** @type {Branch | null} */
    let object = target.node
    while (object !== null) {
      if (!object.visible) {
        return false
      }
      object = object.parent
    }
    return !playing && target.valid()
  }

  /** @param {Editor} ctx - Editor bound by the control bridge.
   * @param {Binding} target - Audited mesh.
   * @param {readonly Corner[]} points - Verified world positions.
   * @returns {number} Count of projected outlines.
   */
  show(ctx, target, points) {
    const canvas = ctx.stage.renderer.domElement,
      polygons = Array.from({length: points.length / Session.limits.cornersPerFace}, () =>
        Session.createPolygon()
      ),
      svg = Session.createOverlay(),
      trace = () => {
        const rect = canvas.getBoundingClientRect()
        Object.assign(svg.style, {
          height: `${rect.height}px`,
          left: `${rect.left}px`,
          top: `${rect.top}px`,
          width: `${rect.width}px`
        })
        let shown = Session.limits.origin
        for (const [index, polygon] of polygons.entries()) {
          const start = index * Session.limits.cornersPerFace,
            triangle = points.slice(start, start + Session.limits.cornersPerFace),
            value = Session.project(ctx.stage.camera, triangle, rect)
          polygon.setAttribute('points', value)
          if (value !== '') {
            shown += Session.limits.unit
          }
        }
        return shown
      },
      update = () => {
        if (!canvas.isConnected || !Session.valid(ctx, target) || Session.changed(target, points) !== '') {
          this.clear()
          return Session.limits.origin
        }
        this.frame = globalThis.requestAnimationFrame(() => {
          update()
        })
        return trace()
      }
    this.clear()
    this.svg = svg
    svg.append(...polygons)
    globalThis.document.body.append(svg)
    this.timer = globalThis.setTimeout(() => {
      this.clear()
    }, Session.limits.overlayLifetimeMs)
    return update()
  }

  /** @param {Editor} ctx - Editor bound by the control bridge.
   * @param {Request} args - Omit both fields to clear the overlay.
   * @returns {{shown:number}} Initial count of projected outlines.
   */
  highlight(ctx, {highlight: token = '', faces}) {
    const target = this.targets.get(token)
    if (!target || !faces || new Set(faces).size !== faces.length) {
      throw new Error('Use unique faces and a fresh audit token.')
    }
    if (Session.valid(ctx, target)) {
      const points = faces.flatMap(face => Session.snapshot(target, face)),
        reason = Session.changed(target, points)
      if (reason !== '') {
        throw new Error(reason)
      }
      return {shown: this.show(ctx, target, points)}
    }
    throw new Error('Show the mesh, pause motion and audit the current selection again.')
  }

  /** @param {Editor} ctx - Current editor.
   * @param {Request} args - Omit both fields to clear.
   * @returns {{shown:number}} Number of projected outlines.
   */
  static highlight = (ctx, args) => {
    const session = Session.forEditor(ctx)
    if (!('highlight' in args) && !args.faces) {
      session.clear()
      return {shown: Session.limits.origin}
    }
    return session.highlight(ctx, args)
  }
}

export const {bindHighlights, highlight, intersectsViewport} = Session
