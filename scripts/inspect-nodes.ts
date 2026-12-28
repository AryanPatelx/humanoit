// Three.js coerces strings and ignores these glTF node rules, so a malformed node would be measured as if valid.
import {z} from 'zod'

const axes = 3,
  lanes = 4,
  rounding = 0.002,
  // A column-major 4x4 matrix is affine when every fourth element spells 0, 0, 0, 1.
  affine = (matrix: readonly number[]): boolean =>
    matrix.filter((_element, at) => at % lanes === axes).join(',') === '0,0,0,1',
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
  transforms = z.array(
    node.refine(
      ({matrix, rotation, scale, translation}: Readonly<Partial<Record<string, unknown>>>) =>
        matrix === undefined || (rotation ?? scale ?? translation) === undefined
    )
  )

export {transforms}
