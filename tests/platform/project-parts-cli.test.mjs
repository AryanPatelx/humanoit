import {mkdir, mkdtemp, readFile, rm, stat, symlink, truncate, writeFile} from 'node:fs/promises'
import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import {inspectGLB} from '../../scripts/inspect-glb.mjs'
import {normalizeWardrobe} from '../../src/clothing/wardrobe.js'
import os from 'node:os'
import {startReplacement} from '../../src/clothing/project-parts.ts'
import {writeGlb} from '../../src/rig/sparse.js'

const checkout = `${import.meta.dirname}/../..`,
  cli = `${checkout}/scripts/fit/rigid-parts.mts`,
  // Two faces of the quad in the shared accessor. Vertex 1 is unused.
  corners = Object.values({c0: 0, c1: 2, c2: 3, c3: 2, c4: 4, c5: 3}),
  factors = {
    baseColorFactor: Object.values({f0: 0.5, f1: 0.25, f2: 0, f3: 1}),
    metallicFactor: 0.25,
    roughnessFactor: 0.75
  },
  label = 'Crown plate',
  layout = {items: 1, xyz: 3},
  /** @type {(text: string) => number[]} */
  list = text => text.split(' ').map(Number),
  mapping = new Float32Array(list('0 0 0.5 0.5 0.25 0 0 0.75 0.25 0.75')),
  // Metres: quad a, c, d, e with an unused vertex b.
  metres = new Float32Array(list('0 0 0 0.125 0.125 0.125 0.25 0 0 0 0.5 0 0.25 0.5 0')),
  // Node 0 is plain. Node 1 is mirrored in X and moved.
  /** @type {(moved?: Readonly<Partial<Record<string, number>>>, mapped?: boolean) => Uint8Array} */
  model = (moved = {}, mapped = true) => {
    const attributes = {POSITION: 0},
      count = metres.length / layout.xyz,
      positions = metres.map((value, at) => moved[at] ?? value),
      stream = new Uint8Array([
        ...new Uint8Array(positions.buffer),
        ...new Uint8Array(mapping.buffer),
        ...new Uint8Array(corners)
      ])
    if (mapped) {
      Object.assign(attributes, {TEXCOORD_0: 1})
    }
    return writeGlb(
      {
        accessors: [
          {bufferView: 0, componentType: 5126, count, type: 'VEC3'},
          {bufferView: 1, componentType: 5126, count, type: 'VEC2'},
          {bufferView: 2, componentType: 5121, count: corners.length, type: 'SCALAR'}
        ],
        asset: {version: '2.0'},
        bufferViews: [
          {buffer: 0, byteLength: metres.byteLength},
          {buffer: 0, byteLength: mapping.byteLength, byteOffset: metres.byteLength},
          {buffer: 0, byteLength: corners.length, byteOffset: metres.byteLength + mapping.byteLength}
        ],
        buffers: [{byteLength: stream.byteLength}],
        materials: [{pbrMetallicRoughness: factors}],
        meshes: [{primitives: [{attributes, indices: 2, material: 0}]}],
        nodes: [{mesh: 0}, {mesh: 0, scale: list('-1 1 1'), translation: list('0.5 0.25 0')}],
        scene: 0,
        scenes: [{nodes: Object.values({n0: 0, n1: 1})}]
      },
      stream
    )
  },
  // The sRGB encoding of the linear factors.
  paint = {color: '#bc8900', metalness: 0.25, roughness: 0.75},
  permissions = {owner: 0o600, span: 0o1000},
  /** @type {(input: unknown) => import('../../src/clothing/project-parts.ts').Wardrobe} */
  reopen = input => {
    const wardrobe = normalizeWardrobe(input)
    assert.ok(wardrobe)
    return wardrobe
  },
  /** @type {(args: readonly string[]) => Readonly<{status: number | null, stderr: string, stdout: string}>} */
  run = args => childProcess.spawnSync(globalThis.process.execPath, [cli, ...args], {encoding: 'utf8'}),
  scratch = await mkdtemp(`${os.tmpdir()}/rigid-parts-`),
  // Named after the scratch folder, so it cannot hit a file of the user's.
  strayOutput = `${checkout}/${scratch.slice(scratch.lastIndexOf('rigid-parts-'))}.garment.json`,
  triangles = model(),
  unit = `${scratch}/source.glb`,
  unmapped = model({}, false),
  /** @type {(id: string, moved?: Readonly<Record<string, number>>, mapped?: boolean) => string} */
  whichPart = (id, moved, mapped) => {
    const listing = JSON.stringify(inspectGLB(model(moved, mapped), {id}))
    return String(/p[\da-f]{16}-\d+/u.exec(listing))
  }

try {
  await Promise.all([writeFile(unit, triangles), writeFile(`${scratch}/bare.glb`, unmapped)])

  // Plain, mirrored, fitted and unmapped exports in native units. The source stays unchanged.
  {
    // The quad faces +Z. Mirroring X reverses each face's turn, so swapping its last two corners restores +Z.
    const bare = `${scratch}/bare.glb`,
      flipped = Object.values({c0: 0, c1: 2, c2: 1, c3: 1, c4: 2, c5: 3}),
      ids = new Set(),
      kept = Object.values({c0: 0, c1: 1, c2: 2, c3: 1, c4: 3, c5: 2}),
      mask = `${scratch}/mask.json`,
      // Vertices a, c, d and e of the mirrored node.
      mirrored = list('500 250 0 250 250 0 500 750 0 250 750 0'),
      plain = list('0 0 0 250 0 0 0 500 0 250 500 0'),
      reads = [],
      shapes = [
        {indices: kept, joint: 'head', node: '0', positions: plain, source: unit, type: 'projectProp'},
        {indices: flipped, joint: 'head', node: '1', positions: mirrored, source: unit, type: 'projectProp'},
        {indices: kept, joint: 'garment', node: '0', positions: plain, source: unit, type: 'projectGarment'},
        {indices: kept, joint: 'head', node: '0', positions: plain, source: bare, type: 'projectProp'},
        // The mask lists face 1 (c, e, d). Mirroring reverses each side's one triangle.
        {
          extra: [mask, 'selected'],
          indices: list('0 2 1'),
          joint: 'head',
          node: '1',
          positions: list('250 250 0 250 750 0 500 750 0'),
          source: unit,
          suffix: '-m6b86b273ff34',
          type: 'projectProp',
          uv: list('250 0 250 750 0 750')
        },
        {
          extra: [mask, 'rest'],
          indices: list('0 2 1'),
          joint: 'garment',
          node: '1',
          positions: list('500 250 0 250 250 0 500 750 0'),
          source: unit,
          suffix: '-r6b86b273ff34',
          type: 'projectGarment',
          uv: list('0 0 250 0 0 750')
        }
      ],
      thousandths = Object.values({au: 0, av: 0, bu: 250, bv: 0, cu: 0, cv: 750, du: 250, dv: 750})
    await writeFile(mask, JSON.stringify({faces: list('1'), id: whichPart('node:1/primitive:0')}))
    for (const [at, shape] of shapes.entries()) {
      const {extra = [], joint, node, source, suffix} = shape,
        id = `node:${node}/primitive:0`,
        output = `${scratch}/${String(at)}.garment.json`,
        partId = whichPart(id, {}, source !== bare),
        {status, stderr, stdout} = run([source, id, partId, joint, label, output, ...extra])
      assert.deepEqual([status, stderr], [0, ''])
      if (typeof suffix === 'string') {
        assert.deepEqual(JSON.parse(stdout), {id: `${partId}${suffix}`, sharedVertices: 2, triangles: 1})
      } else {
        assert.equal(stdout, '')
      }
      reads.push(Promise.all([Promise.resolve(shape), readFile(output, 'utf8'), stat(output)]))
    }
    for (const [
      {indices, joint, node, positions, source, suffix = '', type, uv = thousandths},
      text,
      {mode}
    ] of await Promise.all(reads)) {
      const region = `${whichPart(`node:${node}/primitive:0`, {}, source !== bare)}${suffix}`,
        shape = {indices, positions, region},
        wardrobe = reopen(JSON.parse(text)),
        written = {parts: [shape], version: 1}
      if (source === unit) {
        Object.assign(shape, {uv})
      }
      if (joint !== 'garment') {
        Object.assign(written, {anchor: joint})
      }
      assert.deepEqual(
        [wardrobe.items.length, Reflect.get(wardrobe.items[0] ?? {}, 'geometry')],
        [layout.items, written]
      )
      assert.partialDeepStrictEqual(wardrobe.items[0], {
        name: label,
        regions: {[region]: {material: paint}, whole: {material: paint}},
        type
      })
      ids.add(String(Reflect.get(wardrobe.items[0] ?? {}, 'id')))
      // Windows has no owner-only mode bits.
      assert.ok(globalThis.process.platform === 'win32' || mode % permissions.span === permissions.owner)
    }
    // Room rendering needs unique item ids, even for exports of one part.
    assert.equal(ids.size, shapes.length)
    assert.deepEqual([...(await readFile(unit))], [...triangles], 'source unchanged')
  }

  // The exported packet replaces only the selected worn layer.
  {
    const packet = await readFile(`${scratch}/0.garment.json`, 'utf8'),
      /** @type {(text: string) => {items: [{geometry: object, regions: object}]}} */
      parsePacket = JSON.parse,
      {
        items: [exported]
      } = parsePacket(packet),
      rigid = {scale: 135, turn: 18},
      shelf = {
        geometry: {
          anchor: 'head',
          parts: [{indices: list('0 1 2'), positions: list('0 0 0 9 0 0 0 9 0'), region: 'panel'}],
          version: 1
        },
        id: 'neighbor',
        name: 'Brooch',
        type: 'projectProp'
      },
      slot = {geometry: shelf.geometry, id: 'kept', name: 'Worn crown', type: 'projectProp'},
      worn = reopen({
        items: [shelf, Object.assign(globalThis.structuredClone(slot), {regions: {whole: {fit: rigid}}})],
        selected: 'kept',
        version: 1
      }),
      yielded = await startReplacement(worn)(new globalThis.File([packet], 'crown.garment.json'))
    assert.equal(yielded.items[0], worn.items[0])
    // The slot keeps its identity and fit, and takes the packet's geometry and finish.
    Object.assign(slot, {
      geometry: exported.geometry,
      regions: Object.assign(globalThis.structuredClone(exported.regions), {
        whole: {fit: rigid, material: paint}
      })
    })
    assert.deepEqual(yielded, reopen({items: [shelf, slot], selected: 'kept', version: 1}))
  }

  // Every refusal exits nonzero, names its reason and writes nothing.
  {
    const broken = `${scratch}/broken.glb`,
      // Vertex c beyond 2 m, and vertex d moved onto a, which flattens one face.
      huge = `${scratch}/huge.glb`,
      id = 'node:0/primitive:0',
      inRepository = `${scratch}/repository/refused.garment.json`,
      // One byte over the reader limit, and one character over the label limit.
      limits = {bytes: 134_217_729, emoji: 41, label: 81},
      link = `${scratch}/linked.glb`,
      linkable = globalThis.process.platform !== 'win32',
      moved = {far: {6: 2.5}, flat: {10: 0}},
      output = `${scratch}/refused.garment.json`,
      pending = [],
      // Positions in the command line.
      places = {joint: 3, label: 4, output: 5, partId: 2, source: 0},
      planned = [unit, id, whichPart(id), 'head', label, output],
      refusals = [
        {reason: /supported object joint/u, words: planned.with(places.joint, 'tail')},
        {reason: /clothing as projectGarment/u, words: planned.with(places.label, 'Jacket')},
        {reason: /Give a label/u, words: planned.with(places.label, '  ')},
        {reason: /up to 80 characters/u, words: planned.with(places.label, 'x'.repeat(limits.label))},
        // 41 emoji are 41 code points but 82 UTF-16 units.
        {reason: /up to 80 characters/u, words: planned.with(places.label, '😀'.repeat(limits.emoji))},
        {reason: /outside source/u, words: planned.with(places.source, cli)},
        // Windows needs privileges to link, so it repeats the direct path.
        {
          reason: /outside source/u,
          words: planned.with(places.source, String([cli, link][Number(linkable)]))
        },
        {reason: /stale selection/u, words: planned.with(places.partId, 'p0000000000000000-0')},
        {reason: /Expected a valid GLB 2\.0 file\./u, words: planned.with(places.source, broken)},
        {reason: /The file was not read/u, words: planned.with(places.source, huge)},
        {
          reason: /Invalid project mesh coordinates/u,
          words: [`${scratch}/far.glb`, id, whichPart(id, moved.far), 'head', label, output]
        },
        {
          reason: /Remove degenerate project mesh triangles/u,
          words: [`${scratch}/flat.glb`, id, whichPart(id, moved.flat), 'head', label, output]
        },
        {reason: /outside source/u, words: planned.with(places.output, strayOutput)},
        {reason: /outside source repositories/u, words: planned.with(places.output, inRepository)},
        {reason: /Name the output/u, words: planned.with(places.output, `${scratch}/refused.json`)},
        {reason: /EEXIST/u, words: planned.with(places.output, `${scratch}/taken.garment.json`)},
        {reason: /Use: source\.glb/u, words: [unit]},
        {reason: /selected or rest/u, words: [...planned, `${scratch}/mask.json`]},
        // The mask belongs to the mirrored node.
        {reason: /Wrong or stale mask/u, words: [...planned, `${scratch}/mask.json`, 'rest']},
        {reason: /mask up to 2 MB/u, words: [...planned, huge, 'rest']},
        {reason: /outside source/u, words: [...planned, String([cli, link][Number(linkable)]), 'rest']}
      ]
    await mkdir(`${scratch}/repository/.git`, {recursive: true})
    await Promise.all([
      writeFile(broken, 'not a GLB'),
      writeFile(huge, ''),
      writeFile(`${scratch}/far.glb`, model(moved.far)),
      writeFile(`${scratch}/flat.glb`, model(moved.flat)),
      writeFile(`${scratch}/taken.garment.json`, 'mine')
    ])
    if (linkable) {
      await symlink(cli, link)
    }
    // A sparse file, so the oversized source costs no disk space.
    await truncate(huge, limits.bytes)
    for (const {reason, words} of refusals) {
      const {status, stderr} = run(words)
      assert.notEqual(status, 0, String(reason))
      assert.match(stderr, reason)
    }
    for (const file of [output, strayOutput, inRepository, `${scratch}/refused.json`]) {
      pending.push(assert.rejects(readFile(file), {code: 'ENOENT'}))
    }
    await Promise.all(pending)
    assert.equal(await readFile(`${scratch}/taken.garment.json`, 'utf8'), 'mine')
    assert.deepEqual([...(await readFile(unit))], [...triangles], 'source unchanged')
  }
} finally {
  await Promise.all([rm(scratch, {force: true, recursive: true}), rm(strayOutput, {force: true})])
}
