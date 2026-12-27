import {Box3, ExtrudeGeometry, Shape} from 'three'
import assert from 'node:assert/strict'
import {writeGlb} from '../../src/rig/sparse.js'

/** @typedef {Readonly<{missingTab?: boolean, scale?: number, wrongDye?: boolean}>} NecklaceOptions */
/** @typedef {Readonly<{alpha: number, blue: number, green: number, red: number}>} ColorChannels */
/** @typedef {Readonly<{bounds: Box3, geometry: Readonly<ExtrudeGeometry>}>} GeometryResult */

const fixture = Object.freeze({
  alpha: 1,
  half: 0.5,
  gltfFloat: 5126,
  gltfTriangles: 4,
  gltfVertexTarget: 3498,
  landmarkSlots: Object.freeze({
    anchorLeft: 0,
    anchorRight: 10,
    spareA: 35,
    spareB: 38,
    spareC: 43,
    tabBottom: 7,
    tabTop: 6,
    tipFront: 3
  }),
  millimetresPerMetre: 1000,
  origin: 0,
  outlineMm: Object.freeze({
    armX: 15,
    depth: 4,
    innerX: 3,
    joinY: -21,
    lowerY: -40,
    outerX: 18,
    shoulderX: 8,
    tabBottomY: -32,
    tabTopY: -26,
    tabX: 14,
    upperY: -19
  }),
  palette: Object.freeze({
    cobalt: Object.freeze({alpha: 1, blue: 0.8, green: 0.1, red: 0.05}),
    gold: Object.freeze({alpha: 1, blue: 0.08, green: 0.45, red: 0.8})
  }),
  scale: 1,
  tabPointsMm: Object.freeze([
    Object.freeze({xMm: 8, yMm: -26}),
    Object.freeze({xMm: 14, yMm: -26}),
    Object.freeze({xMm: 14, yMm: -32}),
    Object.freeze({xMm: 8, yMm: -32})
  ])
})

/**
 * @param {Readonly<{outline: Readonly<Shape>, pointsMm: readonly Readonly<{xMm: number, yMm: number}>[]}>} input - Builder-owned outline and ordered XY points in millimetres.
 * @returns {void} Appends the points to the supplied shape.
 */
const appendOutlinePoints = ({outline, pointsMm}) => {
  for (const {xMm, yMm} of pointsMm) {
    outline.lineTo(xMm, yMm)
  }
}

/**
 * @param {Readonly<{missingTab: boolean}>} options - Whether to omit the source tab.
 * @returns {Shape} Closed pendant outline in the XY plane.
 */
const createPendantOutline = ({missingTab}) => {
  const outline = new Shape()
  const {armX, innerX, joinY, lowerY, outerX, shoulderX, tabTopY, upperY} = fixture.outlineMm
  outline.moveTo(-outerX, fixture.origin)
  appendOutlinePoints({
    outline,
    pointsMm: [
      {xMm: -armX, yMm: fixture.origin},
      {xMm: fixture.origin, yMm: upperY},
      {xMm: armX, yMm: fixture.origin},
      {xMm: outerX, yMm: fixture.origin},
      {xMm: innerX, yMm: joinY},
      {xMm: shoulderX, yMm: tabTopY}
    ]
  })
  if (!missingTab) {
    appendOutlinePoints({outline, pointsMm: fixture.tabPointsMm})
  }
  appendOutlinePoints({
    outline,
    pointsMm: [
      {xMm: fixture.origin, yMm: lowerY},
      {xMm: -shoulderX, yMm: tabTopY},
      {xMm: -innerX, yMm: joinY}
    ]
  })
  outline.closePath()
  return outline
}

/**
 * @param {Readonly<{outline: Readonly<Shape>, scale: number}>} input - Closed outline and positive source scale.
 * @returns {GeometryResult} Geometry in metres and its checked world bounds.
 */
const createPendantGeometry = ({outline, scale}) => {
  const result = {
    bounds: new Box3(),
    geometry: new ExtrudeGeometry(outline, {bevelEnabled: false, depth: fixture.outlineMm.depth})
  }
  const metresPerMillimetre = fixture.origin + fixture.scale / fixture.millimetresPerMetre
  const halfDepthMm = fixture.outlineMm.depth * fixture.half
  result.geometry.translate(fixture.origin, fixture.origin, -halfDepthMm)
  result.geometry.scale(scale * metresPerMillimetre, scale * metresPerMillimetre, scale * metresPerMillimetre)
  result.geometry.computeBoundingBox()
  assert.ok(result.geometry.boundingBox)
  result.bounds.copy(result.geometry.boundingBox)
  return Object.freeze(result)
}

/**
 * @param {Readonly<{wrongDye: boolean}>} options - Selects intended gold or deliberately incorrect cobalt.
 * @returns {ColorChannels} Material channels for the synthetic GLB.
 */
const selectColor = ({wrongDye}) => {
  if (wrongDye) {
    return fixture.palette.cobalt
  }
  return fixture.palette.gold
}

/**
 * @param {GeometryResult & Readonly<{wrongDye: boolean}>} input - Finished geometry, checked bounds and material choice.
 * @returns {Uint8Array} Self-contained local GLB bytes.
 */
const encodePendant = ({bounds, geometry, wrongDye}) => {
  const gltf = {
    accessors: [
      {
        bufferView: fixture.origin,
        componentType: fixture.gltfFloat,
        count: geometry.getAttribute('position').count,
        max: bounds.max.toArray(),
        min: bounds.min.toArray(),
        type: 'VEC3'
      }
    ],
    asset: {version: '2.0'},
    bufferViews: [
      {
        buffer: fixture.origin,
        byteLength: geometry.getAttribute('position').array.byteLength,
        target: fixture.gltfVertexTarget
      }
    ],
    buffers: [{byteLength: geometry.getAttribute('position').array.byteLength}],
    materials: [
      {
        pbrMetallicRoughness: {
          baseColorFactor: [
            selectColor({wrongDye}).red,
            selectColor({wrongDye}).green,
            selectColor({wrongDye}).blue,
            selectColor({wrongDye}).alpha
          ],
          metallicFactor: fixture.origin
        }
      }
    ],
    meshes: [
      {
        primitives: [
          {attributes: {POSITION: fixture.origin}, material: fixture.origin, mode: fixture.gltfTriangles}
        ]
      }
    ],
    nodes: [{mesh: fixture.origin, name: 'Necklace'}],
    scene: fixture.origin,
    scenes: [{nodes: [fixture.origin]}]
  }
  return writeGlb(gltf, new Uint8Array(geometry.getAttribute('position').array.buffer))
}

/**
 * Build a deterministic local GLB; dimensions are 40 x 36 x 4 mm at scale 1.
 * @param {NecklaceOptions} options - Synthetic defect controls; no file or network access occurs.
 * @returns {Uint8Array} Local GLB bytes for geometry and material inspection.
 */
const necklaceGlb = ({missingTab = false, scale = fixture.scale, wrongDye = false} = {}) => {
  assert.ok(Number.isFinite(scale) && scale > fixture.origin, 'scale must be positive')
  const result = createPendantGeometry({outline: createPendantOutline({missingTab}), scale})
  return encodePendant({bounds: result.bounds, geometry: result.geometry, wrongDye})
}

const necklaceLandmarkIndices = [
  fixture.landmarkSlots.anchorLeft,
  fixture.landmarkSlots.tipFront,
  fixture.landmarkSlots.tabTop,
  fixture.landmarkSlots.tabBottom,
  fixture.landmarkSlots.anchorRight,
  fixture.landmarkSlots.spareA,
  fixture.landmarkSlots.spareB,
  fixture.landmarkSlots.spareC
]

export {necklaceGlb, necklaceLandmarkIndices}
