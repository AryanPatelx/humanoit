import {PerspectiveCamera, Vector3} from 'three'
import {explodeOffsets, fitDistance, frameAll} from '../../scripts/fit/part-layout.ts'

/** @type {(label: string, passed: boolean) => void} */
const verify = (label, passed) => {
  if (!passed) {
    throw new Error(label)
  }
}
// Overlapping parts far from the origin, two of them identical.
const box = {max: {x: 51, y: 1, z: 2}, min: {x: 50, y: 0, z: 0}}
const parts = [box, box, {max: {x: 50.5, y: 3, z: 1}, min: {x: 50, y: 0, z: 0}}]
const {center, radius} = frameAll(parts)
for (const {max, min} of parts) {
  for (const corner of [max, min]) {
    const reach = Math.hypot(corner.x - center.x, corner.y - center.y, corner.z - center.z)
    verify('every corner is framed', reach <= radius + 1e-9)
  }
}

verify(
  'assembled is exactly zero',
  explodeOffsets(parts, 0).every(({x, y, z}) => [x, y, z].every(value => Object.is(value, 0)))
)
// Exploded parts stay inside the sphere that frames them.
for (const amount of [0.5, 1]) {
  const offsets = explodeOffsets(parts, amount),
    ball = frameAll(parts, offsets)
  for (const [slot, {x, y, z}] of offsets.entries()) {
    const {max, min} = parts.at(slot) ?? box
    for (const corner of [max, min]) {
      const {center: middle} = ball,
        reach = Math.hypot(corner.x + x - middle.x, corner.y + y - middle.y, corner.z + z - middle.z)
      verify('every moved corner is framed', reach <= ball.radius + 1e-9)
    }
  }
}
// The grid is in the XY plane, so two exploded parts must be apart across or up.
const spans = []
for (const [slot, {x, y}] of explodeOffsets(parts, 1).entries()) {
  const {max, min} = parts.at(slot) ?? box
  spans.push({bottom: min.y + y, left: min.x + x, right: max.x + x, top: max.y + y})
}
for (const [slot, one] of spans.entries()) {
  for (const two of spans.slice(slot + 1)) {
    const across = one.right < two.left || two.right < one.left
    verify('exploded parts do not overlap', across || one.top < two.bottom || two.top < one.bottom)
  }
}

// A real camera at that distance keeps a unit sphere on screen, in portrait, square and landscape.
for (const aspect of [0.5, 1, 2]) {
  const camera = new PerspectiveCamera(38, aspect)
  camera.position.z = fitDistance(1, camera)
  camera.updateMatrixWorld()
  // Silhouette points are where a line from the camera touches the sphere.
  const depth = 1 / camera.position.z,
    rim = Math.sqrt(1 - depth * depth)
  for (const [x, y] of [
    [rim, 0],
    [0, rim],
    [-rim, 0],
    [0, -rim]
  ]) {
    const seen = new Vector3(x, y, depth).project(camera)
    verify('the sphere fits both screen axes', Math.abs(seen.x) <= 1 && Math.abs(seen.y) <= 1)
  }
}
