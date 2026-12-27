import {Box3, MathUtils, Triangle, Vector3} from 'three'
import {chunks, writeGlb} from '../../src/rig/sparse.js'
import {
  necklaceCamera,
  necklaceGlb,
  necklaceMeasurements,
  necklaceProvider,
  reviewNecklaceCaptures
} from '../fixtures/necklace.mjs'
import assert from 'node:assert/strict'
import {projectionKey} from '../../src/automation/controls.js'
import {readGLB} from '../../src/conform/geometry.js'
import {z} from 'zod'

/** @import {Capture, Points, View} from '../fixtures/necklace.mjs' */
/** @typedef {ArrayLike<number>} Bytes */
/** @typedef {(request: Readonly<{partId: string, views: readonly string[]}>) => Uint8Array} Generate */

// The gate bans bare 0 and 1 in expressions here, hence their names.
const amounts = {half: 0.5, one: 1, stride: 3, zero: 0},
  bitmap = {byte: 255, channels: 4, cmPerMetre: 100, pixels: 512},
  cobalt = {alpha: 1, blue: 0.8, green: 0.1, red: 0.05},
  decode =
    /** @type {(bytes: Bytes) => {color: number[], points: Points}} Unindexed fixture GLBs only (3 points a face); metres. */
    bytes => {
      const dye = z.object({baseColorFactor: z.array(z.number()), metallicFactor: z.literal(amounts.zero)}),
        material = z.object({pbrMetallicRoughness: dye}),
        materials = z.tuple([material]),
        {positions} = z.object({positions: z.instanceof(Float32Array)}).parse(readGLB(bytes)),
        metres = [...positions].map(value => value / bitmap.cmPerMetre),
        points = Array.from({length: metres.length / amounts.stride}, () =>
          metres.splice(amounts.zero, amounts.stride)
        ),
        [{pbrMetallicRoughness}] = z.object({materials}).parse(chunks(bytes).json).materials
      return {color: pbrMetallicRoughness.baseColorFactor, points}
    },
  defect = {axis: new Vector3().setZ(amounts.one), scale: 1.25, tiltDeg: 0.1, vMm: -19, zMm: 12},
  everyError = ['bounds', 'left', 'right', 'tab', 'tip'],
  gold = '0.8,0.45,0.08,1',
  isAccepted =
    /** @type {(bytes: Bytes) => boolean} Measurements and dye only; real acceptance also needs the fixed views. */
    bytes => {
      const {color, points} = decode(bytes)
      return necklaceMeasurements(points).passed && String(color) === gold
    },
  leastShared = {front: 97, left: 95, reference: 100, threeQuarter: 97},
  limits = {dyeError: 154.667, ndc: 0.000001, noise: 0.001},
  localReset =
    /** @type {(bytes: Bytes) => Uint8Array} Same mesh; placement and dye reset in the GLB JSON. */
    bytes => {
      const anyObject = z.looseObject({}),
        glb = chunks(bytes),
        material = z.looseObject({pbrMetallicRoughness: anyObject}),
        reset = z.looseObject({materials: z.tuple([material]), nodes: z.tuple([anyObject])}).parse(glb.json),
        [dyed] = reset.materials,
        [placed] = reset.nodes
      placed.translation = [amounts.zero, amounts.zero, amounts.zero]
      dyed.pbrMetallicRoughness.baseColorFactor = gold.split(',').map(Number)
      return writeGlb(reset, glb.bin)
    },
  partId = 'node:0/primitive:0',
  parts = {
    anchorsNarrowed: necklaceGlb({deform: at => at.setX(at.x - Number(!at.y) * at.x * amounts.half)}),
    anchorsTwisted: necklaceGlb({deform: at => at.setZ(at.z + Number(!at.y) * Math.sign(at.x) * defect.zMm)}),
    backShort: necklaceGlb({deform: at => at.setY(at.y * Math.max(amounts.half, Math.sign(at.z)))}),
    filledV: necklaceGlb({deform: at => at.setY(at.y - Number(at.y === defect.vMm) * defect.vMm)}),
    flattened: necklaceGlb({deform: vertex => vertex.setZ(amounts.zero)}),
    frontShort: necklaceGlb({deform: at => at.setY(at.y * Math.max(amounts.half, -Math.sign(at.z)))}),
    holed: necklaceGlb({color: cobalt, missingTab: true}),
    intact: necklaceGlb(),
    missingTab: necklaceGlb({missingTab: true}),
    nudged: necklaceGlb({offsetMm: 0.9}),
    overNudged: necklaceGlb({offsetMm: 1.1}),
    oversized: necklaceGlb({deform: vertex => vertex.multiplyScalar(defect.scale)}),
    retriangulated: necklaceGlb({steps: 2}),
    rotated: necklaceGlb({deform: at => at.applyAxisAngle(defect.axis, MathUtils.degToRad(defect.tiltDeg))}),
    shifted: necklaceGlb({offsetMm: 12}),
    wrongDye: necklaceGlb({color: cobalt})
  },
  partsBy = new Map(Object.entries(parts)),
  repair =
    /** @type {(bytes: Bytes, provider: Readonly<{generate: Generate}>) => Bytes} Local fixes, then one call. */
    (bytes, provider) => {
      for (const propose of [
        () => bytes,
        () => localReset(bytes),
        () => provider.generate({partId, views: ['front', 'left']})
      ]) {
        const candidate = propose()
        if (isAccepted(candidate)) {
          return candidate
        }
      }
      return bytes
    },
  repairs =
    /** @type {(input: Bytes, respond: () => Uint8Array, expected: Bytes) => number} Provider calls. */
    (input, respond, expected) => {
      const before = Uint8Array.from(input),
        provider = necklaceProvider(partId, respond)
      assert.deepEqual(repair(input, provider), expected)
      assert.deepEqual(input, before)
      return provider.state.calls
    },
  snapshot =
    /** @type {(bytes: Bytes, view: View) => Capture} Coverage through the fixed camera in the GLB color. */
    (bytes, view) => {
      const {color, points} = decode(bytes),
        camera = necklaceCamera(view),
        centre = new Vector3(),
        half = bitmap.pixels * amounts.half,
        pixels = new Uint8Array(bitmap.pixels * bitmap.pixels * bitmap.channels),
        projected = points.map(point => {
          const seen = new Vector3().fromArray(point).project(camera)
          assert.ok(Math.min(...seen) >= -amounts.one && Math.max(...seen) <= amounts.one, 'outside crop')
          return new Vector3((seen.x + amounts.one) * half, (amounts.one - seen.y) * half, amounts.zero)
        }),
        rgba = color.map(channel => Math.round(channel * bitmap.byte)),
        triangle = new Triangle()
      for (let start = 0; start < projected.length; start += amounts.stride) {
        const corners = projected.slice(start, start + amounts.stride),
          {max, min} = new Box3().setFromPoints(corners)
        triangle.setFromPointsAndIndices(corners, amounts.zero, amounts.one, amounts.stride - amounts.one)
        for (let row = Math.round(min.y); row < Math.round(max.y); row += amounts.one) {
          for (let col = Math.round(min.x); col < Math.round(max.x); col += amounts.one) {
            if (triangle.containsPoint(centre.set(col + amounts.half, row + amounts.half, amounts.zero))) {
              pixels.set(rgba, (row * bitmap.pixels + col) * bitmap.channels)
            }
          }
        }
      }
      return {cameraKey: projectionKey(camera, bitmap.pixels, bitmap.pixels), pixels, view}
    },
  synthetic =
    /** @type {(view: View, covered: number) => Capture} Capture with that many leading pixels covered. */
    (view, covered) => {
      const pixels = new Uint8Array(bitmap.pixels * bitmap.pixels * bitmap.channels)
      pixels.fill(bitmap.byte, amounts.zero, covered * bitmap.channels)
      return {cameraKey: projectionKey(necklaceCamera(view), bitmap.pixels, bitmap.pixels), pixels, view}
    },
  // Hand-derived for the authored front tab corner: x/0.032 front, -z/0.032 left, (x-z)cos45/0.032 between.
  tabCorner = {xMetres: 0.014, yMetres: -0.026, zMetres: 0.002},
  tabNdc = {front: 0.4375, left: -0.0625, threeQuarter: 0.265165, vertical: -0.1875},
  threshold =
    /** @type {(view: View) => void} Pins the camera, then the limit passes and one pixel fewer fails. */
    view => {
      const approved = synthetic(view, leastShared.reference),
        seen = new Vector3(...Object.values(tabCorner)).project(necklaceCamera(view)),
        short = synthetic(view, leastShared[view] - amounts.one)
      assert.ok(Math.abs(seen.x - tabNdc[view]) < limits.ndc, `${view} x ${seen.x}`)
      assert.ok(Math.abs(seen.y - tabNdc.vertical) < limits.ndc, `${view} y ${seen.y}`)
      assert.ok(reviewNecklaceCaptures(approved, synthetic(view, leastShared[view])).shapePassed, view)
      assert.ok(!reviewNecklaceCaptures(approved, short).shapePassed, view)
    },
  verifyProvider = () => {
    const request = {partId, views: ['front', 'left']},
      retried = necklaceProvider(partId, () => parts.intact)
    retried.generate(request)
    assert.throws(() => retried.generate(request), /retry/u)
    assert.equal(retried.state.calls, amounts.one + amounts.one)
    for (const malformed of [
      {partId: 'node:1/primitive:0', views: request.views},
      {partId, views: ['front']},
      {partId, views: ['front', 'left', 'threeQuarter']},
      {camera: necklaceCamera('threeQuarter'), partId, views: request.views}
    ]) {
      const provider = necklaceProvider(partId, () => parts.intact)
      assert.throws(() => provider.generate(malformed))
      assert.equal(provider.state.calls, amounts.one)
    }
  },
  verifyRepair = () => {
    const broken = necklaceProvider(partId, () => {
        throw new Error('local fixture provider failed')
      }),
      {intact, missingTab, oversized, retriangulated, shifted, wrongDye} = parts,
      calls = [
        repairs(intact, () => intact, intact),
        repairs(shifted, () => intact, localReset(shifted)),
        repairs(wrongDye, () => intact, localReset(wrongDye)),
        repairs(missingTab, () => retriangulated, retriangulated),
        repairs(missingTab, () => oversized, missingTab)
      ]
    assert.deepEqual(calls, [amounts.zero, amounts.zero, amounts.zero, amounts.one, amounts.one])
    for (const input of [shifted, wrongDye]) {
      assert.deepEqual(chunks(localReset(input)).bin, chunks(input).bin)
    }
    assert.throws(() => repair(missingTab, broken), /provider failed/u)
    assert.equal(broken.state.calls, amounts.one)
  },
  verifyShapes = () => {
    for (const {exact, part, wrong} of [
      {part: 'intact', wrong: []},
      {part: 'retriangulated', wrong: []},
      {part: 'rotated', wrong: []},
      {part: 'filledV', wrong: []},
      // 1 mm is only the shape tolerance: the 0.97 views are far stricter (front rejects a 0.15 mm shift).
      {part: 'nudged', wrong: []},
      {part: 'overNudged', wrong: everyError},
      {exact: {bounds: 12, lengthMm: 40}, part: 'shifted', wrong: everyError},
      {part: 'flattened', wrong: everyError},
      {part: 'anchorsNarrowed', wrong: ['bounds', 'left', 'right']},
      {part: 'anchorsTwisted', wrong: ['bounds', 'left', 'right']},
      {part: 'backShort', wrong: ['tab', 'tip']},
      {part: 'frontShort', wrong: ['tab', 'tip']},
      // Without the tab, (8,-26) is nearest to both tab corners; (14,-32) is hypot(6, 6) mm from it.
      {exact: {tab: 8.485, tip: 0}, part: 'missingTab', wrong: ['tab']},
      {exact: {bounds: 10, lengthMm: 50}, part: 'oversized', wrong: everyError},
      // Extra vertices satisfy every corner of the oversized part, so only the bounds can reject it.
      {part: 'oversized intact', wrong: ['bounds']}
    ]) {
      const cloud = part.split(' ').flatMap(name => decode(partsBy.get(name) ?? new Uint8Array()).points),
        {errorsMm, lengthMm, passed} = necklaceMeasurements(cloud),
        measured = new Map([...Object.entries(errorsMm), ['lengthMm', lengthMm]]),
        names = Object.keys(errorsMm).filter(name => Number(measured.get(name)) > amounts.one)
      for (const [name, expected] of Object.entries(exact ?? {})) {
        const offMm = Number(measured.get(name)) - expected
        assert.ok(Math.abs(offMm) < limits.noise, `${part} ${name} ${measured.get(name)}`)
      }
      assert.deepEqual({errorsMm, names, part}, {errorsMm, names: wrong, part})
      assert.equal(passed, wrong.length === amounts.zero, `${part} ${JSON.stringify(errorsMm)}`)
    }
  },
  verifyThresholds = () => {
    const empty = synthetic('front', amounts.zero),
      front = synthetic('front', leastShared.reference),
      lit = new Uint8Array(bitmap.channels).fill(bitmap.byte),
      moved = {cameraKey: 'changed', pixels: front.pixels, view: front.view},
      opaque = synthetic('front', bitmap.pixels * bitmap.pixels),
      short = {cameraKey: front.cameraKey, pixels: lit, view: front.view}
    assert.throws(() => reviewNecklaceCaptures(front, moved))
    assert.throws(() => reviewNecklaceCaptures(moved, moved))
    assert.throws(() => reviewNecklaceCaptures(empty, front), /empty or opaque reference/u)
    assert.throws(() => reviewNecklaceCaptures(opaque, front), /empty or opaque reference/u)
    assert.throws(() => reviewNecklaceCaptures(front, opaque), /opaque capture/u)
    assert.throws(() => reviewNecklaceCaptures(short, front))
    assert.throws(() => reviewNecklaceCaptures(front, short))
    assert.throws(() => reviewNecklaceCaptures(front, synthetic('left', leastShared.reference)))
    assert.equal(reviewNecklaceCaptures(front, empty).colorError, Infinity)
  },
  // Verdicts are front, left, threeQuarter. A profile can hide a defect; another view must catch it.
  verifyViews = () => {
    const {intact} = parts,
      shots = [snapshot(intact, 'front'), snapshot(intact, 'left'), snapshot(intact, 'threeQuarter')]
    for (const {part, verdicts} of [
      {part: 'retriangulated', verdicts: [true, true, true]},
      {part: 'rotated', verdicts: [true, true, true]},
      {part: 'filledV', verdicts: [false, true, false]},
      {part: 'shifted', verdicts: [false, true, false]},
      {part: 'oversized', verdicts: [false, false, false]},
      {part: 'flattened', verdicts: [true, false, false]},
      {part: 'anchorsTwisted', verdicts: [true, false, false]},
      {part: 'missingTab', verdicts: [false, true, false]}
    ]) {
      const glb = partsBy.get(part) ?? new Uint8Array(),
        passed = shots.map(shot => reviewNecklaceCaptures(shot, snapshot(glb, shot.view)).shapePassed)
      assert.deepEqual({part, passed}, {part, passed: verdicts})
    }
    for (const shot of shots) {
      const dyed = reviewNecklaceCaptures(shot, snapshot(parts.wrongDye, shot.view)),
        holed = reviewNecklaceCaptures(shot, snapshot(parts.holed, shot.view)),
        repeat = reviewNecklaceCaptures(shot, snapshot(parts.retriangulated, shot.view))
      assert.deepEqual([repeat.iou, repeat.colorError], [amounts.one, amounts.zero])
      assert.equal(holed.colorError, dyed.colorError)
      assert.deepEqual([dyed.iou, dyed.shapePassed], [amounts.one, true])
      // Mean of the 8-bit channel differences, (191 + 89 + 184) / 3.
      assert.ok(Math.abs(dyed.colorError - limits.dyeError) < limits.noise)
    }
  }
// Plain calls: each node:test registration form here trips a strict rule (floating promise, async or await).
verifyProvider()
assert.notDeepEqual(parts.retriangulated, parts.intact)
verifyShapes()
assert.throws(() => necklaceMeasurements([]))
assert.throws(() => necklaceMeasurements([[Number.NaN, amounts.zero, amounts.zero]]))
verifyRepair()
threshold('front')
threshold('left')
threshold('threeQuarter')
verifyThresholds()
verifyViews()
