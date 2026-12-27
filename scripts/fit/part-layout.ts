// Camera maths of the part preview. No DOM and no WebGL, so Node can test it.
import {Box3, MathUtils, Sphere, Vector3} from 'three'

type Point = Readonly<{x: number; y: number; z: number}>
/** World-space bounds in metres. */
type Bounds = Readonly<{max: Point; min: Point}>
type Lens = Readonly<{aspect: number; fov: number}>
type Ball = Readonly<{center: Point; radius: number}>

const half = 0.5,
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
   * @param {readonly Bounds[]} parts - Bounds of every part.
   * @returns {Ball} Sphere around all parts, selected or not.
   */
  frameAll = (parts: readonly Bounds[]): Ball => {
    const whole = new Box3()
    for (const {max, min} of parts) {
      whole.expandByPoint(new Vector3(min.x, min.y, min.z))
      whole.expandByPoint(new Vector3(max.x, max.y, max.z))
    }
    return whole.getBoundingSphere(new Sphere())
  }

export {fitDistance, frameAll}
