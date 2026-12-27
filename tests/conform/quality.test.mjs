import {Bone, BufferAttribute, BufferGeometry, Group, Mesh, MeshBasicMaterial, Texture} from 'three'
import assert from 'node:assert/strict'
import {componentFindings} from '../../src/conform/character-quality.js'
import fixture from '../fixtures/uv-binding.json' with {type: 'json'}
import {inspectFigure} from '../../src/automation/inspect-figure.js'
import {inspectGLB} from '../../scripts/inspect-glb.mjs'
import {linearPng} from '../../src/platform/linear-png.js'
import samples from '../fixtures/component-findings.json' with {type: 'json'}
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

// Component findings, from real editor and GLB reports.
{
  const loose = z.looseObject({}),
    /** @type {Map<string, object>} */
    reports = new Map()
  for (const {id, meshes, name} of samples.cases) {
    const figure = {group: new Group()}
    for (const {index, map, materials, points, uvs, weights} of meshes) {
      const geometry = new BufferGeometry(),
        material = new MeshBasicMaterial(),
        mesh = new Mesh(
          geometry,
          Array.from({length: materials}, () => material)
        )
      geometry.setAttribute('position', new BufferAttribute(new Float32Array(points), samples.size.position))
      if (index.length > samples.size.none) {
        geometry.setIndex(index)
      }
      if (uvs.length > samples.size.none) {
        geometry.setAttribute('uv', new BufferAttribute(new Float32Array(uvs), samples.size.uv))
      }
      if (map) {
        material.map = new Texture()
      }
      if (weights.length > samples.size.none) {
        const bone = new Bone(),
          lanes = samples.size.skin
        bone.name = 'hand_l'
        Object.assign(mesh, {skeleton: {bones: [bone]}})
        geometry.setAttribute('skinIndex', new BufferAttribute(new Uint16Array(weights.length), lanes))
        geometry.setAttribute('skinWeight', new BufferAttribute(new Float32Array(weights), lanes))
      }
      // The first mesh plays the fitted body.
      if (!('mesh' in figure)) {
        Object.assign(figure, {geometry, mesh})
      }
      figure.group.add(mesh)
    }
    figure.group.updateMatrixWorld()
    reports.set(name, loose.parse(inspectFigure({body: {}, stage: {figure}}, {audit: true, id})))
  }
  for (const {codes, name, unknown} of samples.cases) {
    const {components} = componentFindings([{report: reports.get(name)}])
    assert.deepEqual(
      components.map(part => 'codes' in part && [part.source, part.codes, part.unknown]),
      [['editor', codes, unknown]],
      name
    )
  }

  {
    const bytes = new Float32Array(samples.glb.floats),
      data = writeGlb(samples.glb.json, new Uint8Array(bytes.buffer)),
      glb = z.looseObject({fingerprint: z.string()}).parse(inspectGLB(data, samples.glb.query)),
      {partId} = samples.expected.weightsOnly,
      requests = [
        {report: glb},
        {report: {}},
        {report: loose.parse(inspectGLB(data, {audit: true, id: 'node:9'}))},
        {expectedPartId: 'stale', report: glb}
      ],
      sent = JSON.stringify(requests),
      [weights, ...rejected] = componentFindings(requests).components,
      {findings} = componentFindings([{expectedPartId: partId, report: glb}]),
      // A GLB-sourced copy of a real report, with the null part ID of an incompatible file.
      sourced = JSON.stringify(reports.get('plane'))
        .replaceAll('"editor"', '"glb"')
        .replace('"path"', '"partId":null,"path"'),
      twin = loose.parse(JSON.parse(sourced))
    reports.set('glbPlane', twin)
    assert.deepEqual(componentFindings([{report: twin}]).components, [samples.expected.glbPlane])
    assert.equal(JSON.stringify(requests), sent)
    assert.deepEqual(weights, samples.expected.weightsOnly)
    assert.deepEqual(rejected, samples.expected.unavailable)
    assert.equal(findings.length, samples.counts.matched)

    {
      const bad = {report: reports.get('bad')},
        capped = componentFindings([bad, bad, bad, {report: glb}]),
        {counts, expected} = samples,
        mixed = componentFindings([
          {report: reports.get('bad'), unexpected: true},
          {report: reports.get('sharedUv')},
          {report: reports.get('collapsed')},
          {report: reports.get('unweighted')}
        ]),
        owned = capped.components.map(part => 'codes' in part && [part.codes.length]),
        rejection = expected.unavailable.at(samples.size.none),
        rows = [{audit: {unavailable: 'x'.repeat(counts.longId)}, id: 'a'}],
        [clipped] = componentFindings([{report: {rows, source: 'glb', version: 1}}]).components
      assert.ok(!JSON.stringify(clipped).includes('x'.repeat(counts.longId)))
      for (const key of ['id', 'partId', 'fingerprint']) {
        const padded = JSON.stringify(glb).replace(`"${key}":"`, `$&${'x'.repeat(counts.longId)}`),
          report = loose.parse(JSON.parse(padded))
        assert.deepEqual(componentFindings([{report}]).components, [rejection])
      }
      // A face in two example pairs is listed once, while observed still counts the pairs.
      assert.deepEqual(
        mixed.findings.map(found => [
          found.code,
          found.component,
          found.request,
          found.severity,
          found.confidence,
          found.unit,
          found.vertices,
          found.observed,
          found.faces,
          found.pairs
        ]),
        expected.details
      )
      assert.equal(mixed.omitted, samples.size.none)
      assert.equal(capped.findings.length, counts.listed)
      assert.equal(capped.omitted, counts.omitted)
      // The cap limits listed findings only. Every component keeps all of its codes.
      assert.deepEqual(owned, counts.kept)
      assert.throws(() => componentFindings([]))
      assert.throws(() => componentFindings(Array.from({length: counts.tooMany}, () => bad)))
    }
  }

  // One field of a real report changes, to values its producer emits or must never emit.
  for (const {base, from, outcome, to} of samples.variants) {
    const edited = JSON.stringify(reports.get(base)).replace(from, to),
      {components, findings} = componentFindings([{report: loose.parse(JSON.parse(edited))}])
    assert.deepEqual(
      [
        components.map(part => [
          'unknown' in part && part.unknown,
          'unavailable' in part && part.unavailable
        ]),
        findings.map(found => [found.code, found.observed, found.lowerBound, found.vertices])
      ],
      outcome,
      `${base} ${to}`
    )
  }
}
