import {BufferAttribute, BufferGeometry, Vector3} from 'three'
import {MeshBVH} from 'three-mesh-bvh'
import {prepareSurface} from './runtime.js'
import {scanRole} from './regions.js'

/*
 * The scan fit matches template points to the scan only. A template finger inside a longer scan finger, a
 * heel inside a longer foot or a thumb resting on its neighbour is then already "matched", and nothing
 * reports or pulls it to the scan surface it misses. This adds the opposite match for the hands and feet:
 * scan points between `reach` and `farthestMiss` from the template pull the closest template vertex toward them.
 * Lengths are centimetres.
 */
type Fields = Readonly<Record<string, unknown>>
type Call = (...args: readonly unknown[]) => unknown
/** One missed scan point: template vertex, its weight, goal position and unit direction to the scan. */
type Row = readonly [
  vertex: number,
  share: number,
  x: number,
  y: number,
  z: number,
  nx: number,
  ny: number,
  nz: number
]
/** Adds a solver row per missed scan point and returns how many. */
type Cover = (
  positions: unknown,
  normals: unknown,
  compatibility: unknown,
  strength: unknown,
  tolerance: unknown,
  add: unknown
) => number

const axes = 3,
  // Weight of the scan to template match against the template to scan match.
  balance = 2,
  // Farther scan points belong to something else, such as a held object or a plinth.
  farthestMiss = 3,
  none = 0,
  // Nearer scan points count as covered, so a body that already fits keeps its result.
  reach = 0.1,
  // Dense scans are thinned to about the template's own point count.
  sampleLimit = 55_000,
  isCall = (value: unknown): value is Call => typeof value === 'function',
  isFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null,
  numeric = (value: unknown): number => {
    if (typeof value === 'number' && Number.isFinite(value)) {
      return value
    }
    throw new TypeError('Invalid missed scan value.')
  },
  floats = (value: unknown): Float32Array => {
    if (value instanceof Float32Array) {
      return value
    }
    throw new TypeError('Missing missed scan points.')
  },
  indexed = (positions: unknown, triangles: unknown): BufferGeometry => {
    if (triangles instanceof Uint32Array || triangles instanceof Int32Array) {
      return new BufferGeometry()
        .setAttribute('position', new BufferAttribute(floats(positions), axes))
        .setIndex(new BufferAttribute(Uint32Array.from(triangles), 1))
    }
    throw new TypeError('Missing missed scan triangles.')
  },
  // Vertices used by a triangle, thinned evenly.
  samples = (count: number, corners: ArrayLike<number>): number[] => {
    const used = new Uint8Array(count)
    for (let corner = none; corner < corners.length; corner += 1) {
      used[corners[corner] ?? none] = 1
    }
    const ids = [...used.keys()].filter(vertex => used[vertex] === 1),
      stride = Math.ceil(ids.length / sampleLimit)
    return ids.filter((_vertex, order) => order % stride === none)
  },
  matcher = (template: Fields, fit: Fields, weight: Call): Cover => {
    const surface = indexed(new Float32Array(numeric(template.vertexCount) * axes), template.triangles),
      welded: unknown = prepareSurface(fit.target, fit.weld === true, fit.flip === true),
      scan = isFields(welded) ? indexed(welded.positions, welded.triangles) : new BufferGeometry(),
      place = surface.getAttribute('position'),
      source = scan.getAttribute('position'),
      points = samples(source.count, scan.index?.array ?? [])
    scan.computeVertexNormals()
    const corner = new Vector3(),
      facing = scan.getAttribute('normal'),
      goal = new Vector3(),
      hit = {distance: none, faceIndex: none, point: new Vector3()},
      normal = new Vector3(),
      point = new Vector3(),
      pull = new Vector3()
    let tree: MeshBVH | undefined = undefined
    const nearestCorner = (): number => {
      let best = none,
        least = Infinity
      for (let offset = none; offset < axes; offset += 1) {
        const vertex = surface.index?.getX(hit.faceIndex * axes + offset) ?? none,
          distance = corner.fromBufferAttribute(place, vertex).distanceToSquared(hit.point)
        if (distance < least) {
          best = vertex
          least = distance
        }
      }
      return best
    }
    return (positions, normals, compatibility, strength, tolerance, add) => {
      const farthest = Math.min(numeric(tolerance), farthestMiss),
        leastCosine = numeric(compatibility),
        rows: Row[] = [],
        templateNormals = floats(normals)
      if (!isCall(add)) {
        throw new TypeError('Missing scan solver.')
      }
      place.array.set(floats(positions))
      if (tree) {
        tree.refit()
      } else {
        tree = new MeshBVH(surface, {indirect: true})
      }
      let total = none
      for (const id of points) {
        // The limit passed here only prunes boxes, so a farther hit can still come back.
        if (
          tree.closestPointToPoint(point.fromBufferAttribute(source, id), hit, none, farthest) &&
          hit.distance <= farthest
        ) {
          const vertex = nearestCorner(),
            share = numeric(weight(vertex))
          total += share
          if (
            share > none &&
            hit.distance > reach &&
            normal.fromArray(templateNormals, vertex * axes).dot(corner.fromBufferAttribute(facing, id)) >=
              leastCosine
          ) {
            pull.subVectors(point, hit.point)
            goal.fromBufferAttribute(place, vertex).add(pull)
            pull.normalize()
            rows.push([vertex, share, goal.x, goal.y, goal.z, pull.x, pull.y, pull.z])
          }
        }
      }
      const scale = (balance * numeric(strength)) / total
      for (const [vertex, share, x, y, z, nx, ny, nz] of rows) {
        add(vertex, x, y, z, scale * share, nx, ny, nz)
      }
      return rows.length
    }
  },
  /**
   * Prepare the scan to template match for one solver stage.
   * @param {unknown} template - Template body with vertexCount and triangles.
   * @param {unknown} fit - Prepared fit with the target surface, weld and flip.
   * @param {unknown} weight - Influence of the stage on a template vertex.
   * @param {unknown} names - Region mask names.
   * @param {unknown} mask - Region mask of the stage; only the hands and feet or digits stage adds rows.
   * @returns {Cover} The match, to call once per solver iteration.
   */
  missedScan = (template: unknown, fit: unknown, weight: unknown, names: unknown, mask: unknown): Cover => {
    const name: unknown = Array.isArray(names) ? names[numeric(mask)] : undefined
    // A separate head scan uses the fingers and toes mask in this stage.
    const role: unknown = typeof name === 'string' ? scanRole(name) : undefined
    if (role !== 'handsAndFeet' && role !== 'digits') {
      return () => none
    }
    if (isFields(template) && isFields(fit) && isCall(weight)) {
      return matcher(template, fit, weight)
    }
    throw new TypeError('Missing missed scan input.')
  }

export {missedScan}
