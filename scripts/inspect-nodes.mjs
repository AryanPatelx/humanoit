// Three.js coerces strings and ignores these glTF node rules, so a malformed node would be measured as if valid.
import {z} from 'zod'

const axes = 3,
  // The inspector's node cap, applied first so an oversized file is not checked node by node.
  cap = 10_000,
  lanes = 4,
  // The Khronos glTF validator's unit-length tolerance, so rounded exports it accepts are accepted here.
  rounding = 0.00769,
  // A column-major 4x4 matrix is affine when every fourth element spells 0, 0, 0, 1.
  /** @param {readonly number[]} matrix - Node matrix.
   * @returns {boolean} Whether it is affine. */
  affine = matrix =>
    // Single precision, because an inverted matrix can end in 0.9999999999999999.
    matrix
      .filter((_element, at) => at % lanes === axes)
      .map(element => Math.fround(element))
      .join(',') === '0,0,0,1',
  /** @param {readonly number[]} rotation - Node quaternion.
   * @returns {boolean} Whether it has unit length. */
  unit = rotation => Math.abs(Math.hypot(...rotation) - 1) <= rounding,
  /** @param {number} size - Component count.
   * @returns {z.ZodArray<z.ZodNumber>} That many finite numbers. */
  vector = size => z.array(z.number()).length(size),
  node = z
    .object({
      matrix: vector(lanes * lanes)
        .refine(affine)
        .optional(),
      rotation: vector(lanes).refine(unit).optional(),
      scale: vector(axes).optional(),
      translation: vector(axes).optional()
    })
    .readonly(),
  transforms = z
    .array(z.unknown())
    .max(cap)
    .pipe(
      z.array(
        node.refine(
          /** @param {Readonly<Partial<Record<string,unknown>>>} parts - Parsed transform fields. */
          ({matrix, rotation, scale, translation}) =>
            matrix === undefined || (rotation ?? scale ?? translation) === undefined
        )
      )
    )

export {transforms}
