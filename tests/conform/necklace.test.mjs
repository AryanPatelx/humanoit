import {Box3, OrthographicCamera, Vector3} from 'three'
import {chunks} from '../../src/rig/sparse.js'
import {inspectGLB} from '../../scripts/inspect-glb.mjs'
import {necklaceGlb, necklaceLandmarkIndices} from '../fixtures/necklace.mjs'
import {z} from 'zod'
import assert from 'node:assert/strict'
import test from 'node:test'

/** @typedef {readonly [number, number, number]} PointMetres */
/** @typedef {Readonly<{bounds: readonly [PointMetres, PointMetres], landmarks: readonly (PointMetres | null)[], color: readonly [number, number, number, number]}>} Part */
/** @typedef {Readonly<{partId: string, views: readonly ['front', 'left']}>} Request */
/** @typedef {(request: Request) => Uint8Array} LocalProposal */
/** @typedef {(candidate: Uint8Array) => void} ReplacePart */
/** @typedef {{currentBytes: Uint8Array, proposalCount: number, replacedBytes: Uint8Array, proposeLocal: LocalProposal, replacePart: ReplacePart}} RepairHarness */
/** @typedef {{bounds: Part['bounds'], front: Box3, left: Box3, threeQuarter: Box3}} ViewBounds */

const testState = {
  axes: Object.freeze({x: 0, y: 1, z: 2}),
  camera: Object.freeze({
    centerYMetres: -0.02,
    farMetres: 1,
    halfWidthMetres: 0.032,
    nearMetres: 0.01,
    orbitMetres: 0.2
  }),
  cameraYawDegrees: Object.freeze({front: 0, left: -90, threeQuarter: 45}),
  expectedColor: Object.freeze({alpha: 1, blue: 0.08, green: 0.45, red: 0.8}),
  expectedGeometry: Object.freeze({
    anchorYMetres: 0,
    depthMetres: 0.004,
    tabXMetres: 0.014,
    tabYMetres: -0.029,
    tipYMetres: -0.04,
    toleranceMetres: 0.001
  }),
  fixtures: Object.freeze({
    correct: necklaceGlb(),
    missingTab: necklaceGlb({missingTab: true}),
    oversized50Mm: necklaceGlb({scale: 1.25}),
    wrongDye: necklaceGlb({wrongDye: true})
  }),
  half: 0.5,
  landmarkSlots: Object.freeze({anchorLeft: 0, anchorRight: 4, tabBottom: 3, tabTop: 2, tipFront: 1}),
  ndc: Object.freeze({maximum: 1, minimum: -1}),
  partId: 'node:0/primitive:0',
  schemas: (() => {
    const coordinates = z.tuple([z.number(), z.number(), z.number()]),
      landmarks = z.tuple([
        coordinates.nullable(),
        coordinates.nullable(),
        coordinates.nullable(),
        coordinates.nullable(),
        coordinates.nullable(),
        coordinates.nullable(),
        coordinates.nullable(),
        coordinates.nullable()
      ]),
      alphaMaterial = z.object({
        pbrMetallicRoughness: z.object({
          baseColorFactor: z.tuple([z.number(), z.number(), z.number(), z.number()]),
          metallicFactor: z.number()
        })
      }),
      materialReport = z.object({materials: z.array(alphaMaterial)}),
      measuredPart = z.object({
        id: z.string(),
        landmarks,
        worldBounds: z.tuple([coordinates, coordinates])
      }),
      report = z.object({rows: z.array(measuredPart)})
    return {materialReport, report}
  })(),
  views: z.tuple([z.literal('front'), z.literal('left')]).parse(['front', 'left'])
}

/**
 * @param {Readonly<{bytes: Uint8Array}>} input - Local synthetic GLB bytes.
 * @returns {Part} Validated source-bound geometry and material.
 */
const inspectPart = ({bytes}) => {
  const inspected = {
    material: testState.schemas.materialReport.parse(chunks(bytes).json).materials[0],
    part: testState.schemas.report
      .parse(inspectGLB(bytes, {id: testState.partId, vertices: necklaceLandmarkIndices}))
      .rows.find(row => row.id === testState.partId)
  }
  assert.ok(inspected.material && inspected.part)
  return {
    bounds: inspected.part.worldBounds,
    color: inspected.material.pbrMetallicRoughness.baseColorFactor,
    landmarks: inspected.part.landmarks
  }
}

/** @param {number} actualMetres - Measured coordinate or dimension. @param {number} targetMetres - Reference value in metres. @returns {boolean} True within the one millimetre fixture tolerance. */
const withinTolerance = (actualMetres, targetMetres) =>
  Math.abs(actualMetres - targetMetres) <= testState.expectedGeometry.toleranceMetres

/** @param {Part} part - Validated source primitive. @returns {boolean} Whether its dimensions and tab match the independent synthetic reference. */
const matchesDimensions = part => {
  const measurements = {
    anchorLeft: part.landmarks[testState.landmarkSlots.anchorLeft],
    anchorRight: part.landmarks[testState.landmarkSlots.anchorRight],
    maxYMetres: part.bounds[1][testState.axes.y],
    maxZMetres: part.bounds[1][testState.axes.z],
    minYMetres: part.bounds[0][testState.axes.y],
    minZMetres: part.bounds[0][testState.axes.z],
    tabBottom: part.landmarks[testState.landmarkSlots.tabBottom],
    tabTop: part.landmarks[testState.landmarkSlots.tabTop],
    tipFront: part.landmarks[testState.landmarkSlots.tipFront]
  }
  assert.ok(
    measurements.anchorLeft &&
      measurements.anchorRight &&
      measurements.tabBottom &&
      measurements.tabTop &&
      measurements.tipFront
  )
  const checks = [
    withinTolerance(measurements.maxYMetres, testState.expectedGeometry.anchorYMetres),
    withinTolerance(measurements.minYMetres, testState.expectedGeometry.tipYMetres),
    withinTolerance(
      (measurements.tabTop[testState.axes.x] + measurements.tabBottom[testState.axes.x]) * testState.half,
      testState.expectedGeometry.tabXMetres
    ),
    withinTolerance(
      (measurements.tabTop[testState.axes.y] + measurements.tabBottom[testState.axes.y]) * testState.half,
      testState.expectedGeometry.tabYMetres
    ),
    withinTolerance(
      measurements.maxZMetres - measurements.minZMetres,
      testState.expectedGeometry.depthMetres
    ),
    measurements.minZMetres < testState.expectedGeometry.anchorYMetres &&
      measurements.maxZMetres > testState.expectedGeometry.anchorYMetres,
    measurements.anchorLeft[testState.axes.x] < testState.expectedGeometry.anchorYMetres &&
      measurements.anchorRight[testState.axes.x] > testState.expectedGeometry.anchorYMetres
  ]
  return checks.every(Boolean)
}

/** @param {Part} part - Validated source primitive. @returns {boolean} Whether its material channels match the synthetic reference. */
const matchesMaterial = part => {
  const color = {
    alpha: part.color[3],
    blue: part.color[2],
    green: part.color[1],
    red: part.color[0]
  }
  return (
    withinTolerance(color.red, testState.expectedColor.red) &&
    withinTolerance(color.green, testState.expectedColor.green) &&
    withinTolerance(color.blue, testState.expectedColor.blue) &&
    withinTolerance(color.alpha, testState.expectedColor.alpha)
  )
}

/** @param {Part} part - Validated source primitive. @returns {boolean} Whether geometry and material match the synthetic reference. */
const matchesReference = part => matchesDimensions(part) && matchesMaterial(part)

/**
 * @param {Readonly<{currentBytes: Uint8Array, proposeLocal: LocalProposal, replacePart: ReplacePart}>} input - Isolated component and local proposal/application seams.
 * @returns {boolean} Whether a validated proposal was applied.
 */
const repairPart = ({currentBytes, proposeLocal, replacePart}) => {
  if (matchesReference(inspectPart({bytes: currentBytes}))) {
    return false
  }
  const candidateBytes = proposeLocal({partId: testState.partId, views: testState.views})
  if (!matchesReference(inspectPart({bytes: candidateBytes}))) {
    return false
  }
  replacePart(candidateBytes)
  return true
}

/**
 * @param {Readonly<{bounds: Part['bounds'], view: 'front' | 'left' | 'threeQuarter'}>} input - Source world corners and fixed camera orientation.
 * @returns {Box3} Projected bounds of all eight corners in normalized device coordinates.
 */
const projectBounds = ({bounds, view}) => {
  const projection = {
    camera: new OrthographicCamera(
      -testState.camera.halfWidthMetres,
      testState.camera.halfWidthMetres,
      testState.camera.halfWidthMetres,
      -testState.camera.halfWidthMetres,
      testState.camera.nearMetres,
      testState.camera.farMetres
    ),
    corners: [
      new Vector3(bounds[0][0], bounds[0][1], bounds[0][2]),
      new Vector3(bounds[0][0], bounds[0][1], bounds[1][2]),
      new Vector3(bounds[0][0], bounds[1][1], bounds[0][2]),
      new Vector3(bounds[0][0], bounds[1][1], bounds[1][2]),
      new Vector3(bounds[1][0], bounds[0][1], bounds[0][2]),
      new Vector3(bounds[1][0], bounds[0][1], bounds[1][2]),
      new Vector3(bounds[1][0], bounds[1][1], bounds[0][2]),
      new Vector3(bounds[1][0], bounds[1][1], bounds[1][2])
    ],
    yawRadians: (testState.cameraYawDegrees[view] * Math.PI) / 180
  }
  projection.camera.position.set(
    testState.camera.orbitMetres * Math.sin(projection.yawRadians),
    testState.camera.centerYMetres,
    testState.camera.orbitMetres * Math.cos(projection.yawRadians)
  )
  projection.camera.lookAt(0, testState.camera.centerYMetres, 0)
  projection.camera.updateMatrixWorld()
  return new Box3().setFromPoints(projection.corners.map(point => point.project(projection.camera)))
}

/** Run Node's registered subtests and preserve any failure through the process exit code. @returns {Promise<void>} Settles after all synthetic checks finish. */
const runTests = async () => {
  await test('synthetic dimensions and material distinguish the accepted part and held-out 50 mm defect', () => {
    assert.equal(matchesReference(inspectPart({bytes: testState.fixtures.correct})), true)
    assert.equal(matchesReference(inspectPart({bytes: testState.fixtures.missingTab})), false)
    assert.equal(matchesReference(inspectPart({bytes: testState.fixtures.oversized50Mm})), false)
    assert.equal(matchesReference(inspectPart({bytes: testState.fixtures.wrongDye})), false)
  })
  await test('front and left are in-frame; a held-out three-quarter view stays outside the request', () => {
    /** @type {ViewBounds} */
    const views = {
      bounds: inspectPart({bytes: testState.fixtures.correct}).bounds,
      front: new Box3(),
      left: new Box3(),
      threeQuarter: new Box3()
    }
    views.front = projectBounds({bounds: views.bounds, view: 'front'})
    views.left = projectBounds({bounds: views.bounds, view: 'left'})
    views.threeQuarter = projectBounds({bounds: views.bounds, view: 'threeQuarter'})
    assert.ok(views.front.min.y > testState.ndc.minimum && views.front.max.y < testState.ndc.maximum)
    assert.ok(views.left.min.x > testState.ndc.minimum && views.left.max.x < testState.ndc.maximum)
    assert.ok(
      views.threeQuarter.min.x > testState.ndc.minimum && views.threeQuarter.max.x < testState.ndc.maximum
    )
    assert.notDeepEqual(views.threeQuarter.min.toArray(), views.front.min.toArray())
    assert.deepEqual(testState.views, ['front', 'left'])
  })
  await test('no-op makes zero local proposals; one local response replaces and reads back the repaired part', () => {
    /** @type {RepairHarness} */
    const harness = {
      currentBytes: testState.fixtures.correct,
      proposalCount: 0,
      proposeLocal: request => {
        harness.proposalCount += 1
        assert.deepEqual(request, {partId: testState.partId, views: ['front', 'left']})
        return testState.fixtures.correct
      },
      replacePart: candidate => {
        harness.currentBytes = candidate
        harness.replacedBytes = candidate
      },
      replacedBytes: testState.fixtures.missingTab
    }
    assert.equal(repairPart(harness), false)
    assert.equal(harness.proposalCount, 0)
    harness.currentBytes = testState.fixtures.missingTab
    assert.equal(repairPart(harness), true)
    assert.equal(harness.proposalCount, 1)
    assert.equal(matchesReference(inspectPart({bytes: harness.replacedBytes})), true)
  })
  await test('rejected held-out 50 mm output and failed local proposal are not retried or applied', () => {
    /** @type {RepairHarness} */
    const harness = {
      currentBytes: testState.fixtures.missingTab,
      proposalCount: 0,
      proposeLocal: () => {
        harness.proposalCount += 1
        return testState.fixtures.oversized50Mm
      },
      replacePart: () => {
        assert.fail('rejected geometry must not be applied')
      },
      replacedBytes: testState.fixtures.missingTab
    }
    assert.equal(repairPart(harness), false)
    assert.equal(harness.proposalCount, 1)
    harness.proposeLocal = () => {
      harness.proposalCount += 1
      throw new Error('local fixture provider failed')
    }
    assert.throws(() => repairPart(harness), /local fixture provider failed/u)
    assert.equal(harness.proposalCount, 2)
  })
}

runTests().catch(() => {
  process.exitCode = 1
})
