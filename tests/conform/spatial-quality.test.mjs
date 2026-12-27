import {inspectShape, samplePenetration} from '../../src/conform/spatial-quality.js'
import assert from 'node:assert/strict'
import fixture from '../fixtures/spatial-quality.json' with {type: 'json'}
import test from 'node:test'
import {z} from 'zod'

const bounds = {
    // `corners` and `vertices` exceed the face and vertex limits by one.
    corners: 600_003,
    huge: 1e39,
    // The prism has faces 0 to 27. Face 26 (`outer`) is on the side x=0 of the 0.3 m arm, centroid (0, 1/3, 1/3).
    last: 27,
    none: 0,
    outer: 26,
    precision: 1e5,
    selected: 128,
    shells: 140,
    step: 0.01,
    stride: 3,
    thin: 0.001,
    unit: 1,
    vertices: 750_006
  },
  /** @type {(key: string, item: unknown) => unknown} - Rounds every number in a JSON tree. */
  replacer = (key, item) => {
    if (typeof item === 'number') {
      return Math.round(item * bounds.precision) / bounds.precision
    }
    return item
  },
  /** @type {(value: unknown) => unknown} - Numbers rounded for analytic comparison. */
  rounded = value => z.unknown().parse(JSON.parse(JSON.stringify(value, replacer))),
  /** @type {() => {index: number[], world: Float64Array}} - 140 concentric tetrahedra: 140 parity hits from the middle, over the limit of 128. */
  shells = () => {
    const {index, world} = fixture.tetrahedron,
      scales = Array.from({length: bounds.shells}, (unused, shell) => bounds.unit + shell * bounds.step)
    return {
      index: scales.flatMap((scale, shell) => index.map(id => id + shell * (bounds.stride + bounds.unit))),
      world: new Float64Array(
        scales.flatMap(scale => world.map(value => fixture.center + (value - fixture.center) * scale))
      )
    }
  },
  /** @type {(mesh: Readonly<{world: readonly number[], index?: readonly number[] | null}>) => {index?: readonly number[] | null, world: Float64Array}} */
  solid = mesh => ({index: mesh.index, world: new Float64Array(mesh.world)}),
  tetrahedron = solid(fixture.tetrahedron),
  /** @type {(key: string, item: unknown) => unknown} - Maps face IDs of the reversed prism back. */
  unturned = (key, item) => {
    if (typeof item === 'number' && ['face', 'opposite'].includes(key)) {
      return bounds.last - item
    }
    return item
  },
  verified = [
    // Face 3 of the tetrahedron is x=0. From its centroid (0, 1/3, 1/3) the inward normal reaches x+y+z=1 at x = 1/3 m.
    // Its largest neighbor angle is to that face: arccos(-1/sqrt 3) = 125.26439 degrees. A 1 mm Float32 tetrahedron,
    // Wound inward, is thinnest at a third of that. A second solid on the sloped face hides the first one's chords.
    test('tetrahedron crease and wall, however wound or thin, and none where solids touch', () => {
      const {index, world} = fixture.tetrahedron,
        result = inspectShape({index: new Uint8Array(fixture.flipped), world: tetrahedron.world}, [
          bounds.stride
        ]),
        sheet = {
          index: index.toReversed(),
          world: new Float32Array([...world.slice(bounds.none, -bounds.unit), bounds.thin])
        }
      assert.partialDeepStrictEqual(rounded(inspectShape(sheet)), {wall: {minSpan: {metres: 0.00033}}})
      assert.partialDeepStrictEqual(inspectShape(solid(fixture.stacked)), {
        wall: {unavailable: 'A selected face has no chord through the solid.'}
      })
      assert.partialDeepStrictEqual(rounded(result), {
        faces: [{crease: {degrees: 125.26439, neighbor: 2}, face: 3, measuredEdges: 3}],
        wall: {minSpan: {face: 3, metres: 0.33333, opposite: 2}}
      })
    }),
    // A U with 0.3, 0.31 and 0.33 m walls around a 0.12 m gap. The gap is air, so 0.3 m is the thinnest.
    // From face 26 the chord meets the inner side x=0.3 above its diagonal, which is face 23.
    test('a gap between prongs is not a wall, and reversing face order only remaps IDs', () => {
      const inward = fixture.prism.index.toReversed(),
        prism = solid(fixture.prism)
      assert.partialDeepStrictEqual(rounded(inspectShape(prism)), {wall: {minSpan: {metres: 0.3}}})
      assert.partialDeepStrictEqual(rounded(inspectShape(prism, [bounds.outer])), {
        wall: {minSpan: {metres: 0.3, opposite: 23}}
      })
      for (let face = bounds.none; face <= bounds.last; face += bounds.unit) {
        const after = inspectShape({index: inward, world: prism.world}, [bounds.last - face]),
          before = inspectShape(prism, [face])
        assert.ok('wall' in after && 'wall' in before)
        assert.equal(JSON.stringify(after.wall, unturned), JSON.stringify(before.wall))
      }
    }),
    test('open, degenerate and over-shared edges limit only what they touch', () => {
      for (const {degenerate, measured, mesh} of [
        {degenerate: 0, measured: '2,2,2', mesh: {index: fixture.open, world: fixture.tetrahedron.world}},
        {degenerate: 1, measured: '1,0,1', mesh: fixture.flat},
        {degenerate: 0, measured: '0,0,0', mesh: fixture.fan}
      ]) {
        const result = inspectShape(solid(mesh))
        assert.ok('faces' in result)
        assert.equal(String(result.faces.map(face => face.measuredEdges)), measured)
        assert.equal(result.topology.degenerate, degenerate)
        assert.deepEqual(result.wall, {unavailable: 'Requires a closed surface.'})
      }
    }),
    // Vertex 3 is 0.125 m from x=0 (face 3), nearer than to any other side.
    test('sampled depth and contact cover the selected faces', () => {
      const crossing = samplePenetration(solid(fixture.crossing), tetrahedron, [bounds.none]),
        outside = samplePenetration(solid(fixture.outside), tetrahedron, [bounds.none]),
        result = samplePenetration(solid(fixture.patches), tetrahedron, [bounds.unit]),
        shared = samplePenetration(solid(fixture.shared), tetrahedron, fixture.shared.faces)
      assert.partialDeepStrictEqual(rounded(result), {
        contact: false,
        deepest: {depth: 0.125, targetFace: 3, vertex: 3},
        inside: 3,
        samples: 3
      })
      assert.ok('deepest' in result && result.deepest)
      assert.equal(String(result.deepest.faces), '1')
      assert.equal(JSON.stringify(rounded(result.deepest.target)), '[0,0.2,0.2]')
      // Two of the three faces use the deepest vertex, 0.2 m from three sides.
      assert.ok('deepest' in shared && shared.deepest)
      assert.equal(String([shared.deepest.vertex, ...shared.deepest.faces]), '0,0,1')
      // No sampled vertex inside, with and without contact.
      assert.deepEqual(crossing, {contact: true, inside: 0, samples: 3})
      assert.deepEqual(outside, {contact: false, inside: 0, samples: 3})
    }),
    // 560 faces: the 128 evenly spaced ones include outer shells that measure and inner ones that cannot.
    test('an exhausted parity search is unknown, never a partial minimum', () => {
      const nested = shells(),
        result = inspectShape(nested),
        unavailable = 'Parity work limit reached.'
      assert.ok('wall' in result)
      assert.deepEqual(result.wall, {unavailable})
      assert.equal(result.faces.length, bounds.selected)
      assert.partialDeepStrictEqual(result.faces.at(bounds.unit), {face: 4})
      assert.partialDeepStrictEqual(result.faces.at(-bounds.unit), {face: 555})
      assert.deepEqual(samplePenetration(solid(fixture.patches), nested, [bounds.none]), {unavailable})
    }),
    test('invalid selections are unavailable', () => {
      const tooMany = Array.from({length: bounds.selected + bounds.unit}, (unused, face) => face),
        unavailable = 'Choose 1 to 128 distinct face IDs.'
      for (const faces of [...fixture.badSelections, Object.assign([], {1: bounds.none})]) {
        assert.deepEqual(Reflect.apply(inspectShape, bounds, [tetrahedron, faces]), {unavailable})
      }
      assert.deepEqual(Reflect.apply(samplePenetration, bounds, [tetrahedron, tetrahedron]), {unavailable})
      assert.ok('unavailable' in inspectShape(shells(), tooMany))
    }),
    test('invalid surfaces and targets are unavailable, and inputs stay unchanged', () => {
      const {index, world} = tetrahedron,
        /** @type {{badIndices: readonly (readonly number[])[]}} */
        {badIndices} = fixture,
        copy = new Float64Array(world),
        spoiled = {index: [...fixture.tetrahedron.index, bounds.none, bounds.none, bounds.none], world},
        surfaces = [
          ...badIndices.map(corners => ({index: corners, world})),
          {index, world: world.map((value, at) => value / at)},
          {world: new Float32Array(bounds.vertices)},
          {index: new Uint32Array(bounds.corners), world},
          {index, world: [...world]},
          {index, world: new Float64Array(bounds.selected)},
          {index, world: world.map(value => value * bounds.huge)}
        ]
      for (const surface of surfaces) {
        assert.ok('unavailable' in inspectShape(surface))
        assert.ok('unavailable' in samplePenetration(surface, tetrahedron, [bounds.none]))
        assert.ok('unavailable' in samplePenetration(tetrahedron, surface, [bounds.none]))
      }
      assert.ok('unavailable' in samplePenetration(tetrahedron, spoiled, [bounds.none]))
      assert.ok(
        'unavailable' in
          samplePenetration(tetrahedron, solid({index: fixture.open, world: fixture.tetrahedron.world}), [
            bounds.none
          ])
      )
      assert.ok('unavailable' in samplePenetration(solid(fixture.flat), tetrahedron, [bounds.unit]))
      assert.deepEqual(world, copy)
    })
  ]
assert.ok(verified.length)
