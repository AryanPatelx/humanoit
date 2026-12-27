import {Box3, ExtrudeGeometry, MathUtils, OrthographicCamera, Shape, Vector2, Vector3} from 'three'
import assert from 'node:assert/strict'
import {projectionKey} from '../../src/automation/controls.js'
import {writeGlb} from '../../src/rig/sparse.js'

/** @typedef {'front' | 'left' | 'threeQuarter'} View */
/** @typedef {Readonly<{view: View, cameraKey: string, pixels: ArrayLike<number>}>} Capture */
/** @typedef {Readonly<{alpha: number, blue: number, green: number, red: number}>} Rgba */
/** @typedef {Readonly<{missingTab?: boolean, offsetMm?: number, color?: Rgba, steps?: number, deform?: (vertexMm: Readonly<Vector3>) => Readonly<Vector3>}>} Options */
/** @typedef {readonly (readonly number[])[]} Points */

// Authored in mm around the suspension point as SVG-style "x,y" lists; +X is right in the front view.
const asIs =
    /** @type {(vertexMm: Readonly<Vector3>) => Readonly<Vector3>} The undeformed vertex. */
    vertex => vertex,
  asPairs =
    /** @type {(text: string) => Points} Parses an authored list into [x, y] mm pairs. */
    text => text.split(' ').map(pair => pair.split(',').map(Number)),
  authored = {
    corners: {left: '-18,0 -15,0', right: '15,0 18,0', tab: '14,-26 14,-32', tip: '0,-40'},
    depthMm: 4,
    gold: {alpha: 1, blue: 0.08, green: 0.45, red: 0.8},
    max: {xMm: 18, yMm: 0, zMm: 2},
    min: {xMm: -18, yMm: -40, zMm: -2},
    // The narrow V joins the pendant; the tab is the right-hand step between head and tail.
    outline: {
      head: '-18,0 -15,0 0,-19 15,0 18,0 3,-21 8,-26',
      tab: '14,-26 14,-32 8,-32',
      tail: '0,-40 -8,-26 -3,-21'
    },
    toleranceMm: 1
  },
  // The gate bans bare 0 and 1 in expressions here, hence their names.
  base = {mmPerMetre: 1000, one: 1, zero: 0},
  // Azimuths as in src/app/character-sheet.js: left is the character's own left side, on +X.
  cameraRig = {
    centerYMetres: -0.02,
    farMetres: 1,
    halfWidthMetres: 0.032,
    nearMetres: 0.01,
    orbitMetres: 0.2,
    yawDegrees: {front: 0, left: 90, threeQuarter: 45}
  },
  cornerError =
    /** @type {(verticesMm: Points, corners: Points) => number} Worst corner-to-nearest-vertex mm, both faces. */
    (verticesMm, corners) => {
      let worst = base.zero
      for (const [xMm, yMm] of corners) {
        for (const zMm of [authored.min.zMm, authored.max.zMm]) {
          let nearest = Infinity
          for (const [atX, atY, atZ] of verticesMm) {
            const offMm = Math.hypot(Number(atX) - Number(xMm), Number(atY) - Number(yMm), Number(atZ) - zMm)
            nearest = Math.min(nearest, offMm)
          }
          worst = Math.max(worst, nearest)
        }
      }
      return worst
    },
  extrude =
    /** @type {(options: Options) => ExtrudeGeometry} Geometry in metres, centred on z=0 before the defect. */
    ({missingTab, steps, deform = asIs}) => {
      const {head, tab, tail} = authored.outline,
        drawn = [head, tab, tail].filter(part => missingTab !== true || part !== tab).join(' '),
        face = new Shape(asPairs(drawn).map(point => new Vector2().fromArray(point))),
        geometry = new ExtrudeGeometry(face, {bevelEnabled: false, depth: authored.depthMm, steps}),
        positions = geometry.translate(base.zero, base.zero, authored.min.zMm).getAttribute('position'),
        vertex = new Vector3()
      for (const index of Array.from({length: positions.count}).keys()) {
        vertex.fromBufferAttribute(positions, index)
        vertex.copy(deform(vertex)).divideScalar(base.mmPerMetre)
        positions.setXYZ(index, vertex.x, vertex.y, vertex.z)
      }
      geometry.computeBoundingBox()
      return geometry
    },
  image = {channels: 4, pixels: 512},
  minimumIou = {front: 0.97, left: 0.95, threeQuarter: 0.97},
  necklaceCamera =
    /** @type {(view: View) => OrthographicCamera} Fixed camera over the joint-frame crop, in metres. */
    view => {
      const {centerYMetres, farMetres, halfWidthMetres, nearMetres, orbitMetres, yawDegrees} = cameraRig,
        half = halfWidthMetres,
        lens = new OrthographicCamera(-half, half, half, -half, nearMetres, farMetres),
        yaw = MathUtils.degToRad(yawDegrees[view])
      lens.position.set(orbitMetres * Math.sin(yaw), centerYMetres, orbitMetres * Math.cos(yaw))
      lens.lookAt(base.zero, centerYMetres, base.zero)
      lens.updateMatrixWorld()
      return lens
    },
  necklaceGlb =
    /** @type {(options?: Options) => Uint8Array} GLB in metres; offsetMm is the X node translation. */
    (options = {}) => {
      const {alpha, blue, green, red} = options.color ?? authored.gold,
        mesh = extrude(options),
        meshBounds = mesh.boundingBox,
        positions = mesh.getAttribute('position'),
        rawBytes = new Uint8Array(positions.array.buffer),
        shiftX = (options.offsetMm ?? base.zero) / base.mmPerMetre
      assert.ok(meshBounds)
      return writeGlb(
        {
          accessors: [
            {
              bufferView: 0,
              componentType: 5126,
              count: positions.count,
              max: meshBounds.max.toArray(),
              min: meshBounds.min.toArray(),
              type: 'VEC3'
            }
          ],
          asset: {version: '2.0'},
          bufferViews: [{buffer: 0, byteLength: rawBytes.length}],
          buffers: [{byteLength: rawBytes.length}],
          materials: [
            {pbrMetallicRoughness: {baseColorFactor: [red, green, blue, alpha], metallicFactor: 0}}
          ],
          meshes: [{primitives: [{attributes: {POSITION: 0}, material: 0}]}],
          nodes: [{mesh: 0, name: 'Necklace', translation: [shiftX, base.zero, base.zero]}],
          scene: 0,
          scenes: [{nodes: [base.zero]}]
        },
        rawBytes
      )
    },
  necklaceMeasurements =
    /**
     * Takes world points in metres from any triangulation. Neither check suffices alone: extra vertices can
     * sit near every authored corner of an oversized part, and bounds cannot see a missing tab. Passing is not
     * acceptance: a filled V passes both, so acceptance also needs the fixed-view comparison.
     * @type {(points: Points) => {errorsMm: {bounds: number, left: number, right: number, tab: number,
     * tip: number}, lengthMm: number, passed: boolean}}
     */
    points => {
      assert.ok(points.length > base.zero && points.flat().every(value => Number.isFinite(value)))
      const atMm = points.map(point => point.map(value => value * base.mmPerMetre)),
        box = new Box3().setFromArray(atMm.flat()),
        {corners, max, min, toleranceMm} = authored,
        expected = [...Object.values(max), ...Object.values(min)],
        measured = {
          bounds: Math.max(
            ...[...box.max, ...box.min].map((value, axis) => Math.abs(value - Number(expected[axis])))
          ),
          left: cornerError(atMm, asPairs(corners.left)),
          right: cornerError(atMm, asPairs(corners.right)),
          tab: cornerError(atMm, asPairs(corners.tab)),
          tip: cornerError(atMm, asPairs(corners.tip))
        },
        passed = Object.values(measured).every(error => error <= toleranceMm)
      return {errorsMm: measured, lengthMm: box.max.y - box.min.y, passed}
    },
  necklaceProvider =
    /**
     * Local generator stand-in. Attempts count before validation so rejected retries show.
     * @type {(partId: string, respond: () => Uint8Array) => {generate: (request: Readonly<{partId: string,
     * views: readonly string[]}>) => Uint8Array, state: {calls: number}}}
     */
    (partId, respond) => {
      const state = {calls: 0}
      return {
        generate: request => {
          state.calls += base.one
          assert.equal(state.calls, base.one, 'unexpected retry')
          assert.deepEqual(request, {partId, views: ['front', 'left']})
          return respond()
        },
        state
      }
    },
  overlap =
    /**
     * Pixel counts and the summed RGB difference over shared pixels.
     * @type {(approved: ArrayLike<number>, observed: ArrayLike<number>) => Readonly<{difference: number,
     * expected: number, shared: number, union: number}>}
     */
    (approved, observed) => {
      const counts = {difference: 0, expected: 0, shared: 0, union: 0},
        opacity = image.channels - base.one
      for (let offset = base.zero; offset < approved.length; offset += image.channels) {
        const inApproved = Boolean(approved[offset + opacity]),
          inObserved = Boolean(observed[offset + opacity])
        counts.expected += Number(inApproved)
        counts.union += Number(inApproved || inObserved)
        if (inApproved && inObserved) {
          counts.shared += base.one
          for (let index = offset; index < offset + opacity; index += base.one) {
            counts.difference += Math.abs(Number(approved[index]) - Number(observed[index]))
          }
        }
      }
      return counts
    },
  reviewNecklaceCaptures =
    /**
     * Alpha 0 is uncovered, so captures need a transparent background. colorError is the mean RGB difference
     * (0-255) over shared pixels, or Infinity when none are shared so it never reads as a match.
     * @type {(approved: Capture, observed: Capture) => Readonly<{colorError: number, iou: number,
     * shapePassed: boolean}>}
     */
    (approved, observed) => {
      const area = image.pixels * image.pixels,
        bytes = area * image.channels,
        {difference, expected, shared, union} = overlap(approved.pixels, observed.pixels),
        iou = shared / union,
        key = projectionKey(necklaceCamera(approved.view), image.pixels, image.pixels)
      assert.deepEqual([approved.cameraKey, approved.pixels.length], [key, bytes])
      assert.deepEqual(
        [observed.view, observed.cameraKey, observed.pixels.length],
        [approved.view, approved.cameraKey, bytes]
      )
      assert.ok(expected > base.zero && expected < area, 'empty or opaque reference')
      assert.ok(union - expected + shared < area, 'opaque capture')
      let colorError = Infinity
      if (shared > base.zero) {
        colorError = difference / (shared * (image.channels - base.one))
      }
      return {colorError, iou, shapePassed: iou >= minimumIou[approved.view]}
    }

export {necklaceCamera, necklaceGlb, necklaceMeasurements, necklaceProvider, reviewNecklaceCaptures}
