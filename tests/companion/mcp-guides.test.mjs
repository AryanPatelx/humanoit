import {mkdtemp, readFile, rm} from 'node:fs/promises'
import {Client} from '@modelcontextprotocol/sdk/client/index.js'
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js'
import assert from 'node:assert/strict'
import {guidePaths} from '../../src/automation/tool-catalog.js'
import {stageShared} from '../../companion/build.mjs'
import test from 'node:test'
import {tmpdir} from 'node:os'

const client = new Client({name: 'staging-test', version: '1'}),
  // Claude Code shows this many characters of the instructions by default.
  shown = 4096,
  verifyGuides = async () => {
    const checks = [],
      {resources} = await client.listResources()
    assert.deepEqual(
      resources,
      Object.keys(guidePaths).map(name => ({mimeType: 'text/markdown', name, uri: `humanoit://${name}`}))
    )
    for (const [name, source] of Object.entries(guidePaths)) {
      const check = test(`guide ${name}`, async () => {
        const text = await readFile(source, 'utf8'),
          uri = `humanoit://${name}`
        assert.ok(text)
        assert.deepEqual(await client.readResource({uri}), {
          contents: [{mimeType: 'text/markdown', text, uri}]
        })
      })
      checks.push(check)
    }
    await Promise.all(checks)
  },
  verifyStart = async () => {
    const start = await readFile('mcp/start.md', 'utf8')
    assert.ok(start.length <= shown, `mcp/start.md has ${String(start.length)} characters.`)
    assert.equal(client.getInstructions(), start + (await readFile('mcp/SKILL.md', 'utf8')))
    for (const name of Object.keys(guidePaths)) {
      assert.ok(start.includes(`humanoit://${name}\``), `mcp/start.md does not name ${name}.`)
    }
  },
  verifyPrompts = async () => {
    const checks = [],
      {prompts} = await client.listPrompts()
    assert.ok(prompts.length)
    for (const {name} of prompts) {
      const check = test(`prompt ${name}`, async () => {
        const {messages} = await client.getPrompt({name})
        assert.ok(messages.length)
        for (const {content} of messages) {
          assert.ok(content.type === 'text' && content.text)
        }
      })
      checks.push(check)
    }
    await Promise.all(checks)
  }

await test('the staged MCP server serves every guide and prompt', async () => {
  const dir = await mkdtemp(`${tmpdir()}/humanoit-guides-`),
    stage = `${dir}/stage`
  try {
    await stageShared(stage)
    await client.connect(
      new StdioClientTransport({
        args: [`${stage}/mcp/server.mjs`, 'https://editor.example.com'],
        command: globalThis.process.execPath,
        cwd: stage,
        // The SDK supplies PATH and SYSTEMROOT; these overrides keep user settings out.
        env: {HOME: dir, LOCALAPPDATA: dir, USERPROFILE: dir, XDG_CONFIG_HOME: dir}
      })
    )
    await verifyGuides()
    await verifyStart()
    await verifyPrompts()
  } finally {
    await client.close()
    await rm(dir, {force: true, recursive: true})
  }
})
