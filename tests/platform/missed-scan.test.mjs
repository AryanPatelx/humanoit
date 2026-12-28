import {missedScan} from '../../src/conform/custom/missed-scan.ts'

/*
 * A finger is a closed tube along x, in centimetres. The short template lies inside the longer scan, as in
 * a fit that stops before the fingertip.
 */
const digit = {around: 12, length: 6, longer: 7.5, radius: 0.8, rings: 24, wide: 6},
  /** @type {(length: number, radius: number, shift?: number) => {positions: Float32Array, triangles: Uint32Array}} */
  tube = (length, radius, shift = 0) => {
    const {around, rings} = digit,
      positions = [0, shift, 0, length, shift, 0],
      triangles = []
    for (let ring = 0; ring <= rings; ring += 1) {
      for (let step = 0; step < around; step += 1) {
        const angle = (2 * Math.PI * step) / around
        positions.push((length * ring) / rings, shift + radius * Math.cos(angle), radius * Math.sin(angle))
      }
    }
    for (let step = 0; step < around; step += 1) {
      const last = 2 + rings * around,
        next = (step + 1) % around
      triangles.push(0, 2 + next, 2 + step, 1, last + step, last + next)
      for (let ring = 0; ring < rings; ring += 1) {
        const low = 2 + ring * around,
          high = low + around
        triangles.push(low + step, low + next, high + step, low + next, high + next, high + step)
      }
    }
    return {positions: Float32Array.from(positions), triangles: Uint32Array.from(triangles)}
  },
  template = tube(digit.length, digit.radius),
  // Outward vertex normals of a tube, close enough at the caps.
  normals = Float32Array.from(template.positions.length === 0 ? [] : template.positions, (value, index) => {
    const vertex = Math.floor(index / 3),
      axis = index % 3
    if (vertex < 2) {
      return axis === 0 ? 2 * vertex - 1 : 0
    }
    return axis === 0 ? 0 : value / digit.radius
  }),
  names = ['body_only', 'hands_feet', 'toes_fingers'],
  /** @type {(target: unknown, mask?: number, weight?: number) => readonly (readonly number[])[]} */
  rowsFor = (target, mask = 1, weight = 1) => {
    /** @type {number[][]} */
    const rows = [],
      body = {triangles: template.triangles, vertexCount: template.positions.length / 3},
      cover = missedScan(body, {flip: false, target, weld: true}, () => weight, names, mask)
    cover(template.positions, normals, 0.4, 150, 15, (/** @type {readonly number[]} */ ...row) => {
      rows.push([...row])
    })
    return rows
  },
  /** @type {(passed: boolean, message: string) => void} */
  check = (passed, message) => {
    if (!passed) {
      throw new Error(message)
    }
  }

// The missed tip pulls the end of the template outward along the finger.
{
  const rows = rowsFor(tube(digit.longer, digit.radius)),
    tips = rows.filter(([, x = 0, , , , nx = 0]) => x > digit.length + 0.3 && nx > 0.9)
  check(tips.length > 0, 'A scan fingertip beyond the template must pull it outward.')
  check(
    rows.every(([vertex = 0]) => (template.positions[3 * vertex] ?? 0) > digit.length - 0.5),
    'The covered part of the finger must stay alone.'
  )
}

// The same surface, or one closer than 1 mm, adds nothing: a body that already fits keeps its result.
check(rowsFor(template).length === 0, 'A covered scan must add no rows.')
check(
  rowsFor(tube(digit.length + 0.05, digit.radius)).length === 0,
  'A half millimetre miss must add no rows.'
)

// Other stages, points without influence and far objects add nothing.
check(rowsFor(tube(digit.longer, digit.radius), 0).length === 0, 'Only hands and feet are matched back.')
check(rowsFor(tube(digit.longer, digit.radius), -1).length === 0, 'A stage without a region is unchanged.')
check(rowsFor(tube(digit.longer, digit.radius), 1, 0).length === 0, 'Weightless points must stay alone.')
check(rowsFor(tube(digit.length, digit.radius, digit.wide)).length === 0, 'A distant object must be ignored.')

// A separate head scan runs the hands and feet stage under the fingers and toes mask.
check(rowsFor(tube(digit.longer, digit.radius), 2).length > 0, 'Fingers and toes must be matched.')
/*
 * One slanted triangle: its bounding box holds the scan points although the surface is farther away, so
 * only the distance check keeps them out.
 */
const slope = Math.SQRT1_2,
  slanted = {
    normals: Float32Array.of(slope, -slope, 0, slope, -slope, 0, slope, -slope, 0),
    positions: Float32Array.of(0, 0, 0, 10, 10, 0, 0, 0, 10),
    triangles: Uint32Array.of(0, 1, 2)
  },
  /** @type {(miss: number) => number} */
  rowsAt = miss => {
    const off = miss * slope,
      target = {
        positions: Float32Array.of(5 + off, 5 - off, 3, 6 + off, 6 - off, 3, 5 + off, 5 - off, 4),
        triangles: Uint32Array.of(0, 1, 2)
      },
      body = {triangles: slanted.triangles, vertexCount: 3},
      cover = missedScan(body, {flip: false, target, weld: true}, () => 1, names, 1)
    let rows = 0
    cover(slanted.positions, slanted.normals, 0.4, 150, 15, () => {
      rows += 1
    })
    return rows
  }
check(rowsAt(2.9) > 0, 'A miss within the limit must be matched.')
check(rowsAt(3.1) === 0, 'A miss past the limit adds nothing.')
