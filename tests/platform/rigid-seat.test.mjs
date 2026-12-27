import {Box3, BoxGeometry, BufferAttribute, BufferGeometry, Group, Mesh} from 'three'
import {overlapStatus, reportOverlap, seatSkin} from '../../src/clothing/rigid-seat.ts'
import assert from 'node:assert/strict'
import {bodyColliders} from '../../src/clothing/cloth-contact.js'
import {project} from '../../src/clothing/stretch-fit.js'
import {supportsTool} from '../../src/clothing/definitions.js'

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
  depths = {deep: 0.06, least: 0.001, under: 0.0004},
  /** @type {(depth: number) => Float32Array} */
  faceAt = depth => {
    const {centre, edge, wall} = box,
      front = wall - depth
    return Float32Array.from([centre, centre, front, edge, centre, front, centre, edge, front])
  },
  frame = {positions: Float32Array.from(corners.array)},
  hull = {triangles: Uint32Array.from({length: corners.count}, (unused, index) => index)},
  // A layer showing a copy of the coordinates, and that copy.
  /** @type {(coords: ArrayLike<number>) => {group: Group, points: Float32Array}} */
  layerOf = coords => {
    const points = Float32Array.from(coords),
      geometry = new BufferGeometry().setAttribute('position', new BufferAttribute(points, 3))
    return {group: new Group().add(new Mesh(geometry)), points}
  },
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
  prop = {type: 'projectProp'},
  shoes = {type: 'projectShoes'}

// The fitting that follows never moves a rigid object, and measuring it does not either.
for (const depth of Object.values(overlaps)) {
  const {group, points} = layerOf(faceAt(depth))
  project(seatSkin(prop, hull, frame), points)
  reportOverlap(prop, group, hull, frame)
  assert.deepEqual(points, faceAt(depth))
}

// A sunk block keeps its thickness.
{
  const bounds = new Box3(),
    {group, points} = layerOf([...faceAt(overlaps.ten), ...faceAt(overlaps.ten - box.block)])
  project(seatSkin(prop, hull, frame), points)
  reportOverlap(prop, group, hull, frame)
  bounds.setFromArray(points)
  assert.ok(Math.abs(bounds.max.z - bounds.min.z - box.block) < box.grid)
}

// Other layers get the body's own skin, are moved out of it and report nothing.
{
  const {group, points} = layerOf(faceAt(depths.deep)),
    tree = seatSkin(shoes, hull, frame)
  assert.partialDeepStrictEqual(bodyColliders(hull, frame), [{tree}])
  project(tree, points)
  reportOverlap(shoes, group, hull, frame)
  assert.notDeepEqual(points, faceAt(depths.deep))
  assert.deepEqual(group.userData, {})
}

// The status names whole millimetres from 1 mm and is cleared under that.
{
  const {group, points} = layerOf(faceAt(overlaps.eighteen))
  reportOverlap(prop, group, hull, frame)
  assert.equal(overlapStatus({group}), 'Overlaps body 18 mm')
  points.set(faceAt(depths.least))
  reportOverlap(prop, group, hull, frame)
  assert.equal(overlapStatus({group}), 'Overlaps body 1 mm')
  points.set(faceAt(depths.under))
  reportOverlap(prop, group, hull, frame)
  assert.deepEqual(group.userData, {})
  assert.equal(overlapStatus({group}), undefined)
}

// A rigid object can be selected, but never pulled or pinned: that would bend it.
assert.deepEqual(
  ['select', 'pull', 'pin'].map(tool => Boolean(supportsTool(prop, tool))),
  [true, false, false]
)
