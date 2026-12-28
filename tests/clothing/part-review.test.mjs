// Browser check of the part preview: node --test tests/clothing/part-review.test.mjs (needs Chrome).
import {fitDistance, frameAll} from '../../scripts/fit/part-layout.ts'
import {chromium} from 'playwright-core'
import {createServer} from 'vite'
import {splitFaces} from '../../scripts/fit/part-source.ts'
import {writeGlb} from '../../src/rig/sparse.js'

/** @import {ConsoleMessage, Route} from 'playwright-core' */
/** @type {(label: string, passed: boolean) => void} */
const verify = (label, passed) => {
  if (!passed) {
    throw new Error(label)
  }
}
// A fused pendant: a flat 2 m plate of 8 triangles on 9 shared vertices. A second copy stands beside it.
const size = {height: 700, width: 1100}
const steps = [0, 1, 2]
const points = steps.flatMap(row => steps.flatMap(column => [column - 1, row - 1, 0]))
const corners = [0, 1, 3, 4].flatMap(at => [at, at + 1, at + 4, at, at + 4, at + 3])
const vertexBytes = new Uint8Array(new Float32Array(points).buffer)
const body = new Uint8Array([...vertexBytes, ...new Uint8Array(new Uint32Array(corners).buffer)])
const first = 'node:0/primitive:0'
const second = 'node:1/primitive:0'

// The same two drawn squares with shared, separate or sequential position storage.
const squareCorners = [0, 1, 2, 0, 2, 3]
/**
 * @param {'shared' | 'separate' | 'sequential'} layout
 * @param {boolean} [invalid] - A neighboring triangle references a missing vertex.
 */
const squares = (layout, invalid = false) => {
  const shared = layout === 'shared'
  const indexed = layout !== 'sequential'
  const side = 1 / 32
  const secondX = 10 * side
  /** @type {readonly (readonly [number, number, number])[]} */
  const square = [
    [0, 0, 0],
    [side, 0, 0],
    [side, side, 0],
    [0, side, 0]
  ]
  const vertexCount = indexed ? square.length : squareCorners.length
  const positions = new Uint8Array(
    new Float32Array(
      [0, secondX].flatMap(origin =>
        (indexed ? square : squareCorners.flatMap(index => square.slice(index, index + 1))).flatMap(
          ([x, y, z]) => [origin + x, y, z]
        )
      )
    ).buffer
  )
  const neighborCorners = squareCorners.map(index => index + (shared ? vertexCount : 0))
  if (invalid) {
    neighborCorners[0] = vertexCount * 2
  }
  const indices = new Uint8Array(
    new Uint32Array(indexed ? [...squareCorners, ...neighborCorners] : []).buffer
  )
  const data = new Uint8Array([...positions, ...indices])
  const glb = writeGlb(
    {
      accessors: [
        {bufferView: 0, componentType: 5126, count: shared ? vertexCount * 2 : vertexCount, type: 'VEC3'},
        {
          bufferView: 0,
          byteOffset: positions.length / 2,
          componentType: 5126,
          count: vertexCount,
          type: 'VEC3'
        },
        ...(indexed
          ? [
              {bufferView: 1, componentType: 5125, count: squareCorners.length, type: 'SCALAR'},
              {
                bufferView: 1,
                byteOffset: indices.length / 2,
                componentType: 5125,
                count: squareCorners.length,
                type: 'SCALAR'
              }
            ]
          : [])
      ],
      asset: {version: '2.0'},
      bufferViews: [
        {buffer: 0, byteLength: positions.length},
        ...(indexed ? [{buffer: 0, byteLength: indices.length, byteOffset: positions.length}] : [])
      ],
      buffers: [{byteLength: data.length}],
      meshes: [
        {
          primitives: [
            {attributes: {POSITION: 0}, ...(indexed ? {indices: 2} : {})},
            {attributes: {POSITION: shared ? 0 : 1}, ...(indexed ? {indices: 3} : {})}
          ]
        }
      ],
      nodes: [{mesh: 0}],
      scene: 0,
      scenes: [{nodes: [0]}]
    },
    data
  )
  return {buffer: globalThis.Buffer.from(glb), mimeType: 'model/gltf-binary', name: 'squares.glb'}
}
/** @param {string} name - Node name, which changes the bytes and so every part ID. */
const pendant = name => ({
  buffer: globalThis.Buffer.from(
    writeGlb(
      {
        accessors: [
          {bufferView: 0, componentType: 5126, count: 9, type: 'VEC3'},
          {bufferView: 1, componentType: 5125, count: corners.length, type: 'SCALAR'}
        ],
        asset: {version: '2.0'},
        bufferViews: [
          {buffer: 0, byteLength: vertexBytes.length},
          {buffer: 0, byteLength: corners.length * 4, byteOffset: vertexBytes.length}
        ],
        buffers: [{byteLength: body.length}],
        meshes: [{primitives: [{attributes: {POSITION: 0}, indices: 1}]}],
        nodes: [
          {mesh: 0, name},
          {mesh: 0, translation: [3, 0, 0]}
        ],
        scene: 0,
        scenes: [{nodes: [0, 1]}]
      },
      body
    )
  ),
  mimeType: 'model/gltf-binary',
  name: 'pendant.glb'
})

/** @type {(target: Readonly<Pick<EventTarget, 'addEventListener'>>, name: string) => Promise<void>} */
const once = async (target, name) => {
  await new Promise(resolve => {
    target.addEventListener(name, resolve, {once: true})
  })
}

const run = async () => {
  const server = await createServer({
    configFile: 'scripts/fit/part-review.config.ts',
    logLevel: 'error',
    root: 'scripts/fit',
    server: {port: 0}
  })
  await server.listen()
  const browser = await chromium.launch({args: ['--enable-unsafe-swiftshader'], channel: 'chrome'})
  try {
    const page = await browser.newPage({viewport: size})
    /** @type {string[]} */
    const problems = []
    page.on('pageerror', (/** @type {unknown} */ error) => {
      problems.push(String(error))
    })
    page.on('console', (/** @type {Readonly<Pick<ConsoleMessage, 'text' | 'type'>>} */ message) => {
      // The refused checks answer 400, which the browser logs.
      if (message.type() === 'error' && !message.text().includes('400')) {
        problems.push(message.text())
      }
    })
    await page.goto(`${String(server.resolvedUrls?.local[0])}part-review.html`)
    const canvas = page.locator('canvas')
    const check = page.getByRole('button', {name: 'Check mask'})
    const faces = page.getByLabel('Face numbers')
    const link = page.getByRole('link', {name: 'Save mask'})
    const list = page.locator('select')
    const mask = page.locator('#mask')
    /** @type {(text: Readonly<RegExp>) => Promise<void>} */
    const says = async text => {
      await mask.filter({hasText: text}).waitFor()
    }
    /** @type {(name: string) => Promise<void>} */
    const open = async name => {
      await page.getByLabel('Local GLB').setInputFiles(pendant(name))
      await page.getByText(/^2 parts/u).waitFor()
    }
    // The shared accessor is a storage detail, not the bounds of either drawn part.
    await page.emulateMedia({reducedMotion: 'reduce'})
    const other = 'node:0/primitive:1'
    const readout = page.locator('output').first()
    /** @param {'shared' | 'separate' | 'sequential'} layout */
    const bounds = async layout => {
      const file = squares(layout)
      const before = globalThis.Buffer.from(file.buffer)
      await page.getByLabel('Local GLB').setInputFiles(file)
      await page.getByText(/^2 parts/u).waitFor()
      await list.selectOption(first)
      const firstReadout = String(await readout.textContent())
      verify(
        `${layout}: A has drawn bounds: ${firstReadout}`,
        firstReadout.includes('Assembled bounds in metres: 0.0000, 0.0000, 0.0000, 0.0313, 0.0313, 0.0000')
      )
      const assembled = await canvas.screenshot()
      // The first B index is four in the shared layout.
      await list.selectOption(other)
      const otherReadout = String(await readout.textContent())
      verify(
        `${layout}: B has drawn bounds: ${otherReadout}`,
        otherReadout.includes('Assembled bounds in metres: 0.3125, 0.0000, 0.0000, 0.3438, 0.0313, 0.0000')
      )
      const neighbor = await canvas.screenshot()
      // Keyboard selection and reduced motion preserve the normal view controls.
      await list.focus()
      await page.keyboard.press('ArrowUp')
      verify('keyboard selects A', (await list.inputValue()) === first)
      await page.getByRole('button', {name: 'Explode'}).click()
      const exploded = await canvas.screenshot()
      verify('exploding changes the layout', !assembled.equals(exploded))
      const frame = await canvas.boundingBox()
      if (frame === null) {
        throw new Error('The preview canvas is not visible.')
      }
      await canvas.click({position: {x: frame.width * 0.73, y: frame.height / 2}})
      verify('right exploded square is in frame', (await list.inputValue()) === other)
      await canvas.click({position: {x: frame.width * 0.27, y: frame.height / 2}})
      verify('left exploded square is in frame', (await list.inputValue()) === first)
      await page.getByLabel('Pick faces').check()
      await canvas.click({position: {x: frame.width * 0.3, y: frame.height * 0.53}})
      verify('pointer still picks original face zero', (await faces.inputValue()) === '0')
      await check.click()
      await says(/^Checked: 1 faces selected, 1 left/u)
      verify('mask can be saved', await link.isVisible())
      await page.getByRole('button', {name: 'Reset'}).click()
      verify('reset preserves the checked mask', await link.isVisible())
      await page.getByRole('button', {name: 'Clear faces'}).click()
      verify('reset restores assembled picture', assembled.equals(await canvas.screenshot()))
      verify('source bytes remain unchanged', file.buffer.equals(before))
      await page.getByLabel('Pick faces').uncheck()
      return {assembled, exploded, neighbor}
    }
    const separate = await bounds('separate')
    const shared = await bounds('shared')
    verify(
      'assembled outline and fill match both indexed layouts',
      separate.assembled.equals(shared.assembled)
    )
    verify('nonzero-index neighbor outline matches', separate.neighbor.equals(shared.neighbor))
    verify(
      'exploded spacing and outline match both indexed layouts',
      separate.exploded.equals(shared.exploded)
    )
    await bounds('sequential')
    await page.getByLabel('Local GLB').setInputFiles(squares('shared', true))
    await page.getByText(/invalid triangle indices/u).waitFor()
    verify(
      'invalid indexed part cannot leave a partial preview',
      (await list.locator('option').count()) === 0
    )
    await page.emulateMedia({reducedMotion: 'no-preference'})
    await open('first')

    // Tap triangles 0 and 1, the lower left square, then 0 again.
    await list.selectOption(first)
    const partId =
      /p[\da-f]{16}-0/u.exec(String(await page.locator('output').first().textContent()))?.[0] ?? ''
    await page.getByLabel('Pick faces').check()
    const frame = await canvas.boundingBox()
    const {height, width, x, y} = frame ?? {height: 0, width: 0, x: 0, y: 0}
    const {center, radius} = frameAll([{max: {x: 4, y: 1, z: 0}, min: {x: -1, y: -1, z: 0}}])
    const scale =
      height / 2 / Math.tan((19 * Math.PI) / 180) / fitDistance(radius, {aspect: width / height, fov: 38})
    /** @type {(atX: number, atY: number) => Promise<void>} */
    const tap = async (atX, atY) => {
      await page.mouse.click(
        x + width / 2 + (atX - center.x) * scale,
        y + height / 2 - (atY - center.y) * scale
      )
    }
    const plain = await canvas.screenshot()
    await tap(-0.3, -0.7)
    await says(/^1 of 8 faces/u)
    await tap(-0.7, -0.3)
    await says(/^2 of 8 faces/u)
    verify('taps give source face numbers', (await faces.inputValue()) === '0, 1')
    await tap(3.3, 0.3)
    verify('a tap on another part changes nothing', (await faces.inputValue()) === '0, 1')
    await tap(-0.3, -0.7)
    await says(/^1 of 8 faces/u)
    verify('a second tap removes the face', (await faces.inputValue()) === '1')
    verify('picked faces are visible', !plain.equals(await canvas.screenshot()))
    await page.getByRole('button', {name: 'Clear faces'}).click()
    await says(/^0 of 8 faces/u)
    verify('clearing restores the picture', plain.equals(await canvas.screenshot()))

    // Keyboard only: type, check and save. The saved mask is the one a person would write.
    await faces.focus()
    await page.keyboard.type('0 1')
    await page.keyboard.press('Tab')
    await page.keyboard.press('Tab')
    await page.keyboard.press('Enter')
    await says(/^Checked: 2 faces selected, 6 left, 3 shared/u)
    await page.keyboard.press('Tab')
    const saved = page.waitForEvent('download')
    await page.keyboard.press('Enter')
    const download = await saved
    const stream = await download.createReadStream()
    const text = String(globalThis.Buffer.concat(await stream.toArray()))
    verify('the file is a plain mask', text === JSON.stringify({faces: [0, 1], id: partId}))
    verify('the file is named after the part', download.suggestedFilename() === `${partId}.faces.json`)
    const split = splitFaces({partId, triangles: corners}, text)
    verify('the packet command accepts it', String(split.selected) === String(corners.slice(0, 6)))

    // Moving parts keeps the mask, editing it takes the link away.
    await page.getByRole('button', {name: 'Reset'}).click()
    verify('a view reset keeps the checked mask', await link.isVisible())
    /** @type {(typed: string, reason: Readonly<RegExp>) => Promise<void>} */
    const refuse = async (typed, reason) => {
      await faces.fill(typed)
      verify(`editing to "${typed}" hides the link`, await link.isHidden())
      await check.click()
      await says(reason)
      verify(`"${typed}" cannot be saved`, await link.isHidden())
    }
    // Keep the exact spelling until the input is valid, including after a pointer pick.
    await faces.fill('0.99999999999999999')
    verify('an ambiguous fraction hides the previously checked link', await link.isHidden())
    verify('a rounded fraction is not painted', plain.equals(await canvas.screenshot()))
    await check.click()
    await says(/whole number/u)
    verify('a rounded fraction cannot be saved', await link.isHidden())
    /** @param {string} typed */
    const verifyInvalidTap = async typed => {
      await faces.fill(typed)
      await tap(-0.3, -0.7)
      verify(`a tap preserves invalid input "${typed}"`, (await faces.inputValue()) === typed)
      verify(`a tap cannot save invalid input "${typed}"`, await link.isHidden())
    }
    await verifyInvalidTap('0.99999999999999999')
    await verifyInvalidTap('1e-999')
    await verifyInvalidTap('0x1')
    await verifyInvalidTap('0.5')
    await verifyInvalidTap('01')
    await verifyInvalidTap('9007199254740992')
    await verifyInvalidTap('0 0')
    await verifyInvalidTap('8')
    await refuse('1e-999', /whole number/u)
    await refuse('0x1', /whole number/u)
    await faces.fill('0, 1')
    await check.click()
    await says(/^Checked: 2 faces selected/u)
    verify('plain comma-separated faces can be saved after correcting input', await link.isVisible())
    await refuse('', /each side/u)
    await refuse('0 1 2 3 4 5 6 7', /each side/u)
    await refuse('0 0', /repeated/u)
    await refuse('0 x', /whole number/u)
    await refuse('8', /out of range/u)

    // Hold a good reply, change something, then let it through.
    /** @type {(label: string, change: () => Promise<void>) => Promise<void>} */
    const race = async (label, change) => {
      await list.selectOption(first)
      await faces.fill('2')
      const gate = new globalThis.EventTarget()
      const held = once(gate, 'release')
      await page.route('**/mask', async (/** @type {Readonly<Pick<Route, 'fetch' | 'fulfill'>>} */ route) => {
        const response = await route.fetch()
        verify('the held reply is a success', response.status() === 200)
        gate.dispatchEvent(new globalThis.Event('ready'))
        await held
        // The page has aborted the request by now, so there may be nothing left to answer.
        await route.fulfill({response}).catch(() => false)
      })
      const ready = once(gate, 'ready')
      await check.click()
      await ready
      await change()
      const settled = await mask.textContent()
      gate.dispatchEvent(new globalThis.Event('release'))
      await page.unrouteAll({behavior: 'wait'})
      await page.waitForTimeout(100)
      verify(`a late reply after a new ${label} is dropped`, (await mask.textContent()) === settled)
      verify(`no link after a new ${label}`, await link.isHidden())
    }
    await race('part', async () => {
      await list.selectOption(second)
    })
    await race('faces', async () => {
      await faces.fill('3')
    })
    await race('file', async () => {
      await open('second')
    })
    verify('a changed source starts with no faces', (await faces.inputValue()) === '')
    await page.getByLabel('Local GLB').setInputFiles([])
    await page.getByText('Closed.').waitFor()
    verify('an emptied file input closes the source', (await list.locator('option').count()) === 0)
    verify('nothing is left to check', await check.isDisabled())
    verify(problems.join('\n'), problems.length === 0)
  } finally {
    await browser.close()
    await server.close()
  }
}
run().catch((/** @type {unknown} */ error) => {
  globalThis.console.error(error)
  globalThis.process.exitCode = 1
})
