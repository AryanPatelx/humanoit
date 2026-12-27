import assert from 'node:assert/strict'
import {inspectGLB} from '../../scripts/inspect-glb.mjs'
import {readStaticPart} from '../../scripts/fit/part-source.ts'
import {test} from 'node:test'
import {writeGlb} from '../../src/rig/sparse.js'
import {z} from 'zod'

const corners = Object.values({first: 0, second: 2, third: 1}),
  inspected = z.object({id: z.string(), partId: z.string().nullable()}),
  levels = {half: 0.5, none: 0, quarter: 0.25, whole: 1},
  mirror = {atX: -1, atY: 1, atZ: 1},
  mirrored = 'node:1/primitive:0',
  page = z.object({rows: z.tuple([inspected])}),
  plain = 'node:0/primitive:0',
  primitive = 'meshes.0.primitives.0',
  /** @type {(bytes: unknown, id?: string) => z.infer<typeof inspected>} */
  selectRow = (bytes, id = plain) => {
    const {
      rows: [row]
    } = page.parse(inspectGLB(bytes, {id}))
    return row
  },
  shift = {atX: 1, atY: 2, atZ: 3},
  shortUvs = Object.values({
    aU: 65_535,
    aV: 0,
    bU: 0,
    bV: 65_535,
    cU: 13_107,
    cV: 52_428
  }),
  // A right triangle in node-local metres, corners a, b and c.
  triangle = Object.values({aX: 0, aY: 0, aZ: 0, bX: 0.25, bY: 0, bZ: 0, cX: 0, cY: 0.5, cZ: 0}),
  unchecked = {id: plain, partId: 'p0000000000000000-0'},
  uvAttribute = `${primitive}.attributes.TEXCOORD_0`,
  uvs = Object.values({aU: 0.125, aV: 0.25, bU: 0.375, bV: 0.5, cU: 0.625, cV: 0.75}),
  // Buffer views 0 to 4: positions, float UVs, NaN UVs, normalized short UVs, byte indices.
  vertexBytes = new Uint8Array(
    await new globalThis.Blob([
      new Float32Array(triangle),
      new Float32Array(uvs),
      new Float32Array(uvs).fill(Number.NaN),
      new Uint16Array(shortUvs),
      new Uint8Array(corners)
    ]).arrayBuffer()
  ),
  // One triangle mesh, instanced as is and again mirrored in X then moved.
  wholeScene = {
    accessors: [
      {bufferView: 0, componentType: 5126, count: 3, type: 'VEC3'},
      {bufferView: 1, componentType: 5126, count: 3, type: 'VEC2'},
      {bufferView: 4, componentType: 5121, count: 3, type: 'SCALAR'},
      {bufferView: 3, componentType: 5123, count: 3, normalized: true, type: 'VEC2'}
    ],
    asset: {version: '2.0'},
    bufferViews: [
      {buffer: 0, byteLength: 36},
      {buffer: 0, byteLength: 24, byteOffset: 36},
      {buffer: 0, byteLength: 24, byteOffset: 60},
      {buffer: 0, byteLength: 12, byteOffset: 84},
      {buffer: 0, byteLength: 3, byteOffset: 96}
    ],
    buffers: [{byteLength: vertexBytes.byteLength}],
    materials: [{pbrMetallicRoughness: {}}],
    meshes: [{primitives: [{attributes: {POSITION: 0}}]}],
    nodes: [{mesh: 0}, {mesh: 0, scale: Object.values(mirror), translation: Object.values(shift)}],
    scene: 0,
    scenes: [{nodes: Object.values({first: 0, second: 1})}]
  },
  /** @type {(edits?: Readonly<Record<string, unknown>>) => Uint8Array<ArrayBuffer>} */
  writeTriangles = (edits = {}) => {
    const json = z.instanceof(Object).parse(globalThis.structuredClone(wholeScene))
    for (const [path, value] of Object.entries(edits)) {
      const keys = path.split('.'),
        last = keys.pop() ?? path
      let target = json
      for (const key of keys) {
        target = z.instanceof(Object).parse(Reflect.get(target, key))
      }
      Reflect.set(target, last, value)
    }
    return writeGlb(json, vertexBytes)
  }

await test('read world metres in source order and report a mirrored instance', () => {
  const bytes = writeTriangles(),
    material = {color: [levels.whole, levels.whole, levels.whole], metalness: 1, roughness: 1},
    moved = triangle.map(
      (value, at) =>
        value * (Object.values(mirror)[at % corners.length] ?? levels.none) +
        (Object.values(shift)[at % corners.length] ?? levels.none)
    ),
    original = new Uint8Array(bytes),
    surfaces = [plain, mirrored].map(id => readStaticPart(bytes, selectRow(bytes, id))),
    triangles = Uint32Array.from({length: corners.length}, (_value, vertex) => vertex)
  assert.deepEqual(surfaces, [
    {material, positions: new Float32Array(triangle), reflected: false, triangles},
    {material, positions: new Float32Array(moved), reflected: true, triangles}
  ])
  assert.deepEqual(bytes, original)
})

await test('an unsupported neighbour neither blocks nor renumbers a supported primitive', () => {
  const factors = {
      baseColorFactor: [levels.half, levels.quarter, levels.none, levels.whole],
      metallicFactor: 0,
      roughnessFactor: 0.25
    },
    glb = writeTriangles({
      'materials.0.pbrMetallicRoughness': factors,
      'meshes.0.primitives': [
        {attributes: {COLOR_0: 0, POSITION: 0}},
        {attributes: {POSITION: 0, TEXCOORD_0: 1}, indices: 2, material: 0}
      ]
    }),
    picked = selectRow(glb, 'node:0/primitive:1'),
    surface = readStaticPart(glb, picked)
  assert.throws(() => readStaticPart(glb, selectRow(glb)), /COLOR_0/u)
  assert.match(String(picked.partId), /-1$/u)
  assert.deepEqual(surface.material, {
    color: [levels.half, levels.quarter, levels.none],
    metalness: 0,
    roughness: 0.25
  })
  assert.deepEqual(surface.triangles, new Uint32Array(corners))
  assert.deepEqual(surface.uv, new Float32Array(uvs))
})

await test('normalized integer texture coordinates decode to the unit range', () => {
  const bytes = writeTriangles({[uvAttribute]: 3}),
    {uv} = readStaticPart(bytes, selectRow(bytes)),
    fullScale = Math.max(...shortUvs)
  assert.deepEqual(
    uv,
    Float32Array.from(shortUvs, value => value / fullScale)
  )
})

await test('reject stale, wrong-instance and oversized sources', () => {
  const bytes = writeTriangles(),
    row = selectRow(bytes, mirrored),
    tooLong = 134_217_729
  assert.throws(() => readStaticPart(bytes, {id: plain, partId: row.partId}), /stale/iu)
  assert.throws(() => readStaticPart(writeTriangles({'nodes.0.name': 'Changed'}), row), /stale/iu)
  assert.throws(() => readStaticPart(new Uint8Array(tooLong), row), /128 MiB/u)
})

await test('a file the inspector cannot identify has no part ID and is rejected', () => {
  const unidentified = {
    animations: [{}],
    extensionsUsed: ['KHR_example'],
    images: [{}],
    'meshes.0.primitives': [{attributes: {POSITION: 0}}, {attributes: {POSITION: 0}, mode: 1}]
  }
  for (const [path, value] of Object.entries(unidentified)) {
    const bytes = writeTriangles({[path]: value}),
      row = selectRow(bytes)
    assert.equal(typeof row.partId, 'object', path)
    assert.throws(() => readStaticPart(bytes, row), /"partId"/u, path)
  }
})

await test('reject each unsupported declaration by its own field, before identity', () => {
  const unsupported = {
    'accessors.0.componentType': 5123,
    'accessors.0.sparse': {},
    'materials.0.alphaMode': 'BLEND',
    'materials.0.emissiveFactor': [levels.whole, levels.none, levels.none],
    'materials.0.emissiveTexture': {},
    'materials.0.extensions': {},
    'materials.0.normalTexture': {},
    'materials.0.occlusionTexture': {},
    'materials.0.pbrMetallicRoughness.baseColorFactor': [shift.atY, levels.none, levels.none, levels.whole],
    'materials.0.pbrMetallicRoughness.baseColorTexture': {},
    'materials.0.pbrMetallicRoughness.metallicFactor': 2,
    'materials.0.pbrMetallicRoughness.metallicRoughnessTexture': {},
    'materials.0.pbrMetallicRoughness.roughnessFactor': -1,
    'meshes.0.extensions': {},
    [`${primitive}.attributes.COLOR_0`]: 0,
    [`${primitive}.attributes.JOINTS_0`]: 0,
    [`${primitive}.attributes.WEIGHTS_0`]: 0,
    [`${primitive}.extensions`]: {},
    [`${primitive}.mode`]: 1,
    [`${primitive}.targets`]: [{}],
    'nodes.0.extensions': {EXT_mesh_gpu_instancing: {}},
    'nodes.0.skin': 0
  }
  for (const [path, value] of Object.entries(unsupported)) {
    const bytes = writeTriangles({[`${primitive}.material`]: 0, [path]: value}),
      field = new RegExp(`"${String(path.split('.').at(mirror.atX))}"`, 'u')
    assert.throws(() => readStaticPart(bytes, unchecked), field, path)
  }
})

await test('reject bad addresses and counts before identity', () => {
  const asIndexed = `${primitive}.indices`,
    cases = [
      {id: 'node:7/primitive:0', reason: /received undefined/u},
      {id: 'node:0/primitive:7', reason: /received undefined/u},
      {edits: {[`${primitive}.material`]: 7}, reason: /received undefined/u},
      {edits: {'accessors.0.count': 0}, reason: /too_small/u},
      {edits: {'accessors.2.count': 0, [asIndexed]: 2}, reason: /too_small/u},
      {edits: {'accessors.0.count': 2}, reason: /Incomplete triangle/u},
      {edits: {'accessors.2.count': 2, [asIndexed]: 2}, reason: /Incomplete triangle/u},
      {edits: {'accessors.0.count': 1e9}, reason: /"maximum": 40000,/u},
      {edits: {'accessors.2.count': 1e9, [asIndexed]: 2}, reason: /"maximum": 240000,/u},
      {edits: {'accessors.1.count': 2, [uvAttribute]: 1}, reason: /UV count/u},
      {edits: {'accessors.1.componentType': 5123, [uvAttribute]: 1}, reason: /invalid_union/u}
    ]
  for (const {edits, id = plain, reason} of cases) {
    const bytes = writeTriangles(edits)
    assert.throws(() => readStaticPart(bytes, {id, partId: unchecked.partId}), reason)
  }
})

await test('reject bad decoded values from a correctly identified source', () => {
  const cases = [
    {edits: {'accessors.0.count': 2, [`${primitive}.indices`]: 2}, reason: /out of range/u},
    {edits: {'nodes.0.scale': [levels.none, mirror.atY, mirror.atZ]}, reason: /not invertible/u},
    {edits: {'nodes.0.scale': [Number.MAX_VALUE, mirror.atY, mirror.atZ]}, reason: /Non-finite/u},
    {edits: {'accessors.1.bufferView': 2, [uvAttribute]: 1}, reason: /Non-finite/u}
  ]
  for (const {edits, reason} of cases) {
    const bytes = writeTriangles(edits)
    assert.throws(() => readStaticPart(bytes, selectRow(bytes)), reason)
  }
})
