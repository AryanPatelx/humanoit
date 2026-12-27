import {addGarment, createWardrobe} from '../../src/clothing/wardrobe.js'
import {budget, readStaticPart, splitFaces} from './part-source.ts'
import {readFile, realpath, stat, writeFile} from 'node:fs/promises'
import {Color} from 'three'
import {checkWardrobeSize} from '../../src/clothing/wardrobe-size.js'
import {evidenceFolder} from '../trial-review.mjs'
import path from 'node:path'
import {z} from 'zod'

type Numbers = Readonly<ArrayLike<number>>
// A readonly view of StaticPart: the readonly parameter rule rejects its typed arrays.
interface Surface {
  readonly material: Readonly<{
    color: readonly [number, number, number]
    metalness: number
    roughness: number
  }>
  readonly positions: Numbers
  readonly reflected: boolean
  readonly triangles: Readonly<Iterable<number>>
  readonly uv?: Numbers
}
type Choice = Readonly<{joint: string; label: string; region: string}>

// The native reader silently truncates longer labels. Packets use millimetres and UV thousandths.
const bounds = {arguments: 2, label: 80, start: 0, tag: 12, thousand: 1000},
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
      z.string().endsWith('.garment.json', 'Name the output *.garment.json.'),
      z.string().optional(),
      z.enum(['selected', 'rest']).optional()
    ],
    'Use: source.glb COMPONENT_ID PART_ID joint|garment "Label" new.garment.json [mask.json selected|rest]'
  ),
  fileSize = z.object({
    size: z.number().max(budget.bytes, 'Use a GLB up to 128 MiB. The file was not read.')
  }),
  lanes = {lastTwo: 2, triangle: 3, uv: 2, xyz: 3},
  maskSize = z.object({
    size: z.number().max(budget.maskBytes, 'Use a mask up to 2 MB. The file was not read.')
  }),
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
   * @param {Surface} surface - Whole part or one side of its mask.
   * @param {Choice} choice - Region ID, joint or garment, and label.
   * @returns {Uint8Array} Serialized one-item wardrobe.
   */
  packet = (surface: Surface, {joint, label, region}: Choice): Readonly<Uint8Array> => {
    const {color, metalness, roughness} = surface.material,
      finish = {
        material: {color: `#${new Color().setRGB(...color).getHexString()}`, metalness, roughness}
      },
      geometry = {parts: [nativePart(surface, region)], version: 1},
      wardrobe = createWardrobe()
    let type = 'projectGarment'
    if (joint !== 'garment') {
      type = 'projectProp'
      Object.assign(geometry, {anchor: joint})
    }
    // The native constructor validates geometry and rigid labels.
    addGarment(wardrobe, type, {
      geometry,
      name: label,
      regions: {[region]: finish, whole: finish}
    })
    return checkWardrobeSize(wardrobe).bytes
  },
  [source, id, partId, joint, label, output, maskFile, side] = command.parse(
    globalThis.process.argv.slice(bounds.arguments)
  ),
  // Only folders can be resolved. The exclusive write below refuses an existing file or link.
  resolvedFolder = await evidenceFolder(path.dirname(output), checkout),
  // Resolved once, so the checked file is the one read.
  resolvedMask = typeof maskFile === 'string' && (await realpath(maskFile)),
  // Private inputs stay outside checkouts too.
  resolvedSource = await realpath(source),
  tags = {rest: 'r', selected: 'm'}

// The real path, so a link cannot lead into a checkout.
await evidenceFolder(path.dirname(resolvedSource), checkout)
fileSize.parse(await stat(resolvedSource))

let region = partId,
  report = '',
  surface: Surface = readStaticPart(await readFile(resolvedSource), {id, partId})
if (typeof resolvedMask === 'string') {
  if (!side) {
    throw new Error('Choose the selected or rest side of the mask.')
  }
  await evidenceFolder(path.dirname(resolvedMask), checkout)
  maskSize.parse(await stat(resolvedMask))
  const split = splitFaces({partId, triangles: [...surface.triangles]}, await readFile(resolvedMask, 'utf8')),
    {[side]: triangles, faces, sharedVertices} = split,
    // The two sides of one face set share a hash. The ID fits the native 40-character region limit.
    tag = await globalThis.crypto.subtle.digest('SHA-256', globalThis.Buffer.from(String(faces)))
  region = `${partId}-${tags[side]}${globalThis.Buffer.from(tag).toString('hex').slice(bounds.start, bounds.tag)}`
  report = `${JSON.stringify({id: region, sharedVertices, triangles: triangles.length / lanes.triangle})}\n`
  surface = Object.assign(surface, {triangles})
}
await writeFile(path.join(resolvedFolder, path.basename(output)), packet(surface, {joint, label, region}), {
  flag: 'wx',
  mode: 0o600
})
globalThis.process.stdout.write(report)
