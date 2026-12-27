import assert from 'node:assert/strict'
import test from 'node:test'
import {inspectGLB} from '../../scripts/inspect-glb.mjs'
import {linearPng} from '../../src/platform/linear-png.js'
import {writeGlb} from '../../src/rig/sparse.js'
import {comparePartEvidence} from '../../src/conform/part-comparison.js'
import {z} from 'zod'

const componentId = 'node:0/primitive:0'
const inspectionRows = z.object({rows: z.array(z.unknown())})

/** @param {Uint8Array} referenceBytes @param {Uint8Array} candidateBytes @param {{referenceId:string,candidateId:string}} input */
function compareGLB(referenceBytes, candidateBytes, input) {
  const reference = inspectionRows.parse(inspectGLB(referenceBytes, {id: input.referenceId}))
  const candidate = inspectionRows.parse(inspectGLB(candidateBytes, {id: input.candidateId}))
  return comparePartEvidence({
    referenceBytes,
    candidateBytes,
    referenceRow: reference.rows[0],
    candidateRow: candidate.rows[0],
    input
  })
}

/** @param {{offset?:number,scale?:number,roughness?:number,uvSet?:number,textureUVSet?:number}} options */
function fixture({offset = 0, scale = 1, roughness = 0.5, uvSet = 0, textureUVSet = 0} = {}) {
  const positions = new Float32Array([0, 0, 0, scale, 0, 0, 0, scale, 0])
  const coordinates = new Float32Array([0, 0, 1, 0, 0, 1])
  const image = linearPng(new Uint8Array(6), 3, 2)
  const binary = new Uint8Array(positions.byteLength + coordinates.byteLength + image.byteLength)
  binary.set(new Uint8Array(positions.buffer))
  binary.set(new Uint8Array(coordinates.buffer), positions.byteLength)
  binary.set(image, positions.byteLength + coordinates.byteLength)
  const document = {
    asset: {version: '2.0'},
    scene: 0,
    scenes: [{nodes: [0]}],
    nodes: [{mesh: 0, translation: [offset, 0, 0]}],
    meshes: [{primitives: [{attributes: {POSITION: 0, [`TEXCOORD_${uvSet}`]: 1}, material: 0}]}],
    materials: [{pbrMetallicRoughness: {
      roughnessFactor: roughness,
      baseColorFactor: [0.8, 0.4, 0.2, 1],
      baseColorTexture: {index: 0, texCoord: textureUVSet}
    }}],
    textures: [{source: 0}],
    images: [{bufferView: 2, mimeType: 'image/png'}],
    accessors: [
      {bufferView: 0, componentType: 5126, type: 'VEC3', count: 3},
      {bufferView: 1, componentType: 5126, type: 'VEC2', count: 3}
    ],
    bufferViews: [
      {buffer: 0, byteOffset: 0, byteLength: positions.byteLength},
      {buffer: 0, byteOffset: positions.byteLength, byteLength: coordinates.byteLength},
      {buffer: 0, byteOffset: positions.byteLength + coordinates.byteLength, byteLength: image.byteLength}
    ],
    buffers: [{byteLength: binary.byteLength}]
  }
  return writeGlb(document, binary)
}

test('matched parts report world bounds, displacement, PBR factors and UV bindings', () => {
  const reference = fixture()
  const candidate = fixture({offset: 0.25, scale: 2, roughness: 0.9, uvSet: 1, textureUVSet: 1})
  const result = compareGLB(reference, candidate, {referenceId: componentId, candidateId: componentId})

  assert.equal(result.status, 'compared')
  assert.ok(result.geometry)
  assert.ok(result.material)
  assert.equal(result.geometry.boundsChanged, true)
  assert.deepEqual(result.geometry.scaleRatio, [2, 2, 1])
  assert.equal(result.geometry.maximumDisplacement, 1.25)
  assert.deepEqual(result.geometry.boundsDelta, [[0.25, 0, 0], [1.25, 1, 0]])
  assert.equal(result.material.factorsChanged, true)
  assert.equal(result.material.bindingsChanged, true)
})

test('identical evidence compares equal and stale part IDs stay unknown', () => {
  const bytes = fixture()
  const same = compareGLB(bytes, bytes, {referenceId: componentId, candidateId: componentId})
  assert.equal(same.status, 'compared')
  assert.equal(same.geometry?.boundsChanged, false)
  assert.equal(same.geometry?.maximumDisplacement, 0)
  assert.equal(same.material?.factorsChanged, false)
  assert.equal(same.material?.bindingsChanged, false)

  const stale = compareGLB(bytes, bytes, {referenceId: 'node:19/primitive:0', candidateId: componentId})
  assert.equal(stale.status, 'unknown')
  assert.match(stale.reason ?? '', /reference component ID/)
  const wrongCandidate = compareGLB(bytes, bytes, {referenceId: componentId, candidateId: 'node:9/primitive:0'})
  assert.equal(wrongCandidate.status, 'unknown')
  assert.match(wrongCandidate.reason ?? '', /candidate component ID/)
})

test('missing UV and bounds evidence remain unknown instead of guessing', () => {
  const bytes = fixture()
  const noUV = compareGLB(bytes, fixture({textureUVSet: 1}), {referenceId: componentId, candidateId: componentId})
  assert.equal(noUV.status, 'unknown')
  assert.match(noUV.reason ?? '', /UV set/)

  const candidateRow = inspectionRows.parse(inspectGLB(bytes, {id: componentId})).rows[0]
  const noBounds = comparePartEvidence({
    referenceBytes: bytes,
    candidateBytes: bytes,
    referenceRow: {id: componentId},
    candidateRow,
    input: {referenceId: componentId, candidateId: componentId}
  })
  assert.equal(noBounds.status, 'unknown')
  assert.match(noBounds.reason ?? '', /World bounds/)
})

test('invalid IDs and malformed GLB input fail validation', () => {
  const bytes = fixture()
  assert.throws(() => comparePartEvidence({
    referenceBytes: bytes,
    candidateBytes: bytes,
    referenceRow: undefined,
    candidateRow: undefined,
    input: {referenceId: '', candidateId: componentId}
  }))
  assert.throws(() => compareGLB(new Uint8Array([1]), bytes, {
    referenceId: componentId,
    candidateId: componentId
  }))
})
