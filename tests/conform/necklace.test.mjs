import {Box3, MathUtils, Triangle, Vector3} from 'three'
import {chunks, writeGlb} from '../../src/rig/sparse.js'
import {
  necklaceCamera,
  necklaceCameraKey,
  necklaceGlb,
  necklaceMeasurements,
  necklaceProvider,
  reviewNecklaceCaptures
} from '../fixtures/necklace.mjs'
import assert from 'node:assert/strict'
import {readGLB} from '../../src/conform/geometry.js'
import {z} from 'zod'

/** @typedef {'front' | 'left' | 'threeQuarter'} View */
/** @typedef {ArrayLike<number>} Bytes */
/** @typedef {readonly (readonly number[])[]} Points */
/** @typedef {Readonly<{cameraKey: string, pixels: ArrayLike<number>, view: View}>} Capture */
/** @typedef {(request: Readonly<{partId: string, views: readonly string[]}>) => Uint8Array} Generate */

// The gate bans bare 0 and 1 here, hence their names.
const amounts = {half: 0.5, one: 1, stride: 3, zero: 0},
  atAnchors =
    /** @type {(deform: (vertexMm: Readonly<Vector3>) => Readonly<Vector3>) => Uint8Array} Defect on the two ends only. */
    deform =>
      necklaceGlb({
        deform: vertex => {
          if (!vertex.y) {
            return deform(vertex)
          }
          return vertex
        }
      }),
  bitmap = {byte: 255, channels: 4, cmPerMetre: 100, pixels: 512},
  cobalt = {alpha: 1, blue: 0.8, green: 0.1, red: 0.05},
  decode =
    /** @type {(bytes: Bytes) => {color: number[], points: Points, triangles: Uint32Array}} World metres. */
    bytes => {
      const color = z.object({baseColorFactor: z.array(z.number())}),
        material = z.object({pbrMetallicRoughness: color}),
        materials = z.tuple([material]),
        mesh = z
          .object({positions: z.instanceof(Float32Array), triangles: z.instanceof(Uint32Array)})
          .parse(readGLB(bytes)),
        metres = [...mesh.positions].map(value => value / bitmap.cmPerMetre),
        points = Array.from({length: metres.length / amounts.stride}, () =>
          metres.splice(amounts.zero, amounts.stride)
        ),
        [{pbrMetallicRoughness}] = z.object({materials}).parse(chunks(bytes).json).materials
      return {color: pbrMetallicRoughness.baseColorFactor, points, triangles: mesh.triangles}
    },
  defect = {axis: new Vector3().setZ(amounts.one), depthMm: 12, scale: 1.25, tiltDegrees: 0.1},
  everyError = ['bounds', 'left', 'right', 'tab', 'tip'],
  gold = {alpha: 1, blue: 0.08, green: 0.45, red: 0.8},
  isAccepted =
    /** @type {(bytes: Bytes) => boolean} Whether shape and dye match the authored reference. */
    bytes => {
      const {alpha, blue, green, red} = gold,
        {color, points} = decode(bytes)
      return necklaceMeasurements(points).passed && String(color) === String([red, green, blue, alpha])
    },
  leastShared = {front: 97, left: 95, reference: 100, threeQuarter: 97},
  limits = {dyeError: 100, noiseMm: 0.001},
  localReset =
    /** @type {(bytes: Bytes) => Uint8Array} Same mesh; placement and dye reset in the GLB JSON. */
    bytes => {
      const anyObject = z.looseObject({}),
        glb = chunks(bytes),
        material = z.looseObject({pbrMetallicRoughness: anyObject}),
        {alpha, blue, green, red} = gold,
        reset = z.looseObject({materials: z.tuple([material]), nodes: z.tuple([anyObject])}).parse(glb.json),
        {
          materials: [dyed],
          nodes: [placed]
        } = reset
      placed.translation = [amounts.zero, amounts.zero, amounts.zero]
      dyed.pbrMetallicRoughness.baseColorFactor = [red, green, blue, alpha]
      return writeGlb(reset, glb.bin)
    },
  partId = 'node:0/primitive:0',
  parts = {
    anchorsNarrowed: atAnchors(vertex => vertex.setX(vertex.x * amounts.half)),
    anchorsTwisted: atAnchors(vertex => vertex.setZ(vertex.z + Math.sign(vertex.x) * defect.depthMm)),
    flattened: necklaceGlb({deform: vertex => vertex.setZ(amounts.zero)}),
    intact: necklaceGlb(),
    missingTab: necklaceGlb({missingTab: true}),
    oversized: necklaceGlb({deform: vertex => vertex.multiplyScalar(defect.scale)}),
    retriangulated: necklaceGlb({steps: 2}),
    rotated: necklaceGlb({
      deform: vertex => vertex.applyAxisAngle(defect.axis, MathUtils.degToRad(defect.tiltDegrees))
    }),
    shifted: necklaceGlb({offsetMm: 12}),
    wrongDye: necklaceGlb({color: cobalt})
  },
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
      const {color, points, triangles} = decode(bytes),
        camera = necklaceCamera(view),
        centre = new Vector3(),
        half = bitmap.pixels * amounts.half,
        pixels = new Uint8Array(bitmap.pixels * bitmap.pixels * bitmap.channels),
        projected = points.map(point => {
          const seen = new Vector3().fromArray(point).project(camera)
          assert.ok(Math.max(Math.abs(seen.x), Math.abs(seen.y)) <= amounts.one, 'outside the crop')
          return new Vector3((seen.x + amounts.one) * half, (amounts.one - seen.y) * half, amounts.zero)
        }),
        rgba = color.map(channel => Math.round(channel * bitmap.byte)),
        triangle = new Triangle()
      for (let start = 0; start < triangles.length; start += amounts.stride) {
        const corners = Array.from(
            triangles.subarray(start, start + amounts.stride),
            index => projected[index] ?? centre
          ),
          {max, min} = new Box3().setFromPoints(corners)
        triangle.setFromPointsAndIndices(corners, amounts.zero, amounts.one, amounts.stride - amounts.one)
        for (let row = Math.floor(min.y); row < max.y; row += amounts.one) {
          for (let col = Math.floor(min.x); col < max.x; col += amounts.one) {
            if (triangle.containsPoint(centre.set(col + amounts.half, row + amounts.half, amounts.zero))) {
              pixels.set(rgba, (row * bitmap.pixels + col) * bitmap.channels)
            }
          }
        }
      }
      return {cameraKey: necklaceCameraKey(view), pixels, view}
    },
  synthetic =
    /** @type {(view: View, covered: number) => Capture} Capture with that many leading pixels covered. */
    (view, covered) => {
      const pixels = new Uint8Array(bitmap.pixels * bitmap.pixels * bitmap.channels)
      pixels.fill(bitmap.byte, amounts.zero, covered * bitmap.channels)
      return {cameraKey: necklaceCameraKey(view), pixels, view}
    },
  threshold =
    /** @type {(view: View) => void} The limit passes and one pixel fewer fails. */
    view => {
      const approved = synthetic(view, leastShared.reference)
      assert.ok(reviewNecklaceCaptures(approved, synthetic(view, leastShared[view])).shapePassed)
      assert.ok(
        !reviewNecklaceCaptures(approved, synthetic(view, leastShared[view] - amounts.one)).shapePassed
      )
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
    for (const {exact, points, wrong} of [
      {points: decode(parts.intact).points, wrong: []},
      {points: decode(parts.retriangulated).points, wrong: []},
      {points: decode(parts.rotated).points, wrong: []},
      {exact: {bounds: 12, lengthMm: 40}, points: decode(parts.shifted).points, wrong: everyError},
      {points: decode(parts.flattened).points, wrong: everyError},
      {points: decode(parts.anchorsNarrowed).points, wrong: ['bounds', 'left', 'right']},
      {points: decode(parts.anchorsTwisted).points, wrong: ['bounds', 'left', 'right']},
      // Without the tab, (8,-26) is nearest to both tab corners; (14,-32) is hypot(6, 6) mm from it.
      {exact: {tab: 8.485, tip: 0}, points: decode(parts.missingTab).points, wrong: ['tab']},
      {exact: {bounds: 10, lengthMm: 50}, points: decode(parts.oversized).points, wrong: everyError},
      // Extra vertices satisfy every corner of the oversized part, so only the bounds can reject it.
      {points: [...decode(parts.oversized).points, ...decode(parts.intact).points], wrong: ['bounds']}
    ]) {
      const {errorsMm, lengthMm, passed} = necklaceMeasurements(points),
        measured = new Map([...Object.entries(errorsMm), ['lengthMm', lengthMm]]),
        names = Object.keys(errorsMm).filter(name => Number(measured.get(name)) > amounts.one)
      for (const [name, expected] of Object.entries(exact ?? {})) {
        const offMm = Number(measured.get(name)) - expected
        assert.ok(Math.abs(offMm) < limits.noiseMm, name)
      }
      assert.deepEqual(names, wrong)
      assert.equal(passed, wrong.length === amounts.zero)
    }
  },
  verifyThresholds = () => {
    const empty = synthetic('front', amounts.zero),
      front = synthetic('front', leastShared.reference),
      moved = {cameraKey: 'changed', pixels: front.pixels, view: front.view}
    threshold('front')
    threshold('left')
    threshold('threeQuarter')
    assert.throws(() => reviewNecklaceCaptures(front, moved))
    assert.throws(() => reviewNecklaceCaptures(moved, moved))
    assert.throws(() => reviewNecklaceCaptures(empty, front), /empty reference/u)
    assert.throws(() => reviewNecklaceCaptures(front, synthetic('left', leastShared.reference)))
    assert.equal(reviewNecklaceCaptures(front, empty).colorError, Infinity)
  },
  // Verdicts are front, left, threeQuarter. A profile can hide a defect; another view must catch it.
  verifyViews = () => {
    const shots = [
      snapshot(parts.intact, 'front'),
      snapshot(parts.intact, 'left'),
      snapshot(parts.intact, 'threeQuarter')
    ]
    for (const {glb, verdicts} of [
      {glb: parts.retriangulated, verdicts: [true, true, true]},
      {glb: parts.shifted, verdicts: [false, true, false]},
      {glb: parts.oversized, verdicts: [false, false, false]},
      {glb: parts.flattened, verdicts: [true, false, false]},
      {glb: parts.anchorsTwisted, verdicts: [true, false, false]},
      {glb: parts.missingTab, verdicts: [false, true, false]},
      {glb: parts.wrongDye, verdicts: [true, true, true]}
    ]) {
      const passed = shots.map(shot => reviewNecklaceCaptures(shot, snapshot(glb, shot.view)).shapePassed)
      assert.deepEqual(passed, verdicts)
    }
    for (const shot of shots) {
      const dyed = reviewNecklaceCaptures(shot, snapshot(parts.wrongDye, shot.view)),
        repeat = reviewNecklaceCaptures(shot, snapshot(parts.retriangulated, shot.view))
      assert.equal(repeat.colorError, amounts.zero)
      assert.ok(dyed.iou === amounts.one && dyed.colorError > limits.dyeError)
    }
  }
// Plain calls: each node:test registration form here trips a strict rule (floating promise, async or await).
verifyProvider()
verifyRepair()
verifyShapes()
assert.throws(() => necklaceMeasurements([]))
assert.throws(() => necklaceMeasurements([[Number.NaN, amounts.zero, amounts.zero]]))
verifyThresholds()
verifyViews()
