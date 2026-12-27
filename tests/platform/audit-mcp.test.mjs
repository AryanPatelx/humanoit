/**
 * @typedef {Readonly<{id: string, against?: string, expectedLayout?: string, extra?: boolean, path?: string}>} Request
 * @typedef {Readonly<{after: (cleanup: () => void) => void}>} Context
 * @typedef {Readonly<object>} Editor
 * @typedef {Readonly<{add: (svg: Part) => unknown, outlines: () => unknown[], tick: () => void}>} Display
 * @typedef {{
 *   append: (...parts: Part[]) => unknown,
 *   attributes: Map<string, string>,
 *   children: Part[],
 *   remove: () => unknown,
 *   setAttribute: (name: string, value: string) => unknown,
 *   style: object
 * }} Part
 */

import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  OrthographicCamera
} from 'three'
import {Client} from '@modelcontextprotocol/sdk/client/index.js'
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js'
import assert from 'node:assert/strict'
import {editorSession} from '../../src/automation/session.js'
import {mcpPorts} from '../../companion/ports.mjs'
import {mergeVertices} from 'three/addons/utils/BufferGeometryUtils.js'
import {runEditorCommand} from '../../src/automation/editor.js'
import test from 'node:test'
import {z} from 'zod'

const anEntry = z.looseObject({layout: z.string().optional()}),
  answer = z.looseObject({components: z.array(anEntry)}),
  /** @type {(ctx: Editor, components: readonly Request[], access?: string) => Promise<unknown>} */
  audit = async (ctx, components, access = 'control') => {
    /** @type {unknown} */
    const result = await runEditorCommand(ctx, access, 'humanoit_audit_character', {components})
    return result
  },
  /** @type {(low: number, high: number) => number[][]} */
  cube = (low, high) => [
    [low, low, low],
    [high, high, high]
  ],
  // A closed body, and a box with one corner inside it.
  editor = () => {
    const body = mergeVertices(new BoxGeometry().deleteAttribute('normal').deleteAttribute('uv')),
      group = new Group(),
      half = 0.5,
      material = new MeshBasicMaterial(),
      mesh = new Mesh(body, material),
      state = {
        body: {},
        files: {folderId: 'audit'},
        origin: {id: 'audit'},
        pending: false,
        redo: [{engine: 'epic'}],
        stage: {figure: {geometry: body, group, mesh}},
        undo: [{engine: 'epic'}]
      }
    group.add(mesh, new Mesh(new BoxGeometry().translate(half, half, half), material))
    group.updateMatrixWorld()
    // `s` is the editor's own field name.
    Reflect.set(state, 's', {engine: 'epic', look: {}})
    return state
  },
  // Stands in for a browser global until the test ends.
  /** @type {(context: Context, name: string, value: unknown) => void} */
  fake = (context, name, value) => {
    const original = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, {configurable: true, value, writable: true})
    context.after(() => {
      Reflect.deleteProperty(globalThis, name)
      if (typeof original === 'object') {
        Object.defineProperty(globalThis, name, original)
      }
    })
  },
  // Unpublished origin of the fake tab. Nothing listens there.
  host = 'http://127.0.0.1:5850',
  // The last port Companion offers, so a developer's own assistant on the default port is left alone.
  lastPort = Math.max(...mcpPorts),
  nativeSocket = globalThis.WebSocket,
  // Node sends no Origin header by itself, and the bridge accepts only the editor's.
  /** @type {(url: string) => unknown} */
  nodeTab = function nodeTab(url) {
    return Reflect.construct(nativeSocket, [url, {headers: {origin: host}}])
  },
  /** @type {(context: Context) => void} */
  openTab = context => {
    const prefs = new Map()
    // The editor also reads the socket state constants from the constructor.
    Object.setPrototypeOf(nodeTab, nativeSocket)
    fake(context, 'document', {querySelector: () => false})
    fake(context, 'localStorage', {getItem: prefs.get.bind(prefs), setItem: prefs.set.bind(prefs)})
    fake(context, 'location', {origin: host})
    fake(context, 'window', new globalThis.EventTarget())
    fake(context, 'WebSocket', nodeTab)
  },
  /**
   * @type {(
   *   client: Readonly<{callTool: Client['callTool']}>,
   *   assistant: Readonly<Pick<ReturnType<typeof editorSession>, 'enable' | 'pairingLine'>>
   * ) => Promise<unknown>}
   */
  pair = async (client, assistant) => {
    assistant.enable(true, {port: lastPort})
    const ask = await assistant.pairingLine(),
      code = String(/(?<=with code )[a-f0-9-]+/u.exec(ask))
    return client.callTool({arguments: {code, port: lastPort}, name: 'humanoit_pair'})
  },
  sleeve = {against: 'body', id: 'figure/1'},
  // A document that keeps what is appended to it, and frames that run only when asked.
  /** @type {(context: Context & Readonly<{mock: import('node:test').TestContext['mock']}>) => Display} */
  display = context => {
    /** @type {Set<Part>} */
    const drawn = new Set(),
      /** @type {Map<number, () => void>} */
      frames = new Map(),
      numbers = {frame: 0},
      /** @type {() => Part} */
      element = () => {
        /** @type {Map<string, string>} */
        const attributes = new Map(),
          /** @type {Part[]} */
          children = [],
          /** @type {Part} */
          node = {
            append: (/** @type {Part[]} */ ...added) => children.push(...added),
            attributes,
            children,
            remove: () => drawn.delete(node),
            setAttribute: attributes.set.bind(attributes),
            style: {}
          }
        return node
      }
    fake(context, 'document', {
      createElementNS: element,
      querySelector: () => false
    })
    fake(context, 'requestAnimationFrame', (/** @type {() => void} */ callback) => {
      numbers.frame += 1
      frames.set(numbers.frame, callback)
      return numbers.frame
    })
    fake(context, 'cancelAnimationFrame', frames.delete.bind(frames))
    context.mock.timers.enable({apis: ['setTimeout']})
    return {
      add: drawn.add.bind(drawn),
      outlines: () => [...drawn].flatMap(svg => svg.children.map(part => part.attributes.get('points'))),
      tick: () => {
        const due = [...frames.values()]
        frames.clear()
        for (const frame of due) {
          frame()
        }
      }
    }
  },
  // One triangle in a holder at `figure/2/0`, seen head on: a metre is 100 pixels.
  /** @param {Display['add']} after - Receives what is put beside the canvas. */
  stage = after => {
    const ctx = editor(),
      camera = new OrthographicCamera(-2, 2, 2, -2),
      canvas = {
        after,
        clientHeight: 400,
        clientWidth: 400,
        isConnected: true
      },
      geometry = new BufferGeometry().setAttribute(
        'position',
        new BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), 3)
      ),
      holder = new Group(),
      mesh = new Mesh(geometry, new MeshBasicMaterial()),
      assistant = {control: true, enabled: true},
      motion = {playing: false}
    camera.position.z = 5
    camera.updateMatrixWorld()
    holder.add(mesh)
    ctx.stage.figure.group.add(holder)
    ctx.stage.figure.group.updateMatrixWorld()
    Object.assign(ctx.stage, {camera, renderer: {domElement: canvas}})
    Object.assign(ctx, {assistant, motion})
    return {assistant, camera, canvas, ctx, holder, mesh, motion}
  },
  /** @type {(ctx: Editor, query: object, access?: string) => Promise<unknown>} */
  highlight = async (ctx, query, access = 'control') => {
    /** @type {unknown} */
    const result = await runEditorCommand(ctx, access, 'humanoit_highlight_faces', query)
    return result
  },
  /** @type {(ctx: Editor) => Promise<{expectedLayout: string, faces: number[], id: string}>} */
  triangle = async ctx => {
    const {
      components: [{layout: expectedLayout = ''} = {}]
    } = answer.parse(await audit(ctx, [{id: 'figure/2/0'}]))
    return {expectedLayout, faces: [0], id: 'figure/2/0'}
  },
  /** @type {() => StdioClientTransport} */
  stdio = () => {
    // A file where the server's data folder would go, so no pairing record can be written.
    const nowhere = 'package.json'
    return new StdioClientTransport({
      args: ['mcp/server.mjs', host],
      command: globalThis.process.execPath,
      env: {HOME: nowhere, LOCALAPPDATA: nowhere, USERPROFILE: nowhere, XDG_CONFIG_HOME: nowhere}
    })
  }

await test(
  'a sleeve crossing the body is reported in request order with bounds and layouts',
  /** @param {Context} context - Restores globals. */
  async context => {
    fake(context, 'document', {querySelector: () => false})
    const ctx = editor(),
      first = await audit(ctx, [sleeve, {id: 'body'}]),
      half = 0.5,
      none = 0,
      one = 1,
      {
        components: [{layout: crossing = ''} = {}, {layout: whole = ''} = {}]
      } = answer.parse(first)
    assert.partialDeepStrictEqual(first, {
      components: [
        {
          bounds: cube(none, one),
          codes: ['uvOverlap', 'contact', 'penetration'],
          id: 'figure/1',
          unknown: ['invalidWeights']
        },
        {bounds: cube(-half, half), codes: [], id: 'body', unknown: ['invalidWeights', 'uvOverlap']}
      ],
      findings: [
        {code: 'uvOverlap', request: none},
        {code: 'contact', request: none},
        {code: 'penetration', request: none}
      ]
    })
    assert.ok(crossing)
    assert.ok(whole)
    assert.deepEqual(
      await audit(ctx, [
        {against: 'body', expectedLayout: crossing, id: 'figure/1'},
        {expectedLayout: whole, id: 'body'}
      ]),
      first
    )
  }
)

await test(
  'changed, unknown and unaudited components are refused beside a valid one',
  /** @param {Context} context - Restores globals. */
  async context => {
    fake(context, 'document', {querySelector: () => false})
    const ctx = editor(),
      refused = await audit(ctx, [
        {against: 'body', expectedLayout: 'stale', id: 'figure/1'},
        {id: 'body'},
        {id: 'figure/9'},
        {expectedLayout: 'stale', id: 'figure'}
      ]),
      solo = answer.parse(await audit(ctx, [{id: 'body'}]))
    assert.partialDeepStrictEqual(refused, {findings: []})
    assert.deepEqual(answer.parse(refused).components, [
      {id: 'figure/1', unavailable: 'The layout changed. Inspect this ID again.'},
      ...solo.components,
      {id: 'figure/9', unavailable: 'Unknown component ID.'},
      {id: 'figure', unavailable: 'No audit for this component.'}
    ])
  }
)

await test(
  'malformed arguments, inspect access and a busy editor are refused',
  /** @param {Context} context - Restores globals. */
  async context => {
    fake(context, 'document', {querySelector: () => false})
    const ctx = editor(),
      tooMany = 5
    await Promise.all(
      [
        [],
        Array.from({length: tooMany}, () => sleeve),
        [{extra: true, id: 'body'}],
        [{id: 'body', path: 'a.glb'}]
      ].map(
        /** @param {readonly Request[]} components - Arguments the tool refuses. */
        async components => {
          await assert.rejects(audit(ctx, components), /Invalid editor arguments/u)
        }
      )
    )
    await assert.rejects(audit(ctx, [sleeve], 'inspect'), /Inspect only/u)
    ctx.pending = true
    await assert.rejects(audit(ctx, [sleeve]), /Finish the active edit/u)
  }
)

await test(
  'an audit changes neither the scene nor the editor state',
  /** @param {Context} context - Restores globals. */
  async context => {
    fake(context, 'document', {querySelector: () => false})
    const ctx = editor(),
      unchanged = JSON.stringify([ctx.stage.figure.group.toJSON(), Reflect.get(ctx, 's'), ctx.undo, ctx.redo])
    await audit(ctx, [sleeve, {id: 'body'}])
    assert.equal(
      JSON.stringify([ctx.stage.figure.group.toJSON(), Reflect.get(ctx, 's'), ctx.undo, ctx.redo]),
      unchanged
    )
  }
)

await test(
  'a highlighted triangle follows the camera until cleared or expired, and changes nothing',
  /** @param {import('node:test').TestContext} context - Restores globals and timers. */
  async context => {
    const view = display(context),
      {camera, ctx} = stage(view.add),
      query = await triangle(ctx),
      state = () =>
        JSON.stringify([ctx.stage.figure.group.toJSON(), Reflect.get(ctx, 's'), ctx.undo, ctx.redo]),
      before = state()
    assert.deepEqual(await highlight(ctx, query), {shown: 1})
    assert.deepEqual(view.outlines(), ['200,200 300,200 200,100'])
    camera.position.x = 1
    camera.updateMatrixWorld()
    view.tick()
    assert.deepEqual(view.outlines(), ['100,200 200,200 100,100'])
    assert.deepEqual(await highlight(ctx, {}), {shown: 0})
    assert.deepEqual(view.outlines(), [])
    // Partly in view counts, out of view does not.
    for (const {shown, x} of [
      {shown: 1, x: 2.5},
      {shown: 0, x: 9}
    ]) {
      camera.position.x = x
      camera.updateMatrixWorld()
      assert.deepEqual(await highlight(ctx, query), {shown})
      assert.equal(view.outlines().length, 1)
    }
    context.mock.timers.tick(14_999)
    assert.equal(view.outlines().length, 1)
    context.mock.timers.tick(1)
    assert.deepEqual(view.outlines(), [])
    assert.equal(state(), before)
  }
)

await test(
  'bad, partial and stale highlight requests are refused and keep the earlier outline',
  /** @param {import('node:test').TestContext} context - Restores globals and timers. */
  async context => {
    const view = display(context),
      {ctx} = stage(view.add),
      query = await triangle(ctx),
      {expectedLayout, faces, id} = query
    await highlight(ctx, query)
    /** @type {[object, RegExp][]} */
    const refusals = [
      [{...query, faces: [0, 0]}, /once/u],
      [{...query, faces: [1]}, /Unknown triangle/u],
      [{...query, faces: [0, 1, 2, 3, 4, 5, 6, 7, 8]}, /Invalid editor arguments/u],
      [{expectedLayout, faces}, /together/u],
      [{faces, id}, /together/u],
      [{expectedLayout, id}, /together/u],
      [{...query, expectedLayout: 'stale'}, /layout changed/u],
      [{...query, id: 'figure/9'}, /Unknown or unavailable/u],
      [{...query, id: 'figure/0'}, /Unknown or unavailable/u]
    ]
    for (const [refused, message] of refusals) {
      await assert.rejects(highlight(ctx, refused), message)
    }
    await assert.rejects(highlight(ctx, query, 'inspect'), /Inspect only/u)
    assert.equal(view.outlines().length, 1)
    await highlight(ctx, {})
  }
)

await test(
  'a changed, hidden or moving target and revoked control remove the outline',
  /** @param {import('node:test').TestContext} context - Restores globals and timers. */
  async context => {
    const view = display(context),
      /** @type {((scene: ReturnType<typeof stage>) => unknown)[]} */
      changes = [
        ({mesh}) => mesh.geometry.getAttribute('position').setX(1, 2),
        ({holder, mesh}) => holder.remove(mesh).add(mesh.clone()),
        ({mesh}) => {
          mesh.position.x = 1
          mesh.updateMatrixWorld()
        },
        ({mesh}) => Object.assign(mesh, {visible: false}),
        ({holder}) => Object.assign(holder, {visible: false}),
        ({canvas}) => Object.assign(canvas, {isConnected: false}),
        ({motion}) => Object.assign(motion, {playing: true}),
        ({assistant}) => Object.assign(assistant, {control: false}),
        ({assistant}) => Object.assign(assistant, {enabled: false})
      ]
    for (const change of changes) {
      const scene = stage(view.add),
        query = await triangle(scene.ctx)
      await highlight(scene.ctx, query)
      view.tick()
      assert.equal(view.outlines().length, 1)
      change(scene)
      view.tick()
      assert.deepEqual(view.outlines(), [], String(change))
    }
    const {ctx, holder, motion} = stage(view.add),
      query = await triangle(ctx)
    holder.visible = false
    await assert.rejects(highlight(ctx, query), /hidden/u)
    holder.visible = true
    motion.playing = true
    await assert.rejects(highlight(ctx, query), /clip is playing/u)
  }
)

await test(
  'a paired stdio server lists the tools with their hints and answers from the tab',
  /** @param {Context} context - Restores globals. */
  async context => {
    openTab(context)
    const client = new Client({name: 'audit-test', version: '1'}),
      components = [sleeve, {id: 'body'}],
      ctx = editor(),
      session = editorSession(ctx)
    try {
      await client.connect(stdio())
      assert.partialDeepStrictEqual(await client.listTools(), {
        tools: [
          {annotations: {readOnlyHint: true}, name: 'humanoit_audit_character'},
          {annotations: {readOnlyHint: true}, name: 'humanoit_observe_playback'},
          {annotations: {destructiveHint: false, readOnlyHint: false}, name: 'humanoit_highlight_faces'}
        ]
      })
      assert.match(JSON.stringify(await pair(client, session)), /"connected":true,"warning"/u)
      assert.partialDeepStrictEqual(
        await client.callTool({arguments: {components}, name: 'humanoit_audit_character'}),
        {structuredContent: await audit(ctx, components)}
      )
      assert.match(
        JSON.stringify(await client.callTool({arguments: {components}, name: 'humanoit_observe_playback'})),
        /Playback is not running/u
      )
    } finally {
      session.disable()
      await client.close()
    }
  }
)
