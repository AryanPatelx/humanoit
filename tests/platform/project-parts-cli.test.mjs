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
  mapping = new Float32Array(list('0 0 0.5 0.5 0.25 0 0 0.75 0.25 0.75 0.5 0.5 1 0.5 0.5 1')),
  // Metres: quad a, c, d, e with an unused vertex b, then triangle f, g, h. f repeats a's position.
  metres = new Float32Array(
    list('0 0 0 0.125 0.125 0.125 0.25 0 0 0 0.5 0 0.25 0.5 0 0 0 0 0.5 0 0 0 0.25 0')
  ),
  // Node 0 is plain. Node 1 is mirrored in X and moved.
  /** @type {(moved?: Readonly<Partial<Record<string, number>>>, mapped?: boolean, faces?: readonly number[]) => Uint8Array} */
  model = (moved = {}, mapped = true, faces = corners) => {
    const attributes = {POSITION: 0},
      count = metres.length / layout.xyz,
      positions = metres.map((value, at) => moved[at] ?? value),
      stream = new Uint8Array([
        ...new Uint8Array(positions.buffer),
        ...new Uint8Array(mapping.buffer),
        ...new Uint8Array(faces)
      ])
    if (mapped) {
      Object.assign(attributes, {TEXCOORD_0: 1})
    }
    return writeGlb(
      {
        accessors: [
          {bufferView: 0, componentType: 5126, count, type: 'VEC3'},
          {bufferView: 1, componentType: 5126, count, type: 'VEC2'},
          {bufferView: 2, componentType: 5121, count: faces.length, type: 'SCALAR'}
        ],
        asset: {version: '2.0'},
        bufferViews: [
          {buffer: 0, byteLength: metres.byteLength},
          {buffer: 0, byteLength: mapping.byteLength, byteOffset: metres.byteLength},
          {buffer: 0, byteLength: faces.length, byteOffset: metres.byteLength + mapping.byteLength}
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
  // Islands list deterministically and export like the mask of their faces. Refusals write nothing.
  {
    const apart = list('0 2 3 5 6 7 2 4 3'),
      bytes = model({}, true, apart),
      island = `${scratch}/islands.glb`,
      joined = `${scratch}/joined.glb`,
      output = `${scratch}/island-refused.garment.json`,
      /** @type {(source: string, node: string) => string} */
      partOf = (source, node) => {
        const faces = source === island ? apart : [...apart, ...list('4 6 7')]
        return String(
          /p[\da-f]{16}-\d+/u.exec(
            JSON.stringify(inspectGLB(model({}, true, faces), {id: `node:${node}/primitive:0`}))
          )
        )
      },
      pending = [],
      /** @type {(text: string) => Readonly<{id: string}>} */
      parseRow = JSON.parse,
      /** @type {(file: string) => Promise<unknown>} */
      pieceOf = async file => {
        const text = await readFile(file, 'utf8'),
          {items} = reopen(JSON.parse(text))
        /** @type {unknown} */
        const geometry = Reflect.get(items[0] ?? {}, 'geometry')
        return geometry
      },
      // SHA-256 prefixes of the face lists "0,2" and "1".
      tags = {plate: '-ma7841ea775e1', tip: '-m6b86b273ff34'},
      shapes = {
        0: [
          {
            bounds: [list('0 0 0'), list('0.25 0.5 0')],
            indices: list('0 1 2 1 3 2'),
            positions: list('0 0 0 250 0 0 0 500 0 250 500 0'),
            tag: tags.plate,
            triangles: 2,
            uv: list('0 0 250 0 0 750 250 750')
          },
          {
            bounds: [list('0 0 0'), list('0.5 0.25 0')],
            indices: list('0 1 2'),
            positions: list('0 0 0 500 0 0 0 250 0'),
            tag: tags.tip,
            triangles: 1,
            uv: list('500 500 1000 500 500 1000')
          }
        ],
        // Mirrored in X, so each face turns over.
        1: [
          {
            bounds: [list('0.25 0.25 0'), list('0.5 0.75 0')],
            indices: list('0 2 1 1 2 3'),
            positions: list('500 250 0 250 250 0 500 750 0 250 750 0'),
            tag: tags.plate,
            triangles: 2,
            uv: list('0 0 250 0 0 750 250 750')
          },
          {
            bounds: [list('0 0.25 0'), list('0.5 0.5 0')],
            indices: list('0 2 1'),
            positions: list('500 250 0 0 250 0 500 500 0'),
            tag: tags.tip,
            triangles: 1,
            uv: list('500 500 1000 500 500 1000')
          }
        ]
      }
    await Promise.all([
      writeFile(island, bytes),
      writeFile(joined, model({}, true, [...apart, ...list('4 6 7')])),
      writeFile(`${scratch}/empty.json`, ''),
      writeFile(`${scratch}/island-mask.json`, JSON.stringify({faces: list('0 2'), id: partOf(island, '0')}))
    ])
    for (const [node, rows] of Object.entries(shapes)) {
      const id = `node:${node}/primitive:0`,
        owner = partOf(island, node),
        listed = run([island, id, owner])
      assert.deepEqual([listed.status, listed.stderr], [0, ''])
      assert.equal(run([island, id, owner]).stdout, listed.stdout)
      const printed = listed.stdout.trim().split('\n')
      assert.equal(printed.length, rows.length)
      for (const [at, {bounds, indices, positions, tag, triangles: count, uv}] of rows.entries()) {
        assert.deepEqual(parseRow(String(printed[at])), {
          id: `${owner}${tag}`,
          triangles: count,
          worldBounds: bounds
        })
        const region = `${owner}${tag}`,
          file = `${scratch}/island-${node}-${String(at)}.garment.json`,
          {status, stdout} = run([island, id, region, 'head', label, file])
        assert.equal(status, 0)
        assert.deepEqual(JSON.parse(stdout), {id: region, sharedVertices: 0, triangles: count})
        pending.push(
          Promise.all([
            pieceOf(file),
            Promise.resolve({anchor: 'head', parts: [{indices, positions, region, uv}], version: 1})
          ])
        )
      }
    }
    // The same faces from a hand-written mask give the same piece.
    const id = 'node:0/primitive:0',
      masked = `${scratch}/island-masked.garment.json`,
      owner = partOf(island, '0'),
      region = `${owner}${tags.plate}`
    assert.equal(
      run([island, id, owner, 'head', label, masked, `${scratch}/island-mask.json`, 'selected']).status,
      0
    )
    pending.push(Promise.all([pieceOf(masked), pieceOf(`${scratch}/island-0-0.garment.json`)]))
    for (const [actual, expected] of await Promise.all(pending)) {
      assert.deepEqual(actual, expected)
    }
    // A bridging face makes one island, which keeps the part's own ID.
    const bridged = run([joined, id, partOf(joined, '0')])
    assert.equal(parseRow(bridged.stdout).id, partOf(joined, '0'))
    const words = [island, id, region, 'head', label, output]
    for (const {args, reason} of [
      {args: words.with(2, `${owner}-m000000000000`), reason: /Unknown island/u},
      {args: words.with(2, `${region}-m000000000000`), reason: /Unknown island/u},
      {args: words.with(0, joined), reason: /stale selection/u},
      {args: words.with(1, 'node:1/primitive:0'), reason: /stale selection/u},
      {args: [...words, `${scratch}/island-mask.json`, 'selected'], reason: /not both/u},
      {args: [island, id, owner, 'head'], reason: /Use: source\.glb/u},
      {args: [island, id, region], reason: /Use: source\.glb/u},
      {args: [...words.with(2, owner), `${scratch}/empty.json`, 'selected'], reason: /JSON/u}
    ]) {
      const {status, stderr} = run(args)
      assert.notEqual(status, 0, String(reason))
      assert.match(stderr, reason)
    }
    await assert.rejects(readFile(output), {code: 'ENOENT'})
    assert.deepEqual([...(await readFile(island))], [...bytes], 'source unchanged')
  }
  // Join: split a seamless octahedron, change the top, put it back.
  {
    // Vertex 0 is the top and 5 the bottom. Faces 0 to 3 are the top half, wound outward.
    const faces = list('0 2 1 0 3 2 0 4 3 0 1 4 5 1 2 5 2 3 5 3 4 5 4 1'),
      joinLabel = 'Joined',
      top = 'node:0/primitive:0',
      /** @type {(used: readonly number[]) => Uint8Array} */
      solid = used => {
        const points = new Float32Array(list('0 0.25 0 0.25 0 0 0 0 0.25 -0.25 0 0 0 0 -0.25 0 -0.25 0')),
          uvs = new Float32Array(list('0 0 0.1 0.2 0.3 0.4 0.5 0.6 0.7 0.8 1 1'))
        return writeGlb(
          {
            accessors: [
              {bufferView: 0, componentType: 5126, count: 6, type: 'VEC3'},
              {bufferView: 1, componentType: 5126, count: 6, type: 'VEC2'},
              {bufferView: 2, componentType: 5121, count: used.length, type: 'SCALAR'}
            ],
            asset: {version: '2.0'},
            bufferViews: [
              {buffer: 0, byteLength: points.byteLength},
              {buffer: 0, byteLength: uvs.byteLength, byteOffset: points.byteLength},
              {buffer: 0, byteLength: used.length, byteOffset: points.byteLength + uvs.byteLength}
            ],
            buffers: [{byteLength: points.byteLength + uvs.byteLength + used.length}],
            materials: [{pbrMetallicRoughness: factors}],
            meshes: [{primitives: [{attributes: {POSITION: 0, TEXCOORD_0: 1}, indices: 2, material: 0}]}],
            nodes: [{mesh: 0}],
            scene: 0,
            scenes: [{nodes: [0]}]
          },
          new Uint8Array([...new Uint8Array(points.buffer), ...new Uint8Array(uvs.buffer), ...used])
        )
      },
      /** @typedef {Readonly<{indices: readonly number[], positions: readonly number[], region: string, uv: readonly number[]}>} Piece */
      /** @typedef {Readonly<{material: Readonly<{color: string}>, fit: Readonly<{scale: number}>}>} Finish */
      /** @typedef {Readonly<{geometry: Readonly<{anchor: string, parts: readonly Piece[]}>, regions: Readonly<Record<string, Finish>>}>} Item */
      /** @typedef {Readonly<{items: readonly [Item]}>} Doc */
      /** @type {(file: string) => Promise<Doc>} */
      load = async file => {
        /** @type {(text: string) => Doc} */
        const parse = JSON.parse
        return parse(await readFile(file, 'utf8'))
      },
      /** @type {(file: string) => Promise<readonly Piece[]>} */
      piecesIn = async file => {
        const {items} = reopen(await load(file))
        /** @type {(value: unknown) => value is Item['geometry']} */
        const shaped = value => typeof value === 'object' && value !== null && 'parts' in value,
          /** @type {unknown} */
          geometry = Reflect.get(items[0] ?? {}, 'geometry')
        assert.ok(shaped(geometry))
        return geometry.parts
      },
      // Each triangle as its corners, rotated to start at the least one, so winding is kept.
      /** @type {(pieces: readonly Piece[]) => string[]} */
      triangleSet = pieces =>
        pieces
          .flatMap(({indices, positions, uv}) =>
            Array.from({length: indices.length / layout.xyz}, (_value, face) => {
              const found = indices
                .slice(face * layout.xyz, (face + 1) * layout.xyz)
                .map(vertex =>
                  String([
                    positions.slice(vertex * layout.xyz, (vertex + 1) * layout.xyz),
                    uv.slice(vertex * 2, (vertex + 1) * 2)
                  ])
                )
              return found
                .map((_corner, turn) => [...found.slice(turn), ...found.slice(0, turn)].join(' '))
                .toSorted()[0]
            })
          )
          .map(String)
          .toSorted(),
      /** @type {(pieces: readonly Piece[]) => number[]} */
      boundsOf = pieces => {
        const points = pieces.flatMap(({positions}) => positions)
        return [0, 1, 2].flatMap(axis => {
          const values = points.filter((_value, at) => at % layout.xyz === axis)
          return [Math.min(...values), Math.max(...values)]
        })
      },
      // Edges by position that are not walked exactly once in each direction.
      /** @type {(pieces: readonly Piece[]) => number} */
      openCount = pieces => {
        /** @type {Map<string, number>} */
        const balance = new Map(),
          /** @type {Map<string, number>} */
          uses = new Map()
        for (const {indices, positions} of pieces) {
          const ends = indices.map(vertex =>
            String(positions.slice(vertex * layout.xyz, (vertex + 1) * layout.xyz))
          )
          for (const [at, from] of ends.entries()) {
            const to = String(ends[at % layout.xyz === 2 ? at - 2 : at + 1]),
              key = [from, to].toSorted().join(' ')
            uses.set(key, (uses.get(key) ?? 0) + 1)
            balance.set(key, (balance.get(key) ?? 0) + (from < to ? 1 : -1))
          }
        }
        return [...uses.keys()].filter(key => uses.get(key) !== 2 || balance.get(key) !== 0).length
      },
      /** @type {(name: string, used: readonly number[], mask: string) => Promise<Readonly<{part: string, rest: string, whole: string}>>} */
      split = async (name, used, mask) => {
        const source = `${scratch}/${name}.glb`,
          files = {
            part: `${scratch}/${name}-part.garment.json`,
            rest: `${scratch}/${name}-rest.garment.json`,
            whole: `${scratch}/${name}-whole.garment.json`
          },
          partId = String(/p[\da-f]{16}-\d+/u.exec(JSON.stringify(inspectGLB(solid(used), {id: top})))),
          maskFile = `${scratch}/${name}-mask.json`,
          words = [source, top, partId, 'head', label]
        await Promise.all([
          writeFile(source, solid(used)),
          writeFile(maskFile, JSON.stringify({faces: list(mask), id: partId}))
        ])
        for (const args of [
          [...words, files.part, maskFile, 'selected'],
          [...words, files.rest, maskFile, 'rest'],
          [...words, files.whole]
        ]) {
          assert.equal(run(args).status, 0)
        }
        return files
      },
      /** @type {(file: string, patch: (item: Item) => object, from: string) => Promise<string>} */
      edited = async (file, patch, from) => {
        const doc = await load(from),
          [item] = doc.items,
          target = `${scratch}/${file}.garment.json`,
          items = [Object.assign(globalThis.structuredClone(item), patch(item))]
        await writeFile(target, JSON.stringify(Object.assign(globalThis.structuredClone(doc), {items})))
        return target
      },
      // Change the first piece of the packet.
      /** @type {(change: (piece: Piece) => object) => (item: Item) => Readonly<{geometry: object}>} */
      reshaped = change => item => {
        const {parts} = item.geometry,
          [piece] = parts
        assert.ok(piece)
        const changed = Object.assign(globalThis.structuredClone(piece), change(piece))
        return {
          geometry: Object.assign(globalThis.structuredClone(item.geometry), {parts: parts.with(0, changed)})
        }
      },
      // Move one lane of the first cut vertex.
      /** @type {(lane: number, by: number) => (item: Item) => Readonly<{geometry: object}>} */
      nudged = (lane, by) =>
        reshaped(({positions}) => {
          const cut = positions.findIndex((value, at) => at % layout.xyz === 0 && value === 250)
          return {positions: positions.with(cut + lane, Number(positions[cut + lane]) + by)}
        }),
      /** @type {(args: readonly string[]) => readonly string[]} */
      joinWords = ([rest, part, output, original]) => {
        const words = [String(rest), 'join', String(part), 'head', joinLabel, String(output)]
        if (original === undefined) {
          return words
        }
        return [...words, original]
      },
      /** @type {(files: readonly string[], openEdges?: number) => Promise<readonly Piece[]>} */
      joinOk = async (files, openEdges = 0) => {
        const {status, stderr, stdout} = run(joinWords(files))
        assert.deepEqual([status, stderr], [0, ''])
        assert.deepEqual(JSON.parse(stdout), {openEdges})
        const pieces = await piecesIn(String(files[2]))
        return pieces
      },
      /** @type {(files: readonly string[]) => Promise<readonly string[]>} */
      textsOf = async files => {
        const texts = await Promise.all(
          files.map(async file => {
            const text = await readFile(file, 'utf8')
            return text
          })
        )
        return texts
      },
      {part, rest, whole} = await split('closed', faces, '0 1 2 3'),
      [restPiece] = await piecesIn(rest),
      rebuilt = await edited(
        'rebuilt',
        item => {
          const region = String(item.geometry.parts[0]?.region),
            recolored = {fit: item.regions[region]?.fit, material: {color: '#123456'}}
          // Only the top vertex has this height.
          const raise = reshaped(({positions}) => ({
            positions: positions.map((value, at) => {
              if (at % layout.xyz === 1 && value === 250) {
                return 320
              }
              return value
            })
          }))
          return Object.assign(raise(item), {
            regions: Object.assign(globalThis.structuredClone(item.regions), {[region]: recolored})
          })
        },
        part
      )
    assert.ok(restPiece)

    // A changed interior leaves no open cut, an exact remainder and two materials.
    {
      const output = `${scratch}/changed.garment.json`,
        inputs = await textsOf([rest, rebuilt]),
        pieces = await joinOk([rest, rebuilt, output]),
        [kept, added] = pieces,
        rebuiltPieces = await piecesIn(rebuilt),
        {items} = await load(output)
      assert.equal(openCount(pieces), 0)
      assert.deepEqual(kept, restPiece)
      assert.deepEqual(triangleSet(pieces.slice(1)), triangleSet(rebuiltPieces))
      assert.equal(added?.positions.includes(320), true)
      assert.deepEqual(
        pieces.map(({region}) => items[0].regions[region]?.material.color),
        [paint.color, '#123456']
      )
      assert.deepEqual(await textsOf([rest, rebuilt]), inputs)

      // The joined packet replaces a worn layer and leaves its neighbor.
      const slot = {
          geometry: {anchor: 'head', parts: [restPiece], version: 1},
          id: 'kept',
          name: 'Worn gem',
          type: 'projectProp'
        },
        neighbor = Object.assign(globalThis.structuredClone(slot), {id: 'neighbor', name: 'Brooch'}),
        worn = reopen({items: [neighbor, slot], selected: 'kept', version: 1}),
        text = await readFile(output, 'utf8'),
        yielded = await startReplacement(worn)(new globalThis.File([text], 'joined.garment.json'))
      assert.equal(yielded.items[0], worn.items[0])
      assert.deepEqual(
        [yielded.items[1]?.id, yielded.items[1]?.name, Reflect.get(yielded.items[1] ?? {}, 'geometry')],
        ['kept', 'Worn gem', {anchor: 'head', parts: pieces, version: 1}]
      )
    }

    // An unmodified rejoin is the whole export.
    {
      const pieces = await joinOk([rest, part, `${scratch}/same.garment.json`]),
        original = await piecesIn(whole)
      assert.deepEqual(triangleSet(pieces), triangleSet(original))
      assert.deepEqual(boundsOf(pieces), boundsOf(original))
    }

    // A surface's own opening stays open only when the original part says it is not the cut.
    await Promise.all(
      [
        {mask: '0 1 2 3', name: 'open-rest', used: faces.slice(0, -3)},
        {mask: '0 1 2', name: 'open-part', used: [...faces.slice(0, 9), ...faces.slice(12)]}
      ].map(async (/** @type {Readonly<{mask: string, name: string, used: readonly number[]}>} */ cut) => {
        const {mask, name, used} = cut
        const files = await split(name, used, mask),
          output = `${scratch}/${name}-joined.garment.json`,
          refused = run(joinWords([files.rest, files.part, output]))
        assert.notEqual(refused.status, 0)
        assert.match(refused.stderr, /boundaries do not match/u)
        await assert.rejects(readFile(output), {code: 'ENOENT'})
        const pieces = await joinOk([files.rest, files.part, output, files.part], 3),
          original = await piecesIn(files.whole)
        assert.deepEqual(triangleSet(pieces), triangleSet(original))
      })
    )

    // Drift inside the tolerance snaps to the remainder, which does not move.
    {
      const drift = await edited('drift', nudged(1, 0.009), part),
        pieces = await joinOk([rest, drift, `${scratch}/drifted.garment.json`])
      assert.deepEqual(pieces[0], restPiece)
      assert.equal(openCount(pieces), 0)
    }

    // Every refusal names its reason, writes nothing and leaves the inputs as they were.
    {
      const output = `${scratch}/join-refused.garment.json`,
        oversized = `${scratch}/oversized.garment.json`,
        neck = await edited(
          'neck',
          ({geometry}) => ({
            geometry: Object.assign(globalThis.structuredClone(geometry), {anchor: 'neck_01'})
          }),
          part
        ),
        scaled = await edited(
          'scaled',
          ({regions}) => ({
            regions: Object.assign(globalThis.structuredClone(regions), {
              whole: {fit: {scale: 120}, material: regions.whole?.material}
            })
          }),
          part
        ),
        moved = await edited('moved', nudged(1, 5), part),
        closed = await edited(
          'shut',
          reshaped(() => ({
            indices: list('0 1 2 0 3 1 0 2 3 1 3 2'),
            positions: list('0 0 0 9 0 0 0 9 0 0 0 9'),
            uv: list('0 0 0 0 0 0 0 0')
          })),
          part
        ),
        far = await edited(
          'unrelated',
          reshaped(({positions}) => ({positions: positions.map(value => value + 500)})),
          part
        ),
        fin = await edited(
          'fin',
          reshaped(({indices, positions, uv}) => ({
            indices: [...indices, ...indices.slice(0, 2), positions.length / layout.xyz],
            positions: [...positions, ...list('90 400 90')],
            uv: [...uv, 0, 0]
          })),
          part
        ),
        flipped = await edited(
          'flipped',
          reshaped(({indices}) => ({
            indices: indices.map((vertex, at) => {
              // Swap the last two corners of every triangle.
              const step = [0, 1, -1][at % layout.xyz] ?? 0
              return indices[at + step] ?? vertex
            })
          })),
          part
        ),
        // 13,331 loose triangles: each packet is inside the vertex budget, their sum is not.
        crowded = await edited(
          'crowded',
          ({geometry}) => {
            const loose = Array.from({length: 13_331}, (_value, at) => [
                at / 10,
                500,
                0,
                at / 10 + 1,
                500,
                0,
                at / 10,
                501,
                0
              ]),
              piece = {
                indices: Array.from({length: loose.length * layout.xyz}, (_value, at) => at),
                positions: loose.flat(),
                region: 'loose',
                uv: Array.from({length: loose.length * 6}, () => 0)
              }
            return {
              geometry: Object.assign(globalThis.structuredClone(geometry), {
                parts: [...geometry.parts, piece]
              })
            }
          },
          part
        ),
        planned = [rest, part, output],
        base = joinWords(planned),
        inputs = [rest, part, neck, scaled, moved, closed, far, fin, flipped, crowded],
        before = await textsOf(inputs)
      await writeFile(oversized, '')
      // A sparse file, one byte over the packet budget.
      await truncate(oversized, 32_000_001)
      for (const {args, reason} of [
        {args: base.with(2, neck), reason: /same mesh type, joint and rigid fit/u},
        {args: base.with(2, scaled), reason: /same mesh type, joint and rigid fit/u},
        {args: base.with(3, 'neck_01'), reason: /does not match the packets/u},
        {args: base.with(3, 'garment'), reason: /does not match the packets/u},
        {args: base.with(2, rest), reason: /same region name/u},
        {
          args: base.with(2, moved),
          reason: /2 in the remainder, 2 in the part\. Largest distance: 5\.000 mm/u
        },
        {
          args: base.with(2, closed),
          reason: /4 in the remainder, 0 in the part\. The rebuilt part has no open edge\./u
        },
        {args: [...base, far], reason: /share no open edge/u},
        {args: [...base.with(2, fin), part], reason: /not manifold/u},
        {args: base.with(2, flipped), reason: /faces the other way/u},
        {args: [...base.with(2, crowded), part], reason: /40,000 vertices/u},
        {args: base.with(2, oversized), reason: /up to 32 MB/u},
        {args: base.with(5, rest), reason: /EEXIST/u},
        {args: base.slice(0, 5), reason: /Use: source\.glb/u},
        {args: [...base, part, 'rest'], reason: /Use: source\.glb/u}
      ]) {
        const {status, stderr} = run(args)
        assert.notEqual(status, 0, String(reason))
        assert.match(stderr, reason)
      }
      await assert.rejects(readFile(output), {code: 'ENOENT'})
      assert.deepEqual(await textsOf(inputs), before)
    }
  }
} finally {
  await Promise.all([rm(scratch, {force: true, recursive: true}), rm(strayOutput, {force: true})])
}
