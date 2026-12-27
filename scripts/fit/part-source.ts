import {Matrix4, Vector3} from 'three'
import {glbScene} from '../../src/conform/geometry.js'
import {inspectGLB} from '../inspect-glb.mjs'
import {z} from 'zod'

interface StaticPart {
  readonly positions: Float32Array
  readonly triangles: Uint32Array
  readonly uv?: Float32Array
  readonly reflected: boolean
  readonly material: Readonly<{
    color: readonly [number, number, number]
    metalness: number
    roughness: number
  }>
}

interface Declared {
  readonly count: number
  readonly indices?: number | undefined
  readonly material: StaticPart['material']
  readonly nodeIndex: number
  readonly position: number
  readonly uv?: number | undefined
}

interface Split {
  /** Selected source faces, ascending. */
  readonly faces: readonly number[]
  readonly rest: readonly number[]
  readonly selected: readonly number[]
  readonly sharedVertices: number
}

type Values = (accessorIndex: number, lanes: number, kind?: string) => unknown

const absent = z.never().optional(),
  address = /^node:(?<node>\d+)\/primitive:(?<primitive>\d+)$/u,
  // A glTF world matrix is affine: its bottom row, every fourth column-major element, is 0, 0, 0, 1.
  affine = z.literal(0, 'The node transform is not affine.'),
  array = z.array(z.unknown()),
  bottomRow = z.tuple([affine, affine, affine, z.literal(1, 'The node transform is not affine.')]),
  // Bytes match the inspector. Vertices and corners (80,000 triangles) match the native project mesh budget.
  // An indented mask of 80,000 faces fits in maskBytes.
  budget = {
    bytes: 134_217_728,
    corners: 240_000,
    flatness: 1e-12,
    keyLength: 64,
    maskBytes: 2e6,
    vertices: 40_000
  },
  /**
   * @param {unknown} value - Decoded float accessor, checked in place.
   * @returns {Float32Array} The same array, every component finite.
   */
  checkFinite = (value: unknown): Float32Array => {
    const numbers = z.instanceof(Float32Array).parse(value)
    if (!numbers.every(number => Number.isFinite(number))) {
      throw new Error('Non-finite coordinates.')
    }
    return numbers
  },
  codes = {byte: 5121, float: 5126, int: 5125, short: 5123, triangles: 4},
  coordinateFormat = z.union([
    z.object({componentType: z.literal(codes.float), normalized: z.literal(false).optional()}),
    z.object({componentType: z.literal([codes.byte, codes.short]), normalized: z.literal(true)})
  ]),
  coordinates = z.object({count: z.int(), sparse: absent, type: z.literal('VEC2')}).and(coordinateFormat),
  counted = z.object({
    count: z.int().positive().max(budget.vertices),
    normalized: z.literal(false).optional(),
    sparse: absent
  }),
  document = z.object({accessors: array, materials: array.default([]), meshes: array, nodes: array}),
  fraction = z.number().min(0).max(1),
  glb = z
    .instanceof(Uint8Array)
    .refine(({length}: Readonly<{length: number}>) => length <= budget.bytes, 'Use a GLB up to 128 MiB.'),
  index = z.int().nonnegative(),
  indexed = counted.extend({
    componentType: z.literal([codes.byte, codes.short, codes.int]),
    count: z.int().positive().max(budget.corners),
    type: z.literal('SCALAR')
  }),
  key = z.object({id: z.string().max(budget.keyLength), partId: z.string().regex(/^p[\da-f]{16}-\d+$/u)}),
  lanes = {row: 4, triangle: 3, uv: 2, xyz: 3},
  listed = z.object({partId: z.string().nullable()}),
  // Elements stay unknown: a per-element schema would report every bad one.
  mask = z.strictObject({faces: array, id: z.string()}),
  material = z.object({
    alphaMode: z.literal('OPAQUE').optional(),
    emissiveFactor: z.tuple([z.literal(0), z.literal(0), z.literal(0)]).optional(),
    emissiveTexture: absent,
    extensions: absent,
    normalTexture: absent,
    occlusionTexture: absent,
    pbrMetallicRoughness: z
      .object({
        baseColorFactor: z.tuple([fraction, fraction, fraction, fraction]).default([1, 1, 1, 1]),
        baseColorTexture: absent,
        metallicFactor: fraction.default(1),
        metallicRoughnessTexture: absent,
        roughnessFactor: fraction.default(1)
      })
      .prefault({})
  }),
  mesh = z.object({extensions: absent, primitives: array}),
  node = z.object({extensions: absent, mesh: index, skin: absent}),
  ordinal = z.coerce.number().pipe(index),
  page = z.object({rows: z.array(listed)}),
  place = z.tuple([z.string(), ordinal, ordinal]),
  /**
   * @param {unknown} transform - World matrix of the node.
   * @returns {Matrix4} The same matrix, affine and invertible.
   */
  placeFrame = (transform: unknown): Matrix4 => {
    const matrix = z.instanceof(Matrix4).parse(transform),
      scale = new Vector3().setFromMatrixScale(matrix)
    bottomRow.parse(matrix.elements.filter((_element, at) => at % lanes.row === lanes.xyz))
    // Relative to the column lengths: a flattened basis leaves rounding noise, not zero, at any scale.
    if (!(Math.abs(matrix.determinant()) > budget.flatness * scale.x * scale.y * scale.z)) {
      throw new Error('The node transform is not invertible.')
    }
    return matrix
  },
  /**
   * @param {unknown} value - Decoded node-local positions, overwritten in place.
   * @param {unknown} transform - World matrix of the node.
   * @returns {Float32Array} The positions in world metres.
   */
  placePositions = (value: unknown, transform: unknown): Float32Array => {
    const matrix = z.instanceof(Matrix4).parse(transform),
      numbers = z.instanceof(Float32Array).parse(value),
      point = new Vector3()
    for (let offset = 0; offset < numbers.length; offset += lanes.xyz) {
      point.fromArray(numbers, offset).applyMatrix4(matrix).toArray(numbers, offset)
    }
    return checkFinite(numbers)
  },
  points = counted.extend({componentType: z.literal(codes.float), type: z.literal('VEC3')}),
  // NORMAL, TANGENT, doubleSided, names and any further UV, colour, joint or weight sets (TEXCOORD_1,
  // COLOR_1, JOINTS_1 and so on) are ignored on purpose. Native rendering regenerates normals and draws both sides.
  primitive = z.object({
    attributes: z.object({
      COLOR_0: absent,
      JOINTS_0: absent,
      POSITION: index,
      TEXCOORD_0: index.optional(),
      WEIGHTS_0: absent
    }),
    extensions: absent,
    indices: index.optional(),
    material: index.optional(),
    mode: z.literal(codes.triangles).optional(),
    targets: absent
  }),
  /**
   * @param {Declared} part - Validated declarations.
   * @param {Values} values - Accessor decoder of the parsed source.
   * @returns {Uint32Array} Source-order triangle corners, each a valid vertex index.
   */
  readCorners = ({count, indices}: Declared, values: Values): Uint32Array => {
    if (typeof indices !== 'number') {
      return Uint32Array.from({length: count}, (_value, vertex) => vertex)
    }
    const triangles = z.instanceof(Uint32Array).parse(values(indices, 1, 'index'))
    if (triangles.some(vertex => vertex >= count)) {
      throw new Error('A triangle index is out of range.')
    }
    return triangles
  },
  /**
   * Check the addressed instance from its JSON declarations alone, before anything is decoded.
   * @param {unknown} raw - Untrusted GLB JSON.
   * @param {string} id - Inspector component address.
   * @returns {Declared} Accessor indices and material of the selected primitive.
   */
  readDeclared = (raw: unknown, id: string): Declared => {
    const [, nodeIndex, primitiveIndex] = place.parse(address.exec(id)),
      {accessors, materials, meshes, nodes} = document.parse(raw),
      chosen = mesh.parse(meshes[node.parse(nodes[nodeIndex]).mesh]).primitives[primitiveIndex],
      {attributes, indices, material: slot} = primitive.parse(chosen),
      {POSITION: position, TEXCOORD_0: uv} = attributes,
      {count} = points.parse(accessors[position]),
      drawn = typeof indices === 'number' ? indexed.parse(accessors[indices]).count : count,
      paint = typeof slot === 'number' ? materials[slot] : {},
      {
        baseColorFactor: [red, green, blue],
        metallicFactor: metalness,
        roughnessFactor: roughness
      } = material.parse(paint).pbrMetallicRoughness
    if (typeof uv === 'number' && coordinates.parse(accessors[uv]).count !== count) {
      throw new Error('The UV count differs from the vertex count.')
    }
    if (drawn % lanes.triangle !== 0) {
      throw new Error('Incomplete triangle.')
    }
    return {
      count,
      indices,
      material: {color: [red, green, blue], metalness, roughness},
      nodeIndex,
      position,
      uv
    }
  },
  /**
   * @param {Declared} part - Validated declarations.
   * @param {Readonly<{transform: unknown, values: Values}>} scene - World matrix and accessor decoder.
   * @returns {StaticPart} The decoded surface.
   */
  readDecoded = (
    part: Declared,
    {transform, values}: Readonly<{transform: unknown; values: Values}>
  ): StaticPart => {
    const frame = placeFrame(transform),
      surface = {
        material: part.material,
        positions: placePositions(values(part.position, lanes.xyz), frame),
        reflected: frame.determinant() < 0,
        triangles: readCorners(part, values)
      }
    if (typeof part.uv !== 'number') {
      return surface
    }
    return Object.assign(surface, {uv: checkFinite(values(part.uv, lanes.uv))})
  },
  /**
   * Read one inspected primitive as a static surface in world space (metres, Y up).
   * Vertex order, face order and winding stay as in the source, so a reflected consumer must flip winding.
   * @param {unknown} bytes - Operator-supplied binary GLB, never modified.
   * @param {unknown} input - Native inspection row containing both identifiers.
   * @returns {StaticPart} Fresh arrays, raw glTF UV0 and linear material factors.
   */
  readStaticPart = (bytes: unknown, input: unknown): StaticPart => {
    const file = glb.parse(bytes),
      given = key.parse(input),
      parsed = glbScene(file),
      part = readDeclared(parsed.raw, given.id),
      // The paired part ID binds the component address to these exact bytes.
      [selected] = page.parse(inspectGLB(file, {id: given.id})).rows.map(row => row.partId)
    if (selected !== given.partId) {
      throw new Error('Unknown or stale selection. Inspect the original GLB again.')
    }
    return readDecoded(part, {transform: parsed.matrix(part.nodeIndex), values: parsed.values})
  },
  /**
   * Divide a part's triangles between the faces a reviewed mask lists and all others.
   * @param {Readonly<{partId: string, triangles: readonly number[]}>} part - Selected part and its source corners.
   * @param {string} text - Mask JSON, {"id": partId, "faces": [zero-based source triangles]}.
   * @returns {Split} Corners of both sides in source order. Vertices are shared by index, never by position.
   */
  splitFaces = (
    {partId, triangles}: Readonly<{partId: string; triangles: readonly number[]}>,
    text: string
  ): Split => {
    const authored: unknown = JSON.parse(text),
      {faces: wanted, id} = mask.parse(authored),
      chosen = new Set(wanted),
      faces = Array.from({length: triangles.length / lanes.triangle}, (_value, face) => face).filter(face =>
        chosen.has(face)
      ),
      rest = triangles.filter((_vertex, corner) => !chosen.has(Math.floor(corner / lanes.triangle))),
      selected = triangles.filter((_vertex, corner) => chosen.has(Math.floor(corner / lanes.triangle))),
      touched = new Set(selected)
    // JSON.parse keeps the last of two equal keys. Only text that survives a round trip has one reading.
    if (JSON.stringify(authored) !== text.replaceAll(/\s/gu, '')) {
      throw new Error('Ambiguous mask. Write each key once and each face as a plain integer.')
    }
    if (id !== partId) {
      throw new Error('Wrong or stale mask. Its id names another part or older bytes.')
    }
    if (faces.length !== wanted.length) {
      throw new Error('A mask face is repeated, out of range or not a whole number.')
    }
    if (selected.length === 0 || rest.length === 0) {
      throw new Error('Leave at least one face on each side of the mask.')
    }
    return {faces, rest, selected, sharedVertices: new Set(rest.filter(vertex => touched.has(vertex))).size}
  }

export {budget, readStaticPart, splitFaces, type StaticPart}
