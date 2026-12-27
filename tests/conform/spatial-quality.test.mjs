import {Bone, BufferAttribute, BufferGeometry, Group, Mesh, Vector3} from 'three'
import {inside, prepareSurface} from '../../src/conform/surface-clearance.js'
import {inspectShape, samplePenetration} from '../../src/conform/spatial-quality.js'
import assert from 'node:assert/strict'
import {diagnose} from '../../src/conform/diagnostics.js'
import fixture from '../fixtures/spatial-quality.json' with {type: 'json'}
import {inspectFigure} from '../../src/automation/inspect-figure.js'
import {MeshBVH} from 'three-mesh-bvh'
import samples from '../fixtures/component-findings.json' with {type: 'json'}
import test from 'node:test'
import {z} from 'zod'

const bounds = {
    // Vertices of one box.
    box: 8,
    // `corners` and `vertices` exceed their limits by one. Face 26 (`outer`) is on the x=0 side of a 0.3 m arm.
    corners: 600_003,
    faces: 28,
    half: 42,
    huge: 1e39,
    none: 0,
    outer: 26,
    precision: 1e5,
    selected: 128,
    shells: 140,
    // Corners of one tetrahedron.
    solid: 12,
    step: 0.01,
    stride: 3,
    swap: 14,
    thin: 0.001,
    tiny: 1e-5,
    unit: 1,
    vertices: 750_006,
    work: 500_000
  },
  part = z.object({index: z.array(z.int()).optional(), world: z.array(z.number())}),
  parts = z.record(z.string(), part).parse(fixture.parts),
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
  /** @type {(names: readonly string[]) => {index: number[], world: Float64Array}} - Unwelded union of parts. */
  union = names => {
    const index = [],
      world = []
    for (const [at, name] of names.entries()) {
      const mesh = part.parse(parts[name])
      index.push(...(mesh.index ?? fixture.box).map(id => id + at * bounds.box))
      world.push(...mesh.world)
    }
    return {index, world: new Float64Array(world)}
  },
  /** @type {(key: string, item: unknown) => unknown} - Maps face IDs of the reordered prism back. */
  unturned = (key, item) => {
    if (typeof item === 'number' && ['face', 'neighbor', 'opposite'].includes(key)) {
      return (item + bounds.swap) % bounds.faces
    }
    return item
  },
  verified = [
    // Cases: touching solids, rays 0.3 m short of shared edges and corners, a doubled sheet and doubled shells.
    // The last case is a point whose ray and spare both meet a corner.
    test('parity counts each real crossing once, or is unknown', () => {
      for (const {expected, parts: names, point} of fixture.parity) {
        const tree = z.instanceof(MeshBVH).parse(prepareSurface(union(names))),
          verdict = inside(tree, new Vector3().fromArray(point), {remaining: bounds.work})
        assert.equal(verdict, expected, `${String(names)} ${String(point)}`)
      }
      const stack = union(['slab', 'block'])
      assert.partialDeepStrictEqual(samplePenetration(solid(fixture.buriedPatch), stack, [bounds.none]), {
        inside: 3
      })
    }),
    // From (0, 0.5625, 0.25) on face 3 (x=0) the normal reaches x+y+z=1 at 0.1875 m; arccos(-1/sqrt 3) = 125.26439.
    // A 1 mm Float32 tetrahedron wound inward is 0.25 mm thick. A solid on the sloped face changes no chord,
    // Unless it is wound inside out: then those chords are undecided.
    test('tetrahedron crease and wall, however wound, thin or touched', () => {
      const {index, world} = fixture.tetrahedron,
        result = inspectShape({index: new Uint8Array(fixture.flipped), world: tetrahedron.world}, [
          bounds.stride
        ]),
        sheet = {
          index: index.toReversed(),
          world: new Float32Array([...world.slice(bounds.none, -bounds.unit), bounds.thin])
        },
        small = {index, world: tetrahedron.world.map(value => value * bounds.tiny)},
        stacked = solid(fixture.stacked),
        // Reversing the second solid's corners turns it inside out.
        swapped = [
          ...fixture.stacked.index.slice(bounds.none, bounds.solid),
          ...fixture.stacked.index.slice(bounds.solid).toReversed()
        ]
      assert.partialDeepStrictEqual(rounded(inspectShape(sheet)), {wall: {minSpan: {metres: 0.00025}}})
      assert.partialDeepStrictEqual(rounded(inspectShape(stacked, [bounds.stride])), {
        wall: {minSpan: {face: 3, metres: 0.1875}}
      })
      assert.partialDeepStrictEqual(inspectShape({index: swapped, world: stacked.world}), {
        wall: {unavailable: 'Inside test undecided: work limit or ambiguous geometry.'}
      })
      assert.partialDeepStrictEqual(rounded(inspectShape(small, [bounds.stride])), {
        faces: [{crease: {degrees: 125.26439, neighbor: 2}}]
      })
      assert.partialDeepStrictEqual(rounded(result), {
        faces: [{crease: {degrees: 125.26439, neighbor: 2}, face: 3, measuredEdges: 3}],
        wall: {minSpan: {face: 3, metres: 0.1875, opposite: 2}}
      })
    }),
    // A U with 0.3 to 0.33 m walls around a 0.12 m air gap. Face 26's chord meets x=0.3 in face 22.
    test('a gap between prongs is not a wall, and reordering faces only remaps IDs', () => {
      const prism = solid(fixture.prism),
        {index} = fixture.prism,
        turned = [...index.slice(bounds.half), ...index.slice(bounds.none, bounds.half)]
      assert.partialDeepStrictEqual(rounded(inspectShape(prism)), {wall: {minSpan: {metres: 0.3}}})
      assert.partialDeepStrictEqual(rounded(inspectShape(prism, [bounds.outer])), {
        wall: {minSpan: {metres: 0.3, opposite: 22}}
      })
      for (let face = bounds.none; face < bounds.faces; face += bounds.unit) {
        const after = inspectShape({index: turned, world: prism.world}, [(face + bounds.swap) % bounds.faces])
        assert.equal(JSON.stringify(after, unturned), JSON.stringify(inspectShape(prism, [face])))
      }
    }),
    test('open, degenerate and over-shared edges limit only what they touch', () => {
      for (const {degenerate, measured, mesh} of [
        {degenerate: 0, measured: '2,2,2', mesh: fixture.open},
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
        unavailable = 'Inside test undecided: work limit or ambiguous geometry.'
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
      for (const faces of [
        ...fixture.badSelections,
        Object.assign([], {1: bounds.none}),
        new Uint32Array(bounds.unit)
      ]) {
        assert.deepEqual(Reflect.apply(inspectShape, bounds, [tetrahedron, faces]), {unavailable})
      }
      assert.deepEqual(Reflect.apply(samplePenetration, bounds, [tetrahedron, tetrahedron]), {unavailable})
      assert.ok('unavailable' in inspectShape(shells(), tooMany))
      assert.ok(!Object.isFrozen(tooMany))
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
      assert.ok('unavailable' in samplePenetration(tetrahedron, solid(fixture.open), [bounds.none]))
      assert.ok('unavailable' in samplePenetration(solid(fixture.flat), tetrahedron, [bounds.unit]))
      assert.deepEqual(world, copy)
    })
  ]
assert.ok(verified.length)

// Caller-supplied limits, one per case, scripted in component-findings.json. GLB runs are in inspect-animation.test.mjs.
{
  const {limits: scripted} = samples,
    asked = z.object({checks: z.array(z.unknown())}),
    audit = z.object({limits: asked}),
    audited = z.object({rows: z.tuple([z.object({audit})])}),
    /** @type {(joints: unknown, faces: readonly number[], points?: readonly number[]) => Mesh} - With x axis joints. */
    body = (joints, faces, points = scripted.points) => {
      const geometry = new BufferGeometry(),
        mesh = new Mesh(geometry),
        {data} = z.array(z.tuple([z.string(), z.coerce.string()]).readonly()).safeParse(joints),
        weights = new Float32Array(z.array(z.number()).parse(scripted.points.flatMap(() => scripted.lanes)))
      geometry.setAttribute('position', new BufferAttribute(new Float32Array(points), bounds.stride))
      geometry.setIndex([...faces])
      if (data) {
        const bones = data.map(([name, along]) => {
          const bone = Object.assign(new Bone(), {name})
          bone.translateX(Number(along))
          bone.updateMatrixWorld()
          return bone
        })
        Object.assign(mesh, {skeleton: {bones}})
        geometry.setAttribute(
          'skinIndex',
          new BufferAttribute(new Uint8Array(weights.length), weights.BYTES_PER_ELEMENT)
        )
        geometry.setAttribute('skinWeight', new BufferAttribute(weights, weights.BYTES_PER_ELEMENT))
      }
      return mesh
    },
    entries = z.looseObject({
      against: z.string().optional(),
      check: z.unknown(),
      faces: z.array(z.number()).default(scripted.faces),
      limits: z.looseObject({}),
      name: z.string(),
      other: z.unknown().optional(),
      own: z.unknown().optional(),
      points: z.array(z.number()).optional(),
      zone: z.string().optional()
    }),
    /** @type {(entry: unknown, limits?: unknown, audited?: boolean) => unknown} - The first mesh is inspected. */
    inspect = (entry, limits, wanted = true) => {
      const group = new Group(),
        {against, faces, other, own, points, zone} = entries.parse(entry)
      group.add(body(own, faces, points), body(other, scripted.faces))
      group.updateMatrixWorld()
      return inspectFigure(
        {body: {}, stage: {figure: {group}}},
        Object.freeze({against, audit: wanted, id: 'figure/0', limits, zone})
      )
    }

  for (const entry of scripted.cases) {
    const sent = JSON.stringify(entry),
      {check, limits, name} = entries.parse(entry),
      [{audit: found}] = audited.parse(inspect(entry, limits)).rows
    assert.deepEqual(rounded(found.limits.checks), [check], name)
    assert.equal(JSON.stringify(entry), sent, name)
  }

  // No survey can be synthesised, so the anatomy reader is supplied to the diagnosis directly.
  {
    const [bare, past] = scripted.cases,
      [row] = z.object({rows: z.tuple([z.looseObject({})])}).parse(inspect(bare, {}, false)).rows,
      surface = {index: scripted.faces, world: new Float32Array(scripted.points)}
    for (const {check, limits, name, ratio} of scripted.bodies) {
      const anatomy = () => Object.assign(scripted.anatomy, {waistHipRatio: ratio}),
        result = diagnose('editor', row, Object.assign(surface, {anatomy}), {limits}, [])
      assert.deepEqual(rounded(audit.parse(result).limits.checks), [check], name)
    }

    // A neighbor over the vertex cap is not read, although its rig would give a distance.
    {
      const {check, limits, vertices} = scripted.oversized,
        bones = {names: ['hand_l'], origins: [scripted.points.slice(bounds.none, bounds.stride)]},
        /** @type {(detail: unknown, store: (data: object) => unknown) => unknown} */
        read = (_detail, store) => store({rig: bones, world: surface.world}),
        result = diagnose('editor', row, surface, {against: 'big', limits}, [{id: 'big', read, vertices}])
      assert.deepEqual(rounded(audit.parse(result).limits.checks), [check])
    }

    // Without limits the report is unchanged.
    {
      const {limits} = entries.parse(past),
        held = z.object({audit: z.custom()}),
        plain = JSON.stringify(inspect(past)),
        stripped = inspect(past, limits),
        {
          rows: [kept]
        } = z.object({rows: z.tuple([held])}).parse(stripped)
      Reflect.deleteProperty(new Object(kept.audit), 'limits')
      assert.ok(!plain.includes('"limits"'))
      assert.equal(JSON.stringify(stripped), plain)
    }
  }
}
