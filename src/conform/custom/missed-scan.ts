import {BufferAttribute, BufferGeometry, Vector3} from 'three'
import {MeshBVH} from 'three-mesh-bvh'
import {prepareSurface} from './runtime.js'
import {scanRole} from './regions.js'

/*
 * The scan fit matches template points to the scan only. A template finger inside a longer scan finger, a
 * heel inside a longer foot or a thumb resting on its neighbour is then already "matched", and nothing
 * reports or pulls it to the scan surface it misses. This adds the opposite match for the hands and feet:
 * scan points between `reach` and `farthestMiss` from the template pull the closest template vertex toward them.
 * Toes are so close together that the closest one is often a neighbour. When a foot starts more than about a
 * toe's width beside the scan's, its toes are matched from where they would be with both feet lined up.
 * A foot without a clean outline in the scan, as on a plinth or a floor, gets no opposite match.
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

/** One template foot: its vertices, leg and toe influence on each vertex and the parts that give its direction. */
type Foot = Readonly<{
  big: readonly number[]
  heel: readonly number[]
  leg: ArrayLike<number>
  little: readonly number[]
  toe: ArrayLike<number>
  vertices: readonly number[]
}>
/** Extent of the front of a foot: from the big toe's side to the little toe's side, and its tip. */
type Extent = Readonly<{inner: number; outer: number; tip: number}>
/** A point seen from the foot: toward the little toe, and ahead of where its front starts. */
type Spot = Readonly<{ahead: number; beside: number}>

const axes = 3,
  // Weight of the scan to template match against the template to scan match.
  balance = 7,
  // Farther scan points belong to something else, such as a held object or a plinth.
  farthestMiss = 3,
  // Scan points this near a foot give the scan foot's outline.
  footSearch = 6,
  // The front of a foot starts here, from the middle of the heel and arch to the middle of the outer toes.
  frontStart = 0.75,
  // A scan foot this much narrower or wider than the template's front is not a clean outline.
  leastRatio = 0.7,
  mostRatio = 1.4,
  // The large heel and sole drag the small toes off their place, so they pull less and the toes more.
  soleBalance = 2,
  toeBalance = 10,
  // A toe's width.
  misplacedBy = 1.5,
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
  isList = (value: unknown): value is ArrayLike<number> => Array.isArray(value) || ArrayBuffer.isView(value),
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
  // The template's feet by bone influence; none for a template without bones.
  feetOf = (template: Fields): Foot[] => {
    const {jointIds, jointNames, offsets, vertexCount, weights} = template
    if (!Array.isArray(jointNames) || !isList(offsets) || !isList(jointIds) || !isList(weights)) {
      return []
    }
    const names = jointNames.map(String)
    return ['l', 'r']
      .map((side): Foot => {
        const share = (bones: string): number[] => {
            const pattern = new RegExp(`^(?:${bones})_(?:\\d+_)?${side}$`, 'u'),
              chosen = names.map(name => pattern.test(name))
            return Array.from({length: numeric(vertexCount)}, (_value, vertex) => {
              let sum = none
              for (let at = offsets[vertex] ?? none; at < (offsets[vertex + 1] ?? none); at += 1) {
                sum += chosen[jointIds[at] ?? none] ? (weights[at] ?? none) : none
              }
              return sum
            })
          },
          most = (bones: string): number[] =>
            share(bones).flatMap((sum, vertex) => (sum > 0.5 ? [vertex] : []))
        return {
          big: most('bigtoe'),
          heel: most('foot'),
          leg: share('(?:calf|ankle)[^ ]*|foot|ball|[a-z]+toe'),
          little: most('littletoe'),
          toe: share('[a-z]+toe'),
          vertices: most('foot|ball|[a-z]+toe')
        }
      })
      .filter(({big, heel, little}) => big.length > none && heel.length > none && little.length > none)
  },
  outline = (spots: readonly Spot[]): Extent => {
    let inner = Infinity,
      outer = -Infinity,
      tip = none
    for (const {ahead, beside} of spots) {
      if (ahead >= none) {
        inner = Math.min(inner, beside)
        outer = Math.max(outer, beside)
        tip = Math.max(tip, ahead)
      }
    }
    return {inner, outer, tip}
  },
  middle = (positions: ArrayLike<number>, ids: readonly number[]): Vector3 => {
    const point = new Vector3(),
      sum = new Vector3()
    for (const id of ids) {
      sum.add(point.fromArray(positions, id * axes))
    }
    return sum.divideScalar(ids.length)
  },
  matcher = (template: Fields, fit: Fields, weight: Call): Cover => {
    const surface = indexed(new Float32Array(numeric(template.vertexCount) * axes), template.triangles),
      welded: unknown = prepareSurface(fit.target, fit.weld === true, fit.flip === true),
      scan = isFields(welded) ? indexed(welded.positions, welded.triangles) : new BufferGeometry(),
      place = surface.getAttribute('position'),
      source = scan.getAttribute('position'),
      points = samples(source.count, scan.index?.array ?? [])
    scan.computeVertexNormals()
    const actual = new Vector3(),
      corner = new Vector3(),
      facing = scan.getAttribute('normal'),
      feet = feetOf(template),
      goal = new Vector3(),
      hit = {distance: none, faceIndex: none, point: new Vector3()},
      misplaced = new Map<Foot, boolean>(),
      normal = new Vector3(),
      point = new Vector3(),
      pull = new Vector3(),
      strengths = new Float32Array(place.count).fill(balance)
    for (const {leg, toe} of feet) {
      for (const vertex of strengths.keys()) {
        if ((leg[vertex] ?? none) > none) {
          strengths[vertex] = soleBalance + (toeBalance - soleBalance) * (toe[vertex] ?? none)
        }
      }
    }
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
    /*
     * Move the toes of a misplaced foot to where they would be with the front of both feet lined up. The first
     * call settles whether the foot is misplaced.
     */
    const lineUp = (
      foot: Foot,
      data: ArrayLike<number>,
      isMatch: (id: number, vertex: number) => boolean
    ): void => {
      const big = middle(data, foot.big),
        little = middle(data, foot.little),
        heel = middle(data, foot.heel),
        forward = big.clone().lerp(little, 0.5).sub(heel),
        start = heel.addScaledVector(forward, frontStart).dot(forward.normalize()),
        across = little.sub(big)
      across.addScaledVector(forward, -across.dot(forward)).normalize()
      const members = new Set(foot.vertices),
        spot = (): Spot => ({ahead: point.dot(forward) - start, beside: point.dot(across)}),
        seen: Spot[] = []
      for (const id of points) {
        if (
          tree?.closestPointToPoint(point.fromBufferAttribute(source, id), hit, none, footSearch) &&
          hit.distance <= footSearch
        ) {
          const vertex = nearestCorner()
          if (members.has(vertex) && isMatch(id, vertex)) {
            seen.push(spot())
          }
        }
      }
      const other = outline(seen),
        own = outline(
          foot.vertices.map(vertex => {
            point.fromArray(data, vertex * axes)
            return spot()
          })
        ),
        longer = other.tip / own.tip,
        wider = (other.outer - other.inner) / (own.outer - own.inner)
      if (!misplaced.has(foot)) {
        misplaced.set(foot, Math.abs(other.inner - own.inner + other.outer - own.outer) / 2 > misplacedBy)
      }
      if (!(Math.min(longer, wider) > leastRatio && Math.max(longer, wider) < mostRatio)) {
        misplaced.set(foot, false)
        for (const vertex of strengths.keys()) {
          if ((foot.leg[vertex] ?? none) > none) {
            strengths[vertex] = none
          }
        }
      } else if (misplaced.get(foot) === true) {
        for (const vertex of foot.vertices) {
          const share = foot.toe[vertex] ?? none
          point.fromArray(data, vertex * axes)
          const {ahead, beside} = spot()
          point
            .addScaledVector(across, share * (other.inner + wider * (beside - own.inner) - beside))
            .addScaledVector(forward, share * (longer - 1) * Math.max(none, ahead))
          place.setXYZ(vertex, point.x, point.y, point.z)
        }
        tree?.refit()
      }
    }
    return (positions, normals, compatibility, strength, tolerance, add) => {
      const farthest = Math.min(numeric(tolerance), farthestMiss),
        leastCosine = numeric(compatibility),
        rows: Row[] = [],
        data = floats(positions),
        templateNormals = floats(normals),
        isMatch = (id: number, vertex: number): boolean =>
          normal.fromArray(templateNormals, vertex * axes).dot(corner.fromBufferAttribute(facing, id)) >=
          leastCosine
      if (!isCall(add)) {
        throw new TypeError('Missing scan solver.')
      }
      place.array.set(data)
      if (tree) {
        tree.refit()
      } else {
        tree = new MeshBVH(surface, {indirect: true})
      }
      for (const foot of feet) {
        if (misplaced.get(foot) !== false) {
          lineUp(foot, data, isMatch)
        }
      }
      let total = none
      for (const id of points) {
        // The limit passed here only prunes boxes, so a farther hit can still come back.
        if (
          tree.closestPointToPoint(point.fromBufferAttribute(source, id), hit, none, farthest) &&
          hit.distance <= farthest
        ) {
          const vertex = nearestCorner(),
            influence = numeric(weight(vertex)),
            share = influence * (strengths[vertex] ?? none)
          total += influence
          goal.fromBufferAttribute(place, vertex).add(point).sub(hit.point)
          pull.subVectors(goal, actual.fromArray(data, vertex * axes))
          if (share > none && pull.length() > reach && isMatch(id, vertex)) {
            pull.normalize()
            rows.push([vertex, share, goal.x, goal.y, goal.z, pull.x, pull.y, pull.z])
          }
        }
      }
      const scale = numeric(strength) / total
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
