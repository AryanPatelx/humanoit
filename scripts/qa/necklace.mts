// Necklace acceptance (#22), run by scripts/qa/necklace.sh: once per fixture, then with the converted packets.
// Fixtures are millimetres around neck_01, moved `forwardMm` along +Z to clear the skin. Worn points and
// cameras remove that move and the stature scale before anything is compared.
import {type Browser, type Page, chromium} from 'playwright-core'
import type {Client} from '@modelcontextprotocol/sdk/client/index.js'
import {Vector3} from 'three'
import {createServer} from 'vite'
import {z} from 'zod'
import {projects} from '../../services/projects.mjs'
import {projectionKey} from '../../src/automation/controls.js'
import {
  necklaceCamera,
  necklaceGlb,
  necklaceMeasurements,
  necklaceProvider,
  reviewNecklaceCaptures
} from '../../tests/fixtures/necklace.mjs'
import {connectClient, driftScript, editorSession, need, pairingCode} from './editor-mcp.mts'
import {find, forwardMm, guard, pixels, pointsScript, renderScript} from './necklace-page.mts'

const port = 15_894,
  mcpPort = 26_867,
  origin = `http://127.0.0.1:${String(port)}`,
  minimumIou = 0.97,
  // Mean RGB difference out of 255. Measured: an intact repeat is 0, a gold necklace dyed #2060c0 is 111 to 122.
  colorLimit = 3,
  wrongDye = '#2060c0',
  views = ['front', 'threeQuarter', 'left'] as const,
  partId = 'necklace',
  packetShape = z.object({
    items: z.tuple([
      z.looseObject({
        geometry: z.looseObject({
          parts: z.array(z.looseObject({positions: z.array(z.number()).readonly()}).readonly())
        })
      })
    ])
  }),
  pointsShape = z.array(z.tuple([z.number(), z.number(), z.number()])),
  outfitShape = z.looseObject({
    layers: z.array(z.looseObject({color: z.string(), id: z.string()}).readonly())
  })

// Every MCP server process is closed at the end, or a failed check would leave the run hanging.
const clients: Readonly<Pick<Client, 'close'>>[] = [],
  connect = async (home: string): Promise<Client> => {
    const client = await connectClient(origin, home)
    clients.push(client)
    return client
  }

type Session = ReturnType<typeof editorSession>
type Points = readonly (readonly number[])[]
type Name = 'corrected' | 'intact' | 'missing' | 'neighbor' | 'oversize' | 'shifted'
type Packets = Readonly<Record<Name, string>>
type Tab = Readonly<Pick<Page, 'evaluate' | 'reload' | 'waitForFunction'>>
type Mock = Readonly<Pick<ReturnType<typeof necklaceProvider>, 'generate'>>
type Measured = Readonly<{errorsMm: Readonly<Record<string, number>>; lengthMm: number; passed: boolean}>
type View = (typeof views)[number]
type Look = Readonly<{
  captures: readonly Readonly<{cameraKey: string; pixels: ArrayLike<number>; view: View}>[]
  measured: Measured
}>

const fixture = (name: string): Uint8Array => {
  const scale = name === 'oversize' ? 1.25 : 1
  return necklaceGlb({
    deform: vertex =>
      new Vector3()
        .copy(vertex)
        .multiplyScalar(scale)
        .setZ(vertex.z * scale + forwardMm),
    missingTab: name === 'missing',
    offsetMm: name === 'shifted' ? 12 : 0
  })
}

const measure = (points: Points): Measured =>
  necklaceMeasurements(points.map(([x = 0, y = 0, z = 0]) => [x, y, z - forwardMm / 1000]))

// The check that runs before anything is sent: packet points are millimetres from the joint.
const measurePacket = (packet: string): Measured => {
  const [{geometry}] = packetShape.parse(JSON.parse(packet)).items
  return measure(
    geometry.parts.flatMap(({positions}) =>
      Array.from({length: positions.length / 3}, (_value, at) =>
        positions.slice(at * 3, at * 3 + 3).map(value => value / 1000)
      )
    )
  )
}

const capture =
  (page: Tab, id: string) =>
  async (view: View): Promise<Look['captures'][number]> => ({
    cameraKey: projectionKey(necklaceCamera(view), pixels, pixels),
    pixels: globalThis.Buffer.from(String(await page.evaluate(renderScript(id, view))), 'base64'),
    view
  })

const look = async (page: Tab, id: string): Promise<Look> => {
  await page.waitForFunction(`!humanoit.loading && ${find(id)}`)
  const measured = measure(pointsShape.parse(await page.evaluate(pointsScript(id)))),
    captures = await Promise.all(views.map(capture(page, id)))
  return Object.freeze({captures, measured})
}

const compare = (approved: Look, observed: Look): readonly ReturnType<typeof reviewNecklaceCaptures>[] =>
  approved.captures.map(reference => {
    const other = observed.captures.find(({view}) => view === reference.view)
    if (!other) {
      throw new Error(`No ${reference.view} capture.`)
    }
    return reviewNecklaceCaptures(reference, other)
  })

const judge = (
  approved: Look,
  observed: Look
): Readonly<{color: boolean; landmarks: boolean; shape: boolean}> => {
  const reviews = compare(approved, observed)
  globalThis.process.stdout.write(`Measured ${JSON.stringify({...observed.measured, reviews})}\n`)
  return {
    color: reviews.every(({colorError}) => colorError <= colorLimit),
    landmarks: observed.measured.passed,
    shape: reviews.every(({iou}) => iou >= minimumIou)
  }
}

interface Bench extends Session {
  readonly approved: Look
  readonly id: string
  readonly packets: Packets
  readonly page: Tab
}

const passes = async ({approved, id, page}: Readonly<Bench>): Promise<boolean> => {
  const {color, landmarks, shape} = judge(approved, await look(page, id))
  return color && landmarks && shape
}

const state = async ({page, worn}: Readonly<Bench>): Promise<string> =>
  JSON.stringify([await worn(), await page.evaluate('humanoit.undo.length')])

const others = async ({id, worn}: Readonly<Bench>): Promise<string> => {
  const {items} = await worn()
  return JSON.stringify(items.filter(item => item.id !== id))
}

// A generator of its own for each scenario, so a call made by one cannot hide in another.
const mockOf = (packet: string): ReturnType<typeof necklaceProvider> =>
  necklaceProvider(partId, () => globalThis.Buffer.from(packet))

const noop = async (bench: Readonly<Bench>): Promise<void> => {
  const mock = mockOf(bench.packets.intact),
    before = await state(bench)
  need(await passes(bench), 'no-op: the intact necklace passes')
  need(
    (await state(bench)) === before && mock.state.calls === 0,
    'no-op: nothing changed and nothing was made'
  )
}

const shift = async (bench: Readonly<Bench>): Promise<void> => {
  const {approved, id, packets, page, send} = bench,
    mock = mockOf(packets.intact)
  await send(packets.shifted, id)
  need(!judge(approved, await look(page, id)).landmarks, 'shift: 12 mm is detected')
  await send(packets.corrected, id)
  need((await passes(bench)) && mock.state.calls === 0, 'shift: re-converting repairs it without a generator')
}

const dye = async (bench: Readonly<Bench>): Promise<void> => {
  const {approved, call, id, packets, page} = bench,
    mock = mockOf(packets.intact),
    {layers} = outfitShape.parse(await call('list_outfit')),
    color = z.string().parse(layers.find(layer => layer.id === id)?.color)
  await call('set_garment_color', {color: wrongDye, garment: id})
  const wrong = judge(approved, await look(page, id))
  need(wrong.shape && !wrong.color, 'dye: the wrong color is detected on an unchanged shape')
  await call('set_garment_color', {color, garment: id})
  need(
    (await passes(bench)) && mock.state.calls === 0,
    'dye: the color control repairs it without a generator'
  )
}

const generate = (mock: Mock, {captures}: Look): string => {
  const given = captures.filter(({view}) => view !== 'threeQuarter').map(({view}) => view)
  return globalThis.Buffer.from(mock.generate({partId, views: given})).toString()
}

const rejects = async (attempt: () => unknown): Promise<boolean> => {
  try {
    await attempt()
    return false
  } catch {
    return true
  }
}

const missingTab = async (bench: Readonly<Bench>): Promise<void> => {
  const {approved, id, packets, page, send, worn} = bench,
    mock = mockOf(packets.intact)
  await send(packets.missing, id)
  need(!judge(approved, await look(page, id)).landmarks, 'missing tab: detected')
  need(
    await rejects(() => mockOf(packets.intact).generate({partId, views: ['front']})),
    'missing tab: the mock refuses without the left view'
  )
  const before = JSON.stringify(await worn()),
    made = generate(mock, approved)
  need(measurePacket(made).passed, 'missing tab: the result measures right before it is sent')
  await send(made, id)
  const repaired = JSON.stringify(await worn())
  await page.evaluate('humanoit.travel(-1)')
  need(JSON.stringify(await worn()) === before, 'missing tab: Undo brings the defect back')
  await page.evaluate('humanoit.travel(1)')
  need(JSON.stringify(await worn()) === repaired, 'missing tab: Redo brings the repair back')
  need(mock.state.calls === 1, 'missing tab: exactly one generator call')
}

const oversize = async (bench: Readonly<Bench>): Promise<void> => {
  const {approved, call, id, packets, send} = bench,
    mock = mockOf(packets.oversize)
  await send(packets.missing, id)
  const before = await state(bench),
    neighbors = await others(bench),
    files = JSON.stringify(await call('list_projects')),
    made = generate(mock, approved)
  need(!measurePacket(made).passed, '125%: measurement fails the result before it is sent')
  need(mock.state.calls === 1, '125%: no retry')
  need(
    (await state(bench)) === before && (await others(bench)) === neighbors,
    '125%: the outfit is unchanged'
  )
  need(JSON.stringify(await call('list_projects')) === files, '125%: nothing was saved')
}

const open = async (page: Tab): Promise<void> => {
  await page.waitForFunction('window.humanoit && !humanoit.loading', null, {timeout: 120_000})
}

// Discovery works before pairing. Editing is refused until the editor grants control.
const refused = async (
  client: Readonly<Pick<Client, 'callTool' | 'listTools'>>,
  page: Tab
): Promise<void> => {
  const {tools} = await client.listTools(),
    {call} = editorSession(page, client),
    denied = call.bind(null, 'list_outfit', {})
  need(JSON.stringify(tools).includes('"humanoit_import_garment"'), 'stdio discovery lists the import tool')
  need(await rejects(denied), 'the outfit is refused before pairing')
  await call('pair', {code: await pairingCode(page, mcpPort, {control: false, files: false}), port: mcpPort})
  need(await rejects(denied), 'the outfit is refused without control')
}

const granted = async (page: Tab, home: string): Promise<Readonly<{client: Client; session: Session}>> => {
  const client = await connect(home),
    session = editorSession(page, client),
    code = await pairingCode(page, mcpPort, {capture: true, files: true})
  await session.call('pair', {code, port: mcpPort})
  return {client, session}
}

// Save, reload, reopen with a new MCP process, then compare and watch three motion samples.
const reopen = async (
  bench: Readonly<Bench>,
  client: Readonly<Pick<Client, 'close'>>,
  home: string
): Promise<Client> => {
  const {call, page, worn} = bench,
    saved = JSON.stringify(await worn()),
    {file} = await call('save_project', {name: 'Necklace QA'})
  await client.close()
  await page.reload({timeout: 120_000})
  await open(page)
  const next = await granted(page, home)
  await next.session.call('open_project', {name: file})
  const reopened = {...bench, ...next.session}
  need(JSON.stringify(await reopened.worn()) === saved, 'the saved project reopens with the repair')
  need(await passes(reopened), 'the reopened necklace passes the final comparison')
  const moved = z
    .object({drift: z.number(), layers: z.number(), samples: z.number(), travel: z.number()})
    .parse(await page.evaluate(driftScript))
  globalThis.process.stdout.write(`Motion ${JSON.stringify(moved)} (mm)\n`)
  need(moved.samples === 3 && moved.layers === 2 && moved.travel > 0.1, 'the joint moved in three samples')
  need(moved.drift < 0.01, 'rigid parts drift less than 0.01 mm from their joint')
  return next.client
}

const added = async (session: Readonly<Session>, packet: string): Promise<string> =>
  z.string().parse((await session.send(packet))['added'])

const scenarios = async (page: Tab, packets: Packets, home: string): Promise<void> => {
  const first = await connect(home)
  await refused(first, page)
  await first.close()
  const {client, session} = await granted(page, home)
  await added(session, packets.neighbor)
  const id = await added(session, packets.intact)
  // Frozen before any defect: the landmarks and all three reference views.
  const bench = {...session, approved: await look(page, id), id, packets, page}
  need(bench.approved.measured.passed, 'the reference landmarks are within 1 mm')
  const neighbors = await others(bench)
  await noop(bench)
  await shift(bench)
  await dye(bench)
  await missingTab(bench)
  const latest = await reopen(bench, client, home)
  const current = {...bench, ...editorSession(page, latest)}
  await oversize(current)
  need((await others(current)) === neighbors, 'the neighbor never changed')
}

const run = async (packets: Packets, home: string): Promise<void> => {
  // Without it the projects plugin would save into your own Projects folder.
  if ((globalThis.process.env['HUMANOIT_PROJECTS'] ?? '') === '') {
    throw new Error('Set HUMANOIT_PROJECTS to a temporary folder. scripts/qa/necklace.sh does.')
  }
  const server = await createServer({
    cacheDir: `node_modules/.vite-humanoit-${String(port)}`,
    mode: 'petite',
    plugins: [Object.assign({enforce: 'pre' as const}, projects)],
    server: {port, strictPort: true}
  })
  let browser: Browser | undefined
  try {
    browser = await chromium.launch({args: ['--enable-unsafe-swiftshader'], channel: 'msedge'})
    await server.listen()
    const page = await browser.newPage({reducedMotion: 'reduce', serviceWorkers: 'block'}),
      outside = await guard(page)
    await page.goto(`${origin}/editor?qa=1&preset=asian&motion=off`, {timeout: 120_000})
    await open(page)
    await scenarios(page, packets, home)
    need(outside.length === 0, `no request left this computer ${outside.join(' ')}`)
  } finally {
    await Promise.all(
      clients.map(async client => {
        await client.close()
      })
    )
    await browser?.close()
    await server.close()
  }
}

const main = async (): Promise<void> => {
  const [, , mode = '', argument = ''] = globalThis.process.argv
  if (mode === 'fixture') {
    globalThis.process.stdout.write(fixture(argument))
    return
  }
  let text = ''
  for await (const chunk of globalThis.process.stdin) {
    text += String(chunk)
  }
  const [intact, neighbor, shifted, corrected, missing, oversized] = z
    .tuple([z.string(), z.string(), z.string(), z.string(), z.string(), z.string()])
    .parse(text.trim().split('\n'))
  await run({corrected, intact, missing, neighbor, oversize: oversized, shifted}, argument)
}

main().catch((error: unknown) => {
  globalThis.process.stderr.write(`${String(error)}\n`)
  globalThis.process.exitCode = 1
})
