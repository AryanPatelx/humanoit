import {BufferAttribute, BufferGeometry, Vector3} from 'three'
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
      eachCell(low, high, (key, cell) => {
        taken.set(key, cell)
      })
    }
    // The corners of a cell, moved outward by the distance.
    for (const cell of taken.values()) {
      low.fromArray(cell).multiplyScalar(cellSize)
      high.copy(low).addScalar(cellSize + distance)
      eachCell(low.subScalar(distance), high, key => {
        near.add(key)
      })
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
  // A search tree per loose piece, over the positions of the whole surface.
  treesOf = (
    positions: ArrayLike<number>,
    corners: ArrayLike<number>,
    pieces: ArrayLike<number>
  ): ReadonlyMap<number, MeshBVH> => {
    const faces = new Map<number, number[]>(),
      place = new BufferAttribute(Float32Array.from(positions), axes)
    for (let first = none; first < corners.length; first += axes) {
      const piece = pieces[corners[first] ?? none] ?? none,
        own = faces.get(piece) ?? []
      own.push(corners[first] ?? none, corners[first + 1] ?? none, corners[first + 2] ?? none)
      faces.set(piece, own)
    }
    const trees = new Map<number, MeshBVH>()
    for (const [piece, own] of faces) {
      const surface = new BufferGeometry()
        .setAttribute('position', place)
        .setIndex(new BufferAttribute(Uint32Array.from(own), 1))
      trees.set(piece, new MeshBVH(surface, {indirect: true}))
    }
    return trees
  },
  // The template vertices that each loose piece would pull.
  pulledBy = (
    pieces: ArrayLike<number>,
    near: readonly number[],
    vertexOf: (id: number) => number | undefined,
    influences: ArrayLike<number>
  ): ReadonlyMap<number, ReadonlySet<number>> => {
    const pulled = new Map<number, Set<number>>()
    for (const id of near) {
      const piece = pieces[id] ?? none,
        vertex = vertexOf(id)
      if (vertex !== undefined && influences[vertex] !== none) {
        pulled.set(piece, (pulled.get(piece) ?? new Set()).add(vertex))
      }
    }
    return pulled
  },
  // Whether another search tree is closer to a point than the piece's own.
  isCloserElsewhere = (own: unknown, others: readonly unknown[], from: Readonly<Vector3>): boolean => {
    const distance = (tree: unknown, limit: number): number =>
        tree instanceof MeshBVH
          ? (tree.closestPointToPoint(from, undefined, none, limit)?.distance ?? Infinity)
          : Infinity,
      limit = distance(own, Infinity)
    return others.some(tree => distance(tree, limit) < limit)
  },
  /**
   * Leave out the loose pieces of a scan that are props, such as a held rod or a cuff: the rest of the scan is closer
   * to most of the template that they would pull. Separate hands, gloves and shoes are the closest themselves.
   * @param {ArrayLike<number>} source - Scan positions.
   * @param {ArrayLike<number>} corners - Scan triangle corners.
   * @param {readonly number[]} points - Scan points.
   * @param {readonly number[]} near - The points that may pull the template.
   * @param {(id: number) => number | undefined} vertexOf - Template vertex that a point would pull, if any.
   * @param {ArrayLike<number>} positions - Template positions.
   * @param {ArrayLike<number>} influences - Influence of the solver stage on each template vertex.
   * @returns {readonly number[]} The points of the remaining pieces.
   */
  withoutProps = (
    source: ArrayLike<number>,
    corners: ArrayLike<number>,
    points: readonly number[],
    near: readonly number[],
    vertexOf: (id: number) => number | undefined,
    positions: ArrayLike<number>,
    influences: ArrayLike<number>
  ): readonly number[] => {
    const count = source.length / axes,
      pieces = piecesOf(count, corners),
      pulled = pulledBy(pieces, near, vertexOf, influences)
    if (pulled.size <= 1) {
      return points
    }
    const from = new Vector3(),
      props = new Set<number>(),
      trees = treesOf(source, corners, pieces),
      waiting = new Set(pulled.keys()),
      sizeOf = (piece: number): number => pulled.get(piece)?.size ?? none,
      isCloser = (piece: number, vertex: number): boolean => {
        const others = [...trees.keys()]
          .filter(other => other !== piece && !props.has(other))
          .map(other => trees.get(other))
        return isCloserElsewhere(trees.get(piece), others, from.fromArray(positions, vertex * axes))
      }
    // The smallest first, so one of two pieces around the same hand stays.
    while (waiting.size > none) {
      let piece = none,
        smallest = Infinity
      for (const other of waiting) {
        if (sizeOf(other) < smallest) {
          piece = other
          smallest = sizeOf(other)
        }
      }
      waiting.delete(piece)
      const vertices = [...(pulled.get(piece) ?? [])]
      if (vertices.filter(vertex => isCloser(piece, vertex)).length * 2 > vertices.length) {
        props.add(piece)
      }
    }
    return points.filter(id => !props.has(pieces[id] ?? none))
  }

export {facesWith, pointsNear, withoutProps}
