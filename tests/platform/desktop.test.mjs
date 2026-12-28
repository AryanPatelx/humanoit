import {mayNavigate, mayUse, popupTarget, timingLine} from '../../desktop/rules.ts'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import test from 'node:test'

const editor = 'http://127.0.0.1:5872/editor?engine=epic'

await test('the window stays on the local editor', () => {
  assert.equal(mayNavigate('http://127.0.0.1:5872/editor', editor), true)
  for (const url of ['http://127.0.0.1:5850/editor', 'https://example.com/', 'file:///x', 'not a url']) {
    assert.equal(mayNavigate(url, editor), false, url)
  }
})

await test('popups open for pairing, leave for the browser or are refused', () => {
  assert.equal(popupTarget('about:blank', editor), 'window')
  assert.equal(popupTarget('http://127.0.0.1:5868/pair', editor), 'window')
  assert.equal(popupTarget('https://example.com/', editor), 'browser')
  assert.equal(popupTarget('file:///x', editor), 'deny')
})

await test('only the editor gets only the permissions it asks for', () => {
  assert.equal(mayUse('fileSystem', 'http://127.0.0.1:5872/editor', editor), true)
  assert.equal(mayUse('geolocation', 'http://127.0.0.1:5872/editor', editor), false)
  assert.equal(mayUse('fileSystem', 'https://example.com/', editor), false)
})

await test('the timing line says whether the saved skin was used', () => {
  assert.equal(timingLine({skinLink: 250, steps: {server: 2700}}), 'server 2.7 s | saved skin reused')
  assert.equal(timingLine({skinLink: 20_000, steps: {}}), ' | skin prepared again')
  assert.equal(timingLine({skinLink: null, steps: {}}), ' | no skin')
})

await test('the skin shader still has the function the timing looks for', async () => {
  const url = new globalThis.URL('../../src/extremities/foot-skin.js', import.meta.url)
  assert.match(await readFile(url, 'utf8'), /void footSkin\(/u)
})
