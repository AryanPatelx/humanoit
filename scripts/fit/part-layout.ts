// Camera and explode maths of the part preview. No DOM and no WebGL, so Node can test it.
import {Box3, MathUtils, Sphere, Vector3} from 'three'

type Point = Readonly<{x: number; y: number; z: number}>
/** World-space bounds in metres. */
type Bounds = Readonly<{max: Point; min: Point}>
type Lens = Readonly<{aspect: number; fov: number}>
type Ball = Readonly<{center: Point; radius: number}>

const gap = 1.1,
  half = 0.5,
  margin = 1.05,
  smallest = 1e-6,
  /**
   * A sphere looks the same from every direction, so one distance frames the assembly for any orbit.
   * @param {number} radius - Bounding sphere radius in metres.
   * @param {Lens} lens - Vertical field of view in degrees and width divided by height.
   * @returns {number} Distance from the sphere centre at which it fits both screen axes.
   */
  fitDistance = (radius: number, {aspect, fov}: Lens): number => {
    const vertical = MathUtils.degToRad(fov) * half,
      narrow = Math.min(vertical, Math.atan(Math.tan(vertical) * aspect))
    return (margin * Math.max(radius, smallest)) / Math.sin(narrow)
  },
  /**
   * @param {readonly Bounds[]} parts - Assembled bounds of every part.
   * @param {readonly Point[]} [offsets] - Current world offset of each part.
   * @returns {Ball} Sphere around all parts, selected or not, at those offsets.
   */
  frameAll = (parts: readonly Bounds[], offsets: readonly Point[] = []): Ball => {
    const whole = new Box3()
    for (const [slot, {max, min}] of parts.entries()) {
      const {x, y, z} = offsets[slot] ?? {x: 0, y: 0, z: 0}
      whole.expandByPoint(new Vector3(min.x + x, min.y + y, min.z + z))
      whole.expandByPoint(new Vector3(max.x + x, max.y + y, max.z + z))
    }
    return whole.getBoundingSphere(new Sphere())
  },
  /**
   * @param {readonly Bounds[]} parts - Assembled bounds of every part.
   * @param {number} amount - 0 is assembled and gives exact zeros, 1 is fully exploded.
   * @returns {Point[]} World offsets that place the parts on a grid facing +Z without overlap.
   */
  explodeOffsets = (parts: readonly Bounds[], amount: number): Point[] => {
    const columns = Math.ceil(Math.sqrt(parts.length)),
      middle = frameAll(parts).center,
      pitch =
        gap * Math.max(...parts.map(({max, min}) => Math.hypot(max.x - min.x, max.y - min.y, max.z - min.z))),
      rows = Math.ceil(parts.length / columns)
    // Adding zero turns -0 into 0, so a reset is exact.
    return parts.map(({max, min}, slot) => ({
      x: amount * (middle.x + pitch * ((slot % columns) - (columns - 1) * half) - (min.x + max.x) * half) + 0,
      y:
        amount *
          (middle.y + pitch * ((rows - 1) * half - Math.floor(slot / columns)) - (min.y + max.y) * half) +
        0,
      z: amount * (middle.z - (min.z + max.z) * half) + 0
    }))
  }

export {explodeOffsets, fitDistance, frameAll}
