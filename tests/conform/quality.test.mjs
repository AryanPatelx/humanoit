import assert from 'node:assert/strict'
import fixture from '../fixtures/uv-binding.json' with {type: 'json'}
import {inspectGLB} from '../../scripts/inspect-glb.mjs'
import {linearPng} from '../../src/platform/linear-png.js'
import {writeGlb} from '../../src/rig/sparse.js'
import {z} from 'zod'

// Node runs this synchronous module as a single test. A failed binding names the exact fixture case.
const {height, width} = fixture,
  cost = z.object({unresolvedBaseColor: z.boolean()}),
  dimensions = z.array(z.number()),
  maps = z.object({baseColorTexture: dimensions.nullable()}),
  pixels = new Uint8Array(width * height),
  png = linearPng(pixels, width, height),
  positions = new Float32Array(fixture.positions),
  rawUv = z.object({texelsPerMetre: z.number().nullable()}),
  rootNode = 0,
  row = z.object({audit: z.object({cost, uv0: rawUv}), material: z.object({maps})}),
  schema = z.object({rows: z.tuple([row])}),
  uv = new Float32Array(fixture.uv),
  uvEnd = positions.byteLength + uv.byteLength,
  vertexStream = new Uint8Array(uvEnd + png.length)
vertexStream.set(new Uint8Array(positions.buffer))
vertexStream.set(new Uint8Array(uv.buffer), positions.byteLength)
vertexStream.set(png, uvEnd)
for (const {attributes, slot, missing, density} of fixture.cases) {
  const context = JSON.stringify({attributes, slot}),
    data = writeGlb(
      {
        accessors: fixture.accessors,
        asset: {version: '2.0'},
        bufferViews: [
          {buffer: 0, byteLength: positions.byteLength},
          {buffer: 0, byteLength: uv.byteLength, byteOffset: positions.byteLength},
          {buffer: 0, byteLength: png.length, byteOffset: uvEnd}
        ],
        buffers: [{byteLength: vertexStream.length}],
        extensionsUsed: ['KHR_texture_transform'],
        images: [{bufferView: 2, mimeType: 'image/png'}],
        materials: [{pbrMetallicRoughness: {baseColorTexture: slot}}],
        meshes: [{primitives: [{attributes, material: 0}]}],
        nodes: [{mesh: 0}],
        scene: 0,
        scenes: [{nodes: [rootNode]}],
        textures: [{source: 0}]
      },
      vertexStream
    ),
    report = schema.parse(inspectGLB(data, {audit: true, id: 'node:0/primitive:0'})),
    [surface] = report.rows
  if (Array.isArray(slot)) {
    z.null().parse(surface.material.maps.baseColorTexture)
  } else {
    assert.deepEqual(surface.material.maps.baseColorTexture, [width, height], context)
  }
  assert.equal(surface.audit.uv0.texelsPerMetre !== null, density, context)
  assert.equal(surface.audit.cost.unresolvedBaseColor, missing, context)
}
