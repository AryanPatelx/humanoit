import {Box3, Triangle, Vector3} from 'three'

const viewport = new Box3(new Vector3(-1, -1, -1), new Vector3(1, 1, 1))

// Test projected coverage only. An occluder can still hide the actual surface.
/** @param {Vector3[]} projected */
export function intersectsViewport(projected) {
  if (!projected.every(p => Number.isFinite(p.x) && Number.isFinite(p.y) && Math.abs(p.z) <= 1)) return false
  return viewport.intersectsTriangle(new Triangle(projected[0], projected[1], projected[2]))
}

// Tokens live only for the latest audit. Never resolve a stale path against a replacement.
const sessions = new WeakMap()
export function bindHighlights(ctx, items, reports) {
  const session = sessions.get(ctx) ?? {targets: new Map()}
  session.targets.clear()
  clearTimeout(session.expiry)
  session.expiry = setTimeout(() => session.targets.clear(), 60000)
  session.expiry.unref?.()
  sessions.set(ctx, session)
  for (const row of reports) {
    if (!row.profile) continue
    const entry = items.find(item => item.id === row.id)
    if (!entry?.binding) continue
    const token = crypto.randomUUID()
    session.targets.set(token, entry.binding)
    row.highlight = token
  }
}

/**
 * @param {{stage:{camera:import('three').Camera,renderer:{domElement:HTMLCanvasElement}},
 *   motion?:{playing:boolean}}} ctx Editor bound by the control bridge.
 * @returns {{shown:number}}
 * @param {{highlight?:string,faces?:number[]}} args Both fields absent clears the overlay.
 */
export function highlight(ctx, {highlight: token, faces}) {
  const session = sessions.get(ctx)
  if (!token && !faces) {
    session?.clear?.()
    return {shown: 0}
  }
  const target = session?.targets.get(token)
  if (!target || !faces || new Set(faces).size !== faces.length)
    throw Error('Use unique faces and a fresh audit token.')
  const {node, geometry, valid, body} = target
  if (!valid() || ctx.motion?.playing) throw Error('Pause motion and audit the current selection again.')
  const positions = geometry.attributes.position
  const indices = faces.map(face => {
    if (!Number.isInteger(face) || face < 0 || 3 * face + 2 >= (geometry.index?.count ?? positions.count))
      throw Error('Unknown triangle.')
    return [0, 1, 2].map(i => target.corners?.[3 * face + i] ?? 3 * face + i)
  })
  const cornersChanged = () =>
    indices.some((ids, k) =>
      ids.some((id, i) => id !== (geometry.index?.getX(3 * faces[k] + i) ?? 3 * faces[k] + i))
    )
  if (cornersChanged()) throw Error('Triangle changed. Repeat the audit.')
  const vertex = i =>
    (body
      ? new Vector3().fromBufferAttribute(positions, i)
      : node.getVertexPosition(i, new Vector3())
    ).applyMatrix4(node.matrixWorld)
  const points = indices.map(ids => ids.map(vertex))
  if (
    indices.some((ids, k) =>
      ids.some((id, i) => !points[k][i].equals(new Vector3().fromArray(target.world, id * 3)))
    )
  )
    throw Error('Geometry changed. Repeat the audit.')
  const canvas = ctx.stage.renderer.domElement
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('data-geometry-highlight', '')
  svg.style.cssText = 'position:fixed;pointer-events:none;overflow:hidden;z-index:30'
  const polygons = points.map(() => {
    const polygon = document.createElementNS(svg.namespaceURI, 'polygon')
    polygon.setAttribute('fill', '#ffb30088')
    polygon.setAttribute('stroke', '#ff5200')
    polygon.setAttribute('stroke-width', '3')
    svg.append(polygon)
    return polygon
  })
  session.clear?.()
  document.body.append(svg)
  let frame
  const clear = () => {
    cancelAnimationFrame(frame)
    clearTimeout(timer)
    svg.remove()
    session.clear = null
  }
  const timer = setTimeout(clear, 15000)
  session.clear = clear
  // Project outside the scene so exports, captures and the saved project stay untouched.
  function draw() {
    if (
      !canvas.isConnected ||
      !valid() ||
      cornersChanged() ||
      ctx.motion?.playing ||
      indices.some((ids, k) => ids.some((id, i) => !points[k][i].equals(vertex(id))))
    )
      return clear()
    const {left, top, width, height} = canvas.getBoundingClientRect()
    Object.assign(svg.style, {
      left: left + 'px',
      top: top + 'px',
      width: width + 'px',
      height: height + 'px'
    })
    let shown = 0
    points.forEach((tri, i) => {
      const projected = tri.map(p => p.clone().project(ctx.stage.camera))
      const visible = width > 0 && height > 0 && intersectsViewport(projected)
      if (visible) shown++
      polygons[i].setAttribute(
        'points',
        visible
          ? projected.map(p => [((1 + p.x) * width) / 2, ((1 - p.y) * height) / 2].join(',')).join(' ')
          : ''
      )
    })
    frame = requestAnimationFrame(draw)
    return shown
  }
  return {shown: draw() ?? 0}
}
