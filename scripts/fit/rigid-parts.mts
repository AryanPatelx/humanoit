import {addGarment, createWardrobe} from '../../src/clothing/wardrobe.js'
import {budget, readStaticPart} from './part-source.ts'
import {readFile, stat, writeFile} from 'node:fs/promises'
import {Color} from 'three'
import {checkWardrobeSize} from '../../src/clothing/wardrobe-size.js'
import {evidenceFolder} from '../trial-review.mjs'
import path from 'node:path'
import {z} from 'zod'

type Numbers = Readonly<ArrayLike<number>>
// A readonly view of StaticPart: the readonly parameter rule rejects its typed arrays.
interface Surface {
  readonly material: Readonly<{
    color: Readonly<[number, number, number]>
    metalness: number
    roughness: number
  }>
  readonly positions: Numbers
  readonly reflected: boolean
  readonly triangles: Readonly<Iterable<number>>
  readonly uv?: Numbers
}
type Choice = Readonly<{id: string; joint: string; label: string; partId: string}>

// The native reader silently truncates longer labels. Packets use millimetres and UV thousandths.
const bounds = {arguments: 2, label: 80, thousand: 1000},
  checkout = path.join(import.meta.dirname, '../..'),
  command = z.tuple(
    [
      z.string(),
      z.string(),
      z.string(),
      z.string(),
      // The native reader counts UTF-16 units, which zod's max() does not.
      z
        .string()
        .trim()
        .min(1, 'Give a label.')
        .refine(text => text.length <= bounds.label, 'Use a label up to 80 characters.'),
      z.string().endsWith('.garment.json', 'Name the output *.garment.json.')
    ],
    'Use: source.glb COMPONENT_ID PART_ID joint|garment "Label" new.garment.json'
  ),
  fileSize = z.object({
    size: z.number().max(budget.bytes, 'Use a GLB up to 128 MiB. The file was not read.')
  }),
  lanes = {lastTwo: 2, triangle: 3, uv: 2, xyz: 3},
  /**
   * @param {Surface} surface - World surface in metres.
   * @param {string} region - Native region name.
   * @returns {object} Native mesh part holding only the drawn vertices, in first-use order.
   */
  nativePart = (
    {positions, reflected, triangles, uv}: Surface,
    region: string
  ): {indices: number[]; positions: number[]; region: string; uv?: number[]} => {
    const drawn = [...new Set(triangles)],
      renumbered = new Map(drawn.map((vertex, slot) => [vertex, slot])),
      scaled = (values: Numbers, width: number): number[] =>
        drawn.flatMap(vertex =>
          Array.from(
            {length: width},
            (_value, lane) => Number(values[vertex * width + lane]) * bounds.thousand
          )
        ),
      wound = Array.from(triangles, vertex => Number(renumbered.get(vertex))),
      written = {indices: wound, positions: scaled(positions, lanes.xyz), region}
    // A mirrored node turns faces inside out. Swap the last two corners of every triangle.
    if (reflected) {
      for (let second = 1; second < wound.length; second += lanes.triangle) {
        wound.splice(second, lanes.lastTwo, ...wound.slice(second, second + lanes.lastTwo).toReversed())
      }
    }
    if (uv) {
      return Object.assign(written, {uv: scaled(uv, lanes.uv)})
    }
    return written
  },
  /**
   * @param {unknown} bytes - Source GLB, validated by the reader.
   * @param {Choice} choice - Selected primitive, joint or garment, and label.
   * @returns {Uint8Array} Serialized one-item wardrobe.
   */
  packet = (bytes: unknown, {id, joint, label, partId}: Choice): Readonly<Uint8Array> => {
    const decoded = readStaticPart(bytes, {id, partId}),
      {color, metalness, roughness} = decoded.material,
      finish = {
        material: {color: `#${new Color().setRGB(...color).getHexString()}`, metalness, roughness}
      },
      geometry = {parts: [nativePart(decoded, partId)], version: 1},
      wardrobe = createWardrobe()
    let type = 'projectGarment'
    if (joint !== 'garment') {
      type = 'projectProp'
      Object.assign(geometry, {anchor: joint})
    }
    // The native constructor validates geometry and rigid labels. Imports assign a fresh worn ID.
    addGarment(wardrobe, type, {
      geometry,
      id: partId,
      name: label,
      regions: {[partId]: finish, whole: finish}
    })
    return checkWardrobeSize(wardrobe).bytes
  },
  [source, id, partId, joint, label, output] = command.parse(globalThis.process.argv.slice(bounds.arguments)),
  // Only folders can be resolved. The exclusive write below refuses an existing file or link.
  resolvedFolder = await evidenceFolder(path.dirname(output), checkout),
  // Private inputs stay outside checkouts too.
  resolvedSource = path.join(await evidenceFolder(path.dirname(source), checkout), path.basename(source))

fileSize.parse(await stat(resolvedSource))
await writeFile(
  path.join(resolvedFolder, path.basename(output)),
  packet(await readFile(resolvedSource), {id, joint, label, partId}),
  {flag: 'wx', mode: 0o600}
)
