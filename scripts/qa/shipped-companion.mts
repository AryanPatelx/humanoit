// Runs the Companion that build:web ships, in a private home, for the browser QA.
// Nothing here reads or writes the user's own folders.
import {env, execPath, platform, stdout as terminal} from 'node:process'
import {mkdir, mkdtemp, readFile, realpath, rm} from 'node:fs/promises'
import {on, once} from 'node:events'
import {Client} from '@modelcontextprotocol/sdk/client/index.js'
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js'
import path from 'node:path'
import {spawn} from 'node:child_process'
import {tmpdir} from 'node:os'
import {unpackRelease} from '../../companion/unpack.mjs'
import {z} from 'zod'

const digest = z.string().regex(/^[a-f0-9]{64}$/u)
const download = z.looseObject({
  arch: z.literal('any'),
  file: z.string(),
  installerSha256: digest,
  platform: z.literal('cli'),
  sha256: digest,
  size: z.number()
})
const manifestSchema = z.looseObject({downloads: z.tuple([download])})
const launchSchema = z.object({args: z.array(z.string()).readonly(), command: z.string()}).readonly()
const pairingSchema = z.object({code: z.uuid(), config: z.string(), port: z.coerce.number()})
const resultSchema = z.looseObject({isError: z.boolean().optional()})
const pairedSchema = z.object({structuredContent: z.object({connected: z.literal(true)})})
const inspectSchema = z.object({structuredContent: z.object({access: z.string()})})
const pageSchema = z.custom<{
  readonly evaluate: (script: () => unknown) => Promise<unknown>
  readonly waitForFunction: (script: () => unknown) => Promise<unknown>
}>(value => typeof value === 'object' && value !== null && 'evaluate' in value, 'Expected a Playwright page.')
type Launch = z.infer<typeof launchSchema>
interface Runtime {
  readonly command: string
  readonly dir: string
}
interface Started {
  readonly command: string
  readonly script: string
}

const startupMs = 90_000
const lockRetries = 5
const readyLine = 'Humanoit Companion ready at http://127.0.0.1:5868'
const dropped = ['HUMANOIT_EPIC_ROOT', 'HUMANOIT_PACKAGES_ROOT', 'HUMANOIT_PROJECTS']
const executables: Readonly<Record<string, string>> = {win32: 'node.exe'}
const stops = new Set<() => boolean>()
const exits = new Set<Promise<unknown>>()
const state: {client?: Client; launch?: Launch; temp: string} = {temp: ''}

const browserChannel = env.TRIAL_BROWSER ?? 'chrome'

const announce = (message: string): void => {
  terminal.write(`${message}\n`)
}

const withCharacterFiles = async <Result,>(open: () => Promise<Result>): Promise<Result> => {
  try {
    return await open()
  } catch (error) {
    throw new Error('Character files are missing or invalid. See docs/packages.md.', {cause: error})
  }
}

const unpackShipped = async (temp: string): Promise<Runtime> => {
  const web = path.join('output', 'web', 'companion')
  const text = await readFile(path.join(web, 'manifest.json'), 'utf8')
  const [item] = manifestSchema.parse(JSON.parse(text)).downloads
  const root = path.join(temp, 'releases')
  await mkdir(root)
  const archive = await readFile(path.join(web, item.file))
  return {command: execPath, dir: await unpackRelease(root, item, archive)}
}

const makeHome = async (temp: string): Promise<string> => {
  const home = path.join(temp, 'home')
  await mkdir(home)
  return home
}

const selectRuntime = async (temp: string): Promise<Runtime> => {
  const native = env.HUMANOIT_QA_RUNTIME ?? ''
  if (native === '') {
    return unpackShipped(temp)
  }
  const dir = await realpath(native)
  return {command: path.join(dir, 'bin', executables[platform] ?? 'node'), dir}
}

const isolatedEnvironment = (home: string, origin: string): Record<string, string | undefined> => {
  const result = Object.assign(Object.fromEntries(Object.entries(env)), {
    HOME: home,
    HUMANOIT_EDITOR_ORIGIN: origin,
    HUMANOIT_HOME: home,
    LOCALAPPDATA: home,
    USERPROFILE: home,
    XDG_CONFIG_HOME: home
  })
  for (const name of dropped) {
    Reflect.deleteProperty(result, name)
  }
  return result
}

const spawnChild = (runtime: Runtime, home: string, origin: string): (() => Promise<boolean>) => {
  const child = spawn(runtime.command, ['companion/main.mjs'], {
    cwd: runtime.dir,
    env: isolatedEnvironment(home, origin),
    stdio: ['ignore', 'pipe', 'inherit']
  })
  stops.add(() => child.kill())
  exits.add(Promise.allSettled([once(child, 'exit')]))
  const signal = globalThis.AbortSignal.timeout(startupMs)
  const chunks = on(child.stdout, 'data', {close: ['close'], signal})
  return async () => {
    let text = ''
    for await (const chunk of chunks) {
      text += String(chunk)
      if (text.includes(readyLine)) {
        return true
      }
    }
    return false
  }
}

const startChild = async (runtime: Runtime, home: string, origin: string): Promise<void> => {
  const sawReady = spawnChild(runtime, home, origin)
  try {
    if (await sawReady()) {
      return
    }
  } catch (error) {
    throw new Error('Companion startup timed out.', {cause: error})
  }
  throw new Error('Companion stopped before startup. Check port 5868.')
}

// Close the assistant client and every Companion started here, then remove their temporary folder.
const stopCompanions = async (): Promise<void> => {
  if (state.client) {
    await state.client.close()
  }
  for (const stop of stops) {
    stop()
  }
  await Promise.all(exits)
  if (state.temp) {
    await rm(state.temp, {force: true, maxRetries: lockRetries, recursive: true})
  }
  Reflect.deleteProperty(state, 'client')
  state.temp = ''
}

// Start the shipped Companion with a temporary home and return what an MCP host runs.
// A failed start removes what it created.
const startCompanion = async (origin: string): Promise<Started> => {
  const base = await realpath(tmpdir())
  const temp = await mkdtemp(path.join(base, 'humanoit-qa-'))
  state.temp = temp
  try {
    const runtime = await selectRuntime(temp)
    await startChild(runtime, await makeHome(temp), origin)
    return {command: runtime.command, script: path.join(runtime.dir, 'mcp', 'server.mjs')}
  } catch (error) {
    await stopCompanions()
    throw error
  }
}

const assistant = (): Client => {
  if (!state.client) {
    throw new TypeError('No assistant client is open.')
  }
  return state.client
}

// Start a client from the configuration the paired one used, with the same home and no new code.
const reopenClient = async (): Promise<void> => {
  const {launch, temp} = state
  if (!launch || !temp) {
    throw new TypeError('No copied configuration to reuse.')
  }
  if (state.client) {
    await state.client.close()
  }
  const home = path.join(temp, 'assistant')
  await mkdir(home, {recursive: true})
  const client = new Client({name: 'humanoit-qa', version: '1.0.0'})
  await client.connect(
    new StdioClientTransport({
      args: [...launch.args],
      command: launch.command,
      env: {HOME: home, LOCALAPPDATA: home, USERPROFILE: home, XDG_CONFIG_HOME: home}
    })
  )
  state.client = client
}

// Start a client from the copied configuration, then pair it with the copied code and port.
const pairedClient = async (page: unknown): Promise<void> => {
  const target = pageSchema.parse(page)
  await target.waitForFunction(() => String(Reflect.get(globalThis, 'pairLine')).includes('with code '))
  const copied = z.string().parse(await target.evaluate(() => String(Reflect.get(globalThis, 'pairLine'))))
  const pattern =
    /with this exact configuration (?<config>\{.*?\}).*with code (?<code>[a-f0-9-]+) and port (?<port>\d+)/u
  const {groups} = pattern.exec(copied) ?? {groups: {}}
  const pairing = pairingSchema.parse(groups)
  state.launch = launchSchema.parse(JSON.parse(pairing.config))
  await reopenClient()
  const {code, port} = pairing
  pairedSchema.parse(await assistant().callTool({arguments: {code, port}, name: 'humanoit_pair'}))
}

const refused = async (name: string, args: Readonly<Record<string, unknown>>): Promise<boolean> => {
  const result = resultSchema.parse(await assistant().callTool({arguments: args, name}))
  return result.isError === true
}

const inspectAccess = async (): Promise<string> => {
  const result = inspectSchema.parse(await assistant().callTool({name: 'humanoit_inspect'}))
  return result.structuredContent.access
}

// Restart the client from the same configuration with no new code. Edits wait for an inspect.
const resumeAssistant = async (): Promise<void> => {
  await reopenClient()
  z.literal(true).parse(await refused('humanoit_open_panel', {panel: 'Hair'}))
  z.literal('control').parse(await inspectAccess())
  z.literal(false).parse(await refused('humanoit_open_panel', {panel: 'Hair'}))
}

export {
  announce,
  browserChannel,
  inspectAccess,
  pairedClient,
  refused,
  resumeAssistant,
  startCompanion,
  stopCompanions,
  withCharacterFiles
}
