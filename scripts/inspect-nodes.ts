// Three.js coerces strings and ignores these glTF node rules, so a malformed node would be measured as if valid.
import {z} from 'zod'

const axes = 3,
  // The inspector's node cap, applied first so an oversized file is not checked node by node.
  cap = 10_000,
  lanes = 4,
  // The Khronos glTF validator's unit-length tolerance, so rounded exports it accepts are accepted here.
  rounding = 0.00769,
  // A column-major 4x4 matrix is affine when every fourth element spells 0, 0, 0, 1.
  affine = (matrix: readonly number[]): boolean =>
    // Single precision, because an inverted matrix can end in 0.9999999999999999.
    matrix
      .filter((_element, at) => at % lanes === axes)
      .map(element => Math.fround(element))
      .join(',') === '0,0,0,1',
  unit = (rotation: readonly number[]): boolean => Math.abs(Math.hypot(...rotation) - 1) <= rounding,
  vector = (size: number): z.ZodArray<z.ZodNumber> => z.array(z.number()).length(size),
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
          ({matrix, rotation, scale, translation}: Readonly<Partial<Record<string, unknown>>>) =>
            matrix === undefined || (rotation ?? scale ?? translation) === undefined
        )
      )
    )

export {transforms}
