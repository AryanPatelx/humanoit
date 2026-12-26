import {z} from 'zod'

const coordinate=z.number().min(-1e6).max(1e6)
const xyz=z.tuple([coordinate,coordinate,coordinate])
export const geometryQuery=z.strictObject({
  offset:z.int().min(0).max(100000).optional(),
  id:z.string().min(1).max(256).optional(),
  vertices:z.array(z.int().min(0).max(1500000)).max(8).optional(),
  point:xyz.optional(),
  region:z.tuple([xyz,xyz]).optional()
})
