import {addGarment, createWardrobe} from '../../src/clothing/wardrobe.js'
import {checkWardrobeSize} from '../../src/clothing/wardrobe-size.js'
import {packetMesh} from '../../src/clothing/project-parts.ts'
import {z} from 'zod'

type Point = readonly [number, number, number]
interface Piece {
  readonly indices: readonly number[]
  readonly positions: readonly number[]
  readonly region: string
}
interface Edge {
  readonly ends: readonly [string, string]
  readonly key: string
  /** Triangles that walk the edge from the first end to the second, and back. */
  readonly uses: readonly [number, number]
}
// Joint is the command's joint or garment argument.
type Packets = Readonly<{joint: string; original?: unknown; part: unknown; rest: unknown}>

// Millimetres. The same distance as the garment seam weld in src/clothing/leg-bind.js.
const digits = 3,
  geometry = z.object({
    parts: z.array(
      z.looseObject({indices: z.array(z.number()), positions: z.array(z.number()), region: z.string()})
    )
  }),
  lanes = {last: 2, triangle: 3, xyz: 3},
  piecesOf = (mesh: unknown): readonly Piece[] => geometry.parse(mesh).parts,
  place = (point: string): Point => {
    const [x = 0, y = 0, depth = 0] = point.split(' ').map(Number)
    return [x, y, depth]
  },
  pointOf = (positions: readonly number[], vertex: number): string =>
    positions.slice(vertex * lanes.xyz, (vertex + 1) * lanes.xyz).join(' '),
  sides = 2,
  tolerance = 0.01,
  total = ({uses: [along, against]}: Edge): number => along + against,
  /**
   * List edges by position, because UV seams and regions repeat vertices.
   * @param {readonly Piece[]} pieces - Native mesh parts.
   * @returns {readonly Edge[]} Each edge once.
   */
  edgesOf = (pieces: readonly Piece[]): readonly Edge[] => {
    const edges = new Map<string, Edge>()
    for (const {indices, positions} of pieces) {
      const corners = indices.map(vertex => pointOf(positions, vertex))
      for (const [corner, from] of corners.entries()) {
        const turn = corner % lanes.triangle === lanes.last ? -lanes.last : 1,
          to = corners[corner + turn] ?? from,
          ends = from < to ? ([from, to] as const) : ([to, from] as const),
          key = ends.join('|'),
          [along, against] = edges.get(key)?.uses ?? [0, 0]
        edges.set(key, {ends, key, uses: from < to ? [along + 1, against] : [along, against + 1]})
      }
    }
    return [...edges.values()]
  },
  rimOf = (edges: readonly Edge[]): readonly Edge[] => edges.filter(edge => total(edge) === 1),
  pointsOf = (rim: readonly Edge[]): readonly string[] => [...new Set(rim.flatMap(({ends}) => ends))],
  // ponytail: compares every pair of open points. Add a grid if cuts reach tens of thousands of points.
  nearest = (point: string, others: readonly string[]): Readonly<{distance: number; other: string}> => {
    const [x, y, depth] = place(point)
    let best = {distance: Infinity, other: point}
    for (const other of others) {
      const [ox, oy, oz] = place(other),
        distance = Math.hypot(ox - x, oy - y, oz - depth)
      if (distance < best.distance) {
        best = {distance, other}
      }
    }
    return best
  },
  /**
   * Put a rebuilt part back beside its remainder in one native packet. Nothing is filled or stretched.
   * @param {Packets} packets - Joint or garment, parsed remainder and rebuilt part, and the exported part
   *   before its rebuild when the surface has openings of its own.
   * @param {string} label - Name of the joined layer.
   * @returns {object} Serialized one-item wardrobe and the number of edges that stay open.
   */
  joinParts = (
    {joint, original, part, rest}: Packets,
    label: string
  ): Readonly<{bytes: Uint8Array; openEdges: number}> => {
    const added = packetMesh(part),
      kept = packetMesh(rest),
      addedPieces = piecesOf(added.geometry),
      keptPieces = piecesOf(kept.geometry),
      names = new Set(keptPieces.map(({region}) => region)),
      rim = rimOf(edgesOf(keptPieces)),
      rimKeys = new Set(rim.map(({key}) => key)),
      rimPoints = pointsOf(rim),
      snapped = new Map<string, Point>()
    if (
      kept.type !== added.type ||
      kept.geometry.anchor !== added.geometry.anchor ||
      JSON.stringify(kept.regions.whole.fit) !== JSON.stringify(added.regions.whole.fit)
    ) {
      throw new Error('Join two packets with the same mesh type, joint and rigid fit.')
    }
    if (joint !== (kept.type === 'projectGarment' ? 'garment' : kept.geometry.anchor)) {
      throw new Error("The joint or garment argument does not match the packets. Give the remainder's own.")
    }
    if (addedPieces.some(({region}) => names.has(region))) {
      throw new Error('Both packets use the same region name. Rename the region of the rebuilt part.')
    }
    for (const point of pointsOf(rimOf(edgesOf(addedPieces)))) {
      const {distance, other} = nearest(point, rimPoints)
      if (distance <= tolerance) {
        snapped.set(point, place(other))
      }
    }
    const moved = addedPieces.map(piece =>
        Object.assign(globalThis.structuredClone(piece), {
          positions: Array.from({length: piece.positions.length / lanes.xyz}, (_value, vertex) => {
            const point = pointOf(piece.positions, vertex)
            return snapped.get(point) ?? place(point)
          }).flat()
        })
      ),
      cut = original === undefined ? rim : rimOf(edgesOf(piecesOf(packetMesh(original).geometry))),
      cutKeys = new Set(cut.map(({key}) => key).filter(key => rimKeys.has(key))),
      joined = edgesOf([...keptPieces, ...moved]),
      left = rimOf(joined),
      unmatched = left.filter(({key}) => cutKeys.has(key) || original === undefined)
    if (cutKeys.size === 0) {
      throw new Error(
        original === undefined
          ? 'The remainder has no open edge to join.'
          : 'The remainder and the original part share no open edge. Use both sides of one mask.'
      )
    }
    if (unmatched.length > 0) {
      const partPoints = pointsOf(rimOf(edgesOf(moved))),
        remaining = unmatched.filter(({key}) => rimKeys.has(key)).length,
        distances = unmatched.flatMap(({ends, key}) =>
          ends.map(end => nearest(end, rimKeys.has(key) ? partPoints : rimPoints).distance)
        ),
        // A closed part has no open point to measure to.
        gap =
          partPoints.length === 0
            ? 'The rebuilt part has no open edge.'
            : `Largest distance: ${Math.max(...distances).toFixed(digits)} mm.`
      throw new Error(
        `The boundaries do not match within ${String(tolerance)} mm. Unmatched edges: ${String(remaining)} in the remainder, ${String(unmatched.length - remaining)} in the part. ${gap}`
      )
    }
    if (joined.some(edge => total(edge) > sides)) {
      throw new Error('More than two triangles would share an edge. The joined mesh is not manifold.')
    }
    // Both uses of a seam edge in one direction means the two sides face opposite ways.
    if (joined.some(edge => rimKeys.has(edge.key) && edge.uses.includes(sides))) {
      throw new Error('The rebuilt part faces the other way. Flip its triangles and export it again.')
    }
    const wardrobe = createWardrobe()
    addGarment(
      wardrobe,
      kept.type,
      Object.assign(globalThis.structuredClone(kept), {
        geometry: Object.assign(globalThis.structuredClone(kept.geometry), {
          parts: [...keptPieces, ...moved]
        }),
        // A new layer. The native constructor assigns the ID.
        id: '',
        name: label,
        regions: Object.assign(globalThis.structuredClone(added.regions), kept.regions)
      })
    )
    return {bytes: checkWardrobeSize(wardrobe).bytes, openEdges: left.length}
  }

export {joinParts}
