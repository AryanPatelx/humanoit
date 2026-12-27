import {compareParts, measurePart} from '../../src/conform/quality-profile.js'
import assert from 'node:assert/strict'
import fixture from '../fixtures/part-comparison.json' with {type: 'json'}
import {inspectGLB} from '../../scripts/inspect-glb.mjs'
import {writeGlb} from '../../src/rig/sparse.js'
import {z} from 'zod'

// Node runs this synchronous module as a single test. A failed assertion names its case.
// A patch replaces properties of the base part's records, section by section.
/** @typedef {Readonly<Partial<Record<'attributes' | 'document' | 'node' | 'primitive' | 'remove', object>>>} Patch */
/** @type {Record<number, Uint16ArrayConstructor>} */
const KINDS = {5123: Uint16Array},
  /** @type {{accessors: readonly Readonly<{componentType: number, count: number, type: string, values: readonly unknown[]}>[]}} */
  {accessors} = fixture,
  broken = () => {
    throw new Error('inspector failed')
  },
  /** @type {(chunks: readonly Readonly<ArrayLike<number> & Iterable<number>>[]) => number[]} */
  bytesOf = chunks => chunks.flatMap(chunk => [...chunk]),
  /** @type {Readonly<ArrayLike<number> & Iterable<number>>[]} */
  frames = accessors.map(({componentType, values}) => {
    const Words = KINDS[componentType] ?? Float32Array
    return new Uint8Array(new Words(values.map(Number)).buffer)
  }),
  id = 'node:0/primitive:0',
  /** @type {(patch?: Patch) => Uint8Array} */
  model = (patch = {}) => {
    const binary = new Uint8Array(bytesOf(frames)),
      {attributes, document, node, primitive} = globalThis.structuredClone(fixture.base),
      tree = {
        accessors: [
          ...accessors.map(({componentType, count, type}, bufferView) => ({
            bufferView,
            componentType,
            count,
            type
          })),
          fixture.sparseAccessor
        ],
        bufferViews: frames.map(({length}, order) => {
          const byteOffset = bytesOf(frames.filter((chunk, at) => at < order)).length
          return {buffer: 0, byteLength: length, byteOffset}
        }),
        buffers: [{byteLength: binary.length}],
        meshes: [{primitives: [primitive]}],
        nodes: [node, {}]
      }
    Object.assign(primitive, {attributes}, patch.primitive)
    Object.assign(attributes, patch.attributes)
    Object.assign(node, patch.node)
    for (const key of Object.keys(patch.remove ?? {})) {
      Reflect.deleteProperty(primitive, key)
      Reflect.deleteProperty(tree, key)
    }
    return writeGlb(Object.assign(tree, document, patch.document), binary)
  },
  /** @type {(patch?: Patch, part?: string) => ReturnType<typeof measurePart>} */
  side = (patch, part = id) => measurePart({bytes: model(patch), id: part, inspect: inspectGLB}),
  /** @type {z.ZodType<ReturnType<typeof measurePart>>} */
  sideSchema = z.custom(),
  skinned = side(fixture.skinned),
  source = model(),
  start = side(),
  stored = JSON.stringify(start),
  tenth = side(fixture.distant, 'node:4/primitive:0'),
  tripled = side(fixture.tripled),
  twin = side(fixture.second, 'node:0/primitive:1'),
  untouched = [...source]

// Each row: a patch (and a reference patch, if not the base part).
// Expected: the bounds change and scale ratio, then the largest and RMS displacement.
for (const row of fixture.moves) {
  const {patch, reference, bounds, distances} = row,
    context = JSON.stringify(patch),
    {boundsDelta, displacement, scaleRatio, unknown} = compareParts(side(reference), side(patch))
  assert.deepEqual(unknown, {}, context)
  assert.equal(`${String(boundsDelta)}|${String(scaleRatio)}`, bounds, context)
  assert.ok(displacement)
  assert.equal(
    `${String(displacement.maximum)},${displacement.rms.toFixed(fixture.decimals)}`,
    distances,
    context
  )
  assert.equal(String(displacement.vertices), '3')
}

// Each row: a patch and why displacement cannot be measured. Bounds are still compared.
for (const {patch, reason} of fixture.gaps) {
  const changed = side(patch),
    context = JSON.stringify(patch),
    result = compareParts(start, changed)
  assert.deepEqual(result.unknown, {displacement: reason}, context)
  assert.equal('displacement' in result, false, context)
  assert.ok(result.boundsDelta, context)
  assert.ok(result.scaleRatio, context)
  assert.deepEqual(
    compareParts(changed, start).unknown,
    {displacement: reason.replace('Candidate: ', 'Reference: ')},
    context
  )
}

// A complete result. The second primitive is read, not the first.
assert.deepEqual(compareParts(start, twin), fixture.complete)
// A part beyond the inspector's first page of eight rows is still found.
assert.deepEqual(compareParts(start, tenth).unknown, {})
// A joint scaled 3x changes the posed bounds.
for (const {boundsDelta, scaleRatio} of [compareParts(skinned, tripled)]) {
  assert.equal(`${String(boundsDelta)}|${String(scaleRatio)}`, '0,0,0,2,2,0|3,3,1')
}
// A side copied through JSON keeps no vertex data.
for (const copy of [sideSchema.parse(JSON.parse(stored))]) {
  assert.deepEqual(compareParts(copy, copy).unknown, {displacement: 'Vertex positions are missing.'})
}

// Without a usable row nothing is measured. A row's report stands in for another inspector's.
for (const row of fixture.refused) {
  const {id: part = id, patch, reason, report} = row,
    request = {bytes: model(patch), id: part, inspect: inspectGLB},
    unknown = {unknown: reason},
    wanted = {id: part, surface: unknown, worldBounds: unknown}
  if (report) {
    Object.assign(report, {rows: [{id: part}]})
  }
  if ('report' in row) {
    request.inspect = () => report
  }
  assert.deepEqual(measurePart(request), wanted, reason)
}

// Nothing is changed, and invalid requests or a failing inspector throw.
measurePart({bytes: source, id, inspect: inspectGLB})
assert.deepEqual([...source], untouched)
for (const change of [...fixture.requests, {bytes: untouched}, {bytes: new Uint8Array()}]) {
  const request = {bytes: source, id, inspect: inspectGLB}
  assert.throws(() => measurePart(Object.assign(request, change)))
}
assert.throws(() => measurePart({bytes: source, id, inspect: broken}), /inspector failed/u)
