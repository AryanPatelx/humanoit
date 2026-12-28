import {Vector3} from 'three'
import type {Box3, BufferGeometry, Triangle} from 'three'
import {MeshBVH} from 'three-mesh-bvh'

/*
 * Parts of a scan around the template's hands and feet, for the scan to template match in `missed-scan.ts`:
 * the points close enough to matter, and the loose pieces that are props.
 */
const axes = 3,
  none = 0,
  // Cells per axis; far more than a scan needs.
  cells = 4096,
  cellSize = 4,
  cellOf = (value: number): number => Math.floor(value / cellSize),
  keyOf = (x: number, y: number, z: number): number => (x * cells + y) * cells + z,
  /**
   * Find the triangles with a chosen corner.
   * @param {ArrayLike<number>} corners - Triangle corners.
   * @param {(vertex: number) => boolean} isChosen - Whether a vertex is chosen.
   * @returns {number[]} The corners of those triangles.
   */
  facesWith = (corners: ArrayLike<number>, isChosen: (vertex: number) => boolean): number[] => {
    const chosen: number[] = []
    for (let first = none; first < corners.length; first += axes) {
      const face = [corners[first] ?? none, corners[first + 1] ?? none, corners[first + 2] ?? none]
      if (face.some(vertex => isChosen(vertex))) {
        chosen.push(...face)
      }
    }
    return chosen
  },
  // Visit the cells that a box touches.
  eachCell = (
    low: Readonly<Vector3>,
    high: Readonly<Vector3>,
    visit: (key: number, cell: readonly number[]) => void
  ): void => {
    for (let x = cellOf(low.x); x <= cellOf(high.x); x += 1) {
      for (let y = cellOf(low.y); y <= cellOf(high.y); y += 1) {
        for (let z = cellOf(low.z); z <= cellOf(high.z); z += 1) {
          visit(keyOf(x, y, z), [x, y, z])
        }
      }
    }
  },
  /**
   * Find the points that may lie within a distance of some triangles. None within it is missed.
   * @param {readonly number[]} points - Point ids.
   * @param {ArrayLike<number>} source - Point positions.
   * @param {ArrayLike<number>} positions - Triangle corner positions.
   * @param {ArrayLike<number>} corners - Triangle corners.
   * @param {number} distance - Largest distance.
   * @returns {number[]} The ids of the close points.
   */
  pointsNear = (
    points: readonly number[],
    source: ArrayLike<number>,
    positions: ArrayLike<number>,
    corners: ArrayLike<number>,
    distance: number
  ): number[] => {
    const high = new Vector3(),
      low = new Vector3(),
      near = new Set<number>(),
      point = new Vector3(),
      taken = new Map<number, readonly number[]>()
    for (let corner = none; corner < corners.length; corner += axes) {
      low.fromArray(positions, (corners[corner] ?? none) * axes)
      high.copy(low)
      for (let at = corner + 1; at < corner + axes; at += 1) {
        point.fromArray(positions, (corners[at] ?? none) * axes)
        low.min(point)
        high.max(point)
      }
      eachCell(low, high, (key, cell) => taken.set(key, cell))
    }
    // The corners of a cell, moved outward by the distance.
    for (const cell of taken.values()) {
      low.fromArray(cell).multiplyScalar(cellSize)
      high.copy(low).addScalar(cellSize + distance)
      eachCell(low.subScalar(distance), high, key => near.add(key))
    }
    return points.filter(id => {
      const first = id * axes
      return near.has(
        keyOf(
          cellOf(source[first] ?? none),
          cellOf(source[first + 1] ?? none),
          cellOf(source[first + 2] ?? none)
        )
      )
    })
  },
  /**
   * Label the connected pieces of a surface.
   * @param {number} count - Vertex count.
   * @param {ArrayLike<number>} corners - Triangle corners.
   * @returns {Uint32Array} One vertex of its piece for every vertex.
   */
  piecesOf = (count: number, corners: ArrayLike<number>): Uint32Array => {
    const pieces = Uint32Array.from({length: count}, (_value, vertex) => vertex),
      root = (vertex: number): number => {
        let at = vertex
        while (pieces[at] !== at) {
          pieces[at] = pieces[pieces[at] ?? none] ?? none
          at = pieces[at] ?? none
        }
        return at
      }
    for (let corner = none; corner < corners.length; corner += axes) {
      const first = root(corners[corner] ?? none)
      pieces[root(corners[corner + 1] ?? none)] = first
      pieces[root(corners[corner + 2] ?? none)] = first
    }
    return pieces.map((_piece, vertex) => root(vertex))
  },
  // Distance to the closest accepted triangle.
  distanceTo = (tree: MeshBVH, from: Vector3, isAccepted: (face: number) => boolean): number => {
    const closest = new Vector3()
    let least = Infinity
    tree.shapecast({
      boundsTraverseOrder: (box: Box3) => box.distanceToPoint(from),
      intersectsBounds: (_box, _isLeaf, score) => (score ?? none) < least,
      intersectsTriangle: (triangle: Triangle, face) => {
        if (isAccepted(face)) {
          least = Math.min(least, triangle.closestPointToPoint(from, closest).distanceTo(from))
        }
        return false
      }
    })
    return least
  },
  /**
   * Leave out the loose pieces of a scan that are props, such as a held rod or a cuff: the rest of the scan is closer
   * to most of the template that they would pull. Separate hands, gloves and shoes are the closest themselves.
   * @param {BufferGeometry} scan - Scan surface.
   * @param {readonly number[]} points - Scan points.
   * @param {readonly number[]} near - The points that may pull the template.
   * @param {(id: number) => number | undefined} vertexOf - Template vertex that a point would pull, if any.
   * @param {ArrayLike<number>} positions - Template positions.
   * @param {ArrayLike<number>} influences - Influence of the solver stage on each template vertex.
   * @returns {readonly number[]} The points of the remaining pieces.
   */
  withoutProps = (
    scan: BufferGeometry,
    points: readonly number[],
    near: readonly number[],
    vertexOf: (id: number) => number | undefined,
    positions: ArrayLike<number>,
    influences: ArrayLike<number>
  ): readonly number[] => {
    const corners = scan.index?.array ?? [],
      pieces = piecesOf(scan.getAttribute('position').count, corners),
      props = new Set<number>(),
      pulled = new Map<number, Set<number>>()
    for (const id of near) {
      const piece = pieces[id] ?? none,
        vertex = vertexOf(id)
      if (vertex !== undefined && influences[vertex] !== none) {
        pulled.set(piece, (pulled.get(piece) ?? new Set()).add(vertex))
      }
    }
    if (pulled.size <= 1) {
      return points
    }
    const pieceOf = (face: number): number => pieces[corners[face * axes] ?? none] ?? none,
      tree = new MeshBVH(scan, {indirect: true})
    // The smallest first, so one of two pieces around the same hand stays.
    for (const [piece, vertices] of [...pulled].toSorted(([, some], [, others]) => some.size - others.size)) {
      const isOther = (face: number): boolean => pieceOf(face) !== piece && !props.has(pieceOf(face)),
        closer = [...vertices].filter(vertex => {
          const from = new Vector3().fromArray(positions, vertex * axes)
          return distanceTo(tree, from, isOther) < distanceTo(tree, from, face => pieceOf(face) === piece)
        })
      if (closer.length * 2 > vertices.size) {
        props.add(piece)
      }
    }
    return points.filter(id => !props.has(pieces[id] ?? none))
  }

export {facesWith, pointsNear, withoutProps}
