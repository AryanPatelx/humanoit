import {ErrorCode, ResultSchema} from '@modelcontextprotocol/sdk/types.js'
import {Client} from '@modelcontextprotocol/sdk/client/index.js'
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js'
import assert from 'node:assert/strict'
import {commands} from '../../src/automation/protocol.js'
import {destructiveTools} from '../../src/automation/tool-hints.js'
import test from 'node:test'

/** @typedef {Readonly<{module: string, source: string}>} Fault */
/** @typedef {Readonly<Record<string, unknown>>} Params */
/**
 * @typedef {Readonly<{
 *   breakPipe: boolean,
 *   connect: boolean,
 *   debug: string,
 *   fault: Fault,
 *   requests: readonly Readonly<{method: string, params: Params}>[]
 * }>} Options
 */
// One declaration keeps the default one-var rule.
// Names sort after everything they use, which also satisfies sort-vars and no-use-before-define.
const answered = 2,
  cleanReport = 'report=0 listeners=restored\n',
  deadlineMs = 20_000,
  debugLines = '[humanoit] unknown\n[humanoit] humanoit_pair\n',
  /** @type {readonly Readonly<{debug: string, lines: string}>[]} */
  debugModes = [
    {debug: '0', lines: ''},
    {debug: '1', lines: debugLines}
  ],
  exitMs = 10_000,
  failedReport = 'report=1 listeners=restored\n',
  guidance = 'Cannot start Humanoit MCP. Check the editor origin and bundled files.\n',
  /**
   * Preload for node --import. It reports the exit code and whether the uncaughtException listeners were
   * restored as one stderr line. It can replace one SDK module, and it can make every stdout write emit an
   * 'error' carrying the marker, immediately and again on the next turn, as a client that closed the pipe would.
   * @type {(fault: Fault, breakPipe: boolean) => string}
   */
  hook = (fault, breakPipe) => `import {registerHooks} from 'node:module'
import {writeSync} from 'node:fs'
const before = process.listenerCount('uncaughtException')
process.on('exit', code => writeSync(2, 'report=' + code + ' listeners=' + (process.listenerCount('uncaughtException') === before ? 'restored' : 'changed') + '\\n'))
registerHooks({load: (url, ctx, next) => url.endsWith(${JSON.stringify(fault.module)})
  ? {format: 'module', shortCircuit: true, source: ${JSON.stringify(fault.source)}} : next(url, ctx)})
if (${JSON.stringify(breakPipe)}) {
  const failure = new Error('SYNTHETIC_MARKER')
  process.stdout.write = () => {
    process.stdout.emit('error', failure)
    setImmediate(() => process.stdout.emit('error', failure))
    return false
  }
}`,
  marker = 'SYNTHETIC_MARKER',
  noFault = {module: '/none', source: ''},
  origin = 'http://127.0.0.1:6196',
  /** @type {(fault: Fault, breakPipe: boolean) => string[]} */
  pipeArgs = (fault, breakPipe) => [
    '--import',
    `data:text/javascript,${encodeURIComponent(hook(fault, breakPipe))}`,
    'mcp/server.mjs',
    origin
  ],
  // A fixed path that does not exist. The server only reads a profile unless a pairing completes, and no input here pairs.
  profile = '/humanoit-test-profile-that-does-not-exist',
  /** @type {(debug: string) => Readonly<Record<string, string>>} */
  profileEnv = debug => ({
    APPDATA: profile,
    HOME: profile,
    HUMANOIT_MCP_DEBUG: debug,
    LOCALAPPDATA: profile,
    USERPROFILE: profile,
    XDG_CONFIG_HOME: profile
  }),
  rejected = 4,
  /**
   * Runs the stdio server through the SDK client. With connect false the server must exit by itself during the
   * handshake; otherwise closing the transport ends its input. Either way the child is gone before the result is
   * returned, so the stderr report is complete. Each request is reduced to one line, whether it succeeds or fails.
   * @type {(options: Options) => Promise<{outcomes: readonly string[], stderr: string}>}
   */
  runServer = async options => {
    const channel = new StdioClientTransport({
        args: pipeArgs(options.fault, options.breakPipe),
        command: 'node',
        env: profileEnv(options.debug),
        stderr: 'pipe'
      }),
      /** @type {string[]} */
      collected = [],
      drive = async () => {
        const client = new Client({name: 'lifecycle', version: '1'})
        // Among other transport faults, this catches a stdout line that is not a protocol message.
        Object.assign(client, {
          onerror: () => {
            collected.push('client transport error\n')
          }
        })
        if (!options.connect) {
          // The server must exit by itself while its input is still open. Otherwise this times out.
          await assert.rejects(client.connect(channel, {timeout: exitMs}), {code: ErrorCode.ConnectionClosed})
          return []
        }
        await client.connect(channel)
        return Promise.all(
          options.requests.map(async ({method, params}) => {
            try {
              return `result:${JSON.stringify(await client.request({method, params}, ResultSchema))}`
            } catch (error) {
              return `error:${String(error)}`
            }
          })
        )
      },
      settle = async () => {
        if (channel.stderr !== null) {
          channel.stderr.on('data', chunk => {
            collected.push(String(chunk))
          })
        }
        try {
          return await drive()
        } finally {
          await channel.close()
        }
      },
      tail = await settle()
    return {outcomes: tail, stderr: collected.join('')}
  },
  /** @type {readonly Readonly<{fault: Fault, name: string}>[]} */
  sdkFaults = [
    {
      fault: {
        module: '/server/index.js',
        source: `export class Server {constructor() {throw new Error('${marker}')}}`
      },
      name: 'SDK construction'
    },
    {
      fault: {
        module: '/server/stdio.js',
        source: `export class StdioServerTransport {start() {return Promise.reject(new Error('${marker}'))}}`
      },
      name: 'transport start'
    }
  ],
  // Caller-controlled text carries the marker; the last request has an ill-typed name instead.
  // Raw malformed JSON cannot be sent through the transport.
  /** @type {Options['requests']} */
  trapRequests = [
    {method: `${marker}-method`, params: {}},
    {method: 'prompts/get', params: {name: marker}},
    {method: 'resources/read', params: {uri: `humanoit://${marker}`}},
    {method: 'tools/call', params: {arguments: {[marker]: marker}, name: marker}},
    {method: 'tools/call', params: {arguments: {[marker]: marker}, name: 'humanoit_pair'}},
    {method: 'tools/call', params: {name: []}}
  ]
await Promise.all([
  ...sdkFaults.map(async ({fault, name}) => {
    await test(`${name} failure prints only the guidance line`, {timeout: deadlineMs}, async () => {
      const result = await runServer({
        breakPipe: false,
        connect: false,
        debug: '0',
        fault,
        requests: []
      })
      assert.equal(result.stderr, `${guidance}${failedReport}`)
    })
  }),
  test(
    'a closed output pipe ends silently however often the write fails',
    {timeout: deadlineMs},
    async () => {
      const result = await runServer({
        breakPipe: true,
        connect: false,
        debug: '0',
        fault: noFault,
        requests: []
      })
      assert.equal(result.stderr, failedReport)
    }
  ),
  test(
    'healthy startup and end of input exit quietly with the listeners restored',
    {timeout: deadlineMs},
    async () => {
      const result = await runServer({
        breakPipe: false,
        connect: true,
        debug: '0',
        fault: noFault,
        requests: []
      })
      assert.equal(result.stderr, cleanReport)
    }
  ),
  ...debugModes.map(async ({debug, lines}) => {
    await test(
      `hostile requests keep stderr to the debug-${debug} diagnostics only`,
      {timeout: deadlineMs},
      async () => {
        const result = await runServer({
            breakPipe: false,
            connect: true,
            debug,
            fault: noFault,
            requests: trapRequests
          }),
          {outcomes} = result
        assert.equal(result.stderr, `${lines}${cleanReport}`)
        assert.equal(outcomes.length, trapRequests.length)
        assert.equal(outcomes.filter(line => line.startsWith('error:')).length, rejected)
        assert.equal(outcomes.filter(line => line.includes('"isError":true')).length, answered)
        assert.ok(outcomes.some(line => line.includes('MCP error -32601: Method not found')))
        assert.ok(!outcomes.some(line => line.includes(marker)))
      }
    )
  })
])

await test('every tool that is not read-only has an explicit destructive choice', () => {
  const writers = Object.keys(commands).filter(
    name => Reflect.get(Reflect.get(commands, name), 'readOnly') !== true
  )
  assert.deepEqual(new Set(Object.keys(destructiveTools)), new Set(writers))
})
