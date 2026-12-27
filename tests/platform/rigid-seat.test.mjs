import {Box3, BoxGeometry} from 'three'
import {seatHeld, seatLayer} from '../../src/clothing/rigid-seat.ts'
import assert from 'node:assert/strict'
import {project} from '../../src/clothing/stretch-fit.js'

// The body is a box; a small triangle lies behind its front face by a chosen depth, in metres.
const box = {
    block: 0.0136,
    centre: 0,
    edge: 0.02,
    grid: 1e-5,
    height: 0.5,
    thickness: 0.2,
    wall: 0.1,
    width: 0.3
  },
  corners = new BoxGeometry(box.width, box.height, box.thickness).toNonIndexed().getAttribute('position'),
  depths = {clear: -0.05, deep: 0.06, least: 0.001, under: 0.0004},
  /** @type {(depth: number) => Float32Array} */
  faceAt = depth => {
    const {centre, edge, wall} = box,
      front = wall - depth
    return Float32Array.from([centre, centre, front, edge, centre, front, centre, edge, front])
  },
  freed = -1,
  hull = {triangles: Uint32Array.from({length: corners.count}, (unused, index) => index)},
  overlaps = {
    eighteen: 0.018,
    five: 0.005,
    outside: -0.001,
    sixty: 0.06,
    ten: 0.01,
    twelve: 0.012,
    twentyFour: 0.024,
    two: 0.002
  },
  positions = Float32Array.from(corners.array),
  /** @type {(type: string, depth: number, userData?: object) => Record<'contacts' | 'points', Float32Array> & Record<'tree' | 'userData', object>} */
  seated = (type, depth, userData = {}) => {
    const contacts = new Float32Array(faceAt(depth).length),
      points = faceAt(depth),
      tree = seatLayer({type}, {userData}, {contacts, points, positions, support: hull})
    return {contacts, points, tree, userData}
  },
  skin = seated('projectGarment', depths.clear).tree,
  /** @type {(depth: number) => Float32Array} */
  stretched = depth => {
    const points = faceAt(depth)
    project(skin, points, new Float32Array(points.length))
    return points
  }

// A rigid object is never moved at any overlap, and no body edit can drag one of its vertices.
for (const depth of Object.values(overlaps)) {
  const {contacts, points} = seated('projectProp', depth)
  assert.deepEqual(points, faceAt(depth))
  assert.deepEqual(
    contacts,
    contacts.map(() => freed)
  )
}

// A sunk block keeps its thickness, also when the layer has no contacts.
{
  const bounds = new Box3(),
    points = Float32Array.from([...faceAt(overlaps.ten), ...faceAt(overlaps.ten - box.block)])
  seatLayer({type: 'projectProp'}, {userData: {}}, {points, positions, support: hull})
  bounds.setFromArray(points)
  assert.ok(Math.abs(bounds.max.z - bounds.min.z - box.block) < box.grid)
}

// Other layers are still moved out of the skin exactly as `project` does it, and report nothing.
{
  const {points, userData} = seated('projectShoes', depths.deep)
  assert.deepEqual(points, stretched(depths.deep))
  assert.deepEqual(userData, {})
}

// A pin leaves a rigid object alone and still reseats other layers.
{
  const expected = faceAt(depths.deep),
    pins = new Map([['vertex', 'target']]),
    prop = faceAt(depths.deep),
    shoes = faceAt(depths.deep)
  project(skin, expected)
  seatHeld({type: 'projectProp'}, {drag: false, pins, points: prop, positions, support: hull})
  seatHeld({type: 'projectShoes'}, {drag: false, pins, points: shoes, positions, support: hull})
  assert.deepEqual(prop, faceAt(depths.deep))
  assert.deepEqual(shoes, expected)
  assert.notDeepEqual(shoes, prop)
}

// The status names whole millimetres from 1 mm and is cleared under that.
{
  const {userData} = seated('projectProp', overlaps.eighteen)
  assert.deepEqual(userData, {fitStatus: 'Overlaps body 18 mm'})
  seated('projectProp', depths.least, userData)
  assert.deepEqual(userData, {fitStatus: 'Overlaps body 1 mm'})
  seated('projectProp', depths.under, userData)
  assert.deepEqual(userData, {})
}
