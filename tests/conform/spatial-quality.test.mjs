import assert from 'node:assert/strict'
import fixture from '../fixtures/spatial-quality.json' with {type: 'json'}
import {inspectSpatialQuality} from '../../src/conform/spatial-quality.js'

const corners = 3,
  epsilon = 1e-6,
  patch = {world: new Float32Array(fixture.patches)},
  tetrahedron = {
    index: new Uint16Array(fixture.triangles),
    world: new Float32Array(fixture.vertices)
  }

{
  // From (0, 1/3, 1/3) the inward normal hits x + y + z = 1 at x = 1/3.
  const creaseDegrees = 125.26439,
    sideFace = 3,
    slopedFace = 2,
    unitMetres = 1,
    {shape, wall} = inspectSpatialQuality(tetrahedron, {closed: true, faces: [sideFace]})
  assert.ok('selection' in shape)
  assert.ok(shape.peakCrease)
  assert.ok(Math.abs(shape.peakCrease.degrees - creaseDegrees) < epsilon)
  assert.partialDeepStrictEqual(shape.selection.faces, [{face: sideFace}])
  assert.ok('minSpan' in wall && wall.minSpan)
  assert.equal(wall.minSpan.face, sideFace)
  assert.equal(wall.minSpan.opposite, slopedFace)
  assert.ok(Math.abs(wall.minSpan.metres - unitMetres / corners) < epsilon)
  assert.deepEqual([...tetrahedron.index], fixture.triangles)
}

// A deeper first patch would win if the selected source face were ignored.
{
  const against = {closed: true, surface: tetrahedron},
    depthMetres = 0.125,
    secondFace = 1,
    {penetration} = inspectSpatialQuality(patch, {against, faces: [secondFace]})
  assert.ok(penetration && 'depth' in penetration)
  assert.equal(penetration.sourceFace, secondFace)
  assert.equal(penetration.sourceVertex, corners)
  assert.ok(Math.abs(penetration.depth - depthMetres) < epsilon)
}

// An explicit closed hint cannot seal disconnected triangles.
{
  const {shape, wall} = inspectSpatialQuality(patch, {closed: true}),
    openEdges = 6
  assert.ok('topology' in shape)
  assert.equal(shape.topology.boundaryEdges, openEdges)
  assert.ok('unavailable' in wall)
  assert.match(wall.unavailable, /closed/u)
}

// A collapsed triangle has no boundary edges but still has no wall.
{
  const collapsedFaces = 1,
    coordinates = 9,
    {shape, wall} = inspectSpatialQuality({world: new Float32Array(coordinates)}, {closed: true})
  assert.ok('topology' in shape)
  assert.equal(shape.topology.degenerate, collapsedFaces)
  assert.ok('unavailable' in wall)
  assert.match(wall.unavailable, /closed/u)
}

// Invalid requests must not silently fall back to whole-surface sampling.
{
  const baseFace = 0,
    pastLastFace = 4,
    tooManyFaces = 129
  for (const faces of [[pastLastFace], Array.from({length: tooManyFaces}, () => baseFace)]) {
    const {shape} = inspectSpatialQuality(tetrahedron, {faces})
    assert.ok('unavailable' in shape)
  }
}

// Complete triangles isolate the vertex cap from the divisibility check.
{
  const coordinatesPerVertex = 3,
    vertices = 250_002,
    world = new Float32Array(vertices * coordinatesPerVertex),
    {shape} = inspectSpatialQuality({world})
  assert.ok('unavailable' in shape)
  assert.match(shape.unavailable, /limit/u)
}
