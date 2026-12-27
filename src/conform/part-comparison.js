import {Matrix4, Vector3} from 'three'
import {z} from 'zod'
import {glbScene} from './geometry.js'

const positionComponents = 3
const matrixEntries = 16
const materialChannels = [
  'baseColorTexture',
  'metallicRoughnessTexture',
  'normalTexture',
  'occlusionTexture',
  'emissiveTexture'
]
const finiteNumber = z.number().finite()
const textureInfoSchema = z
  .object({
    index: z.number().int().nonnegative(),
    texCoord: z.number().int().nonnegative().optional(),
    extensions: z
      .object({
        KHR_texture_transform: z
          .object({
            texCoord: z.number().int().nonnegative().optional(),
            offset: z.tuple([finiteNumber, finiteNumber]).optional(),
            scale: z.tuple([finiteNumber, finiteNumber]).optional(),
            rotation: finiteNumber.optional()
          })
          .passthrough()
          .optional()
      })
      .passthrough()
      .optional()
  })
  .passthrough()
const materialSchema = z
  .object({
    pbrMetallicRoughness: z
      .object({
        baseColorFactor: z.tuple([finiteNumber, finiteNumber, finiteNumber, finiteNumber]).optional(),
        metallicFactor: finiteNumber.optional(),
        roughnessFactor: finiteNumber.optional(),
        baseColorTexture: textureInfoSchema.optional(),
        metallicRoughnessTexture: textureInfoSchema.optional()
      })
      .passthrough()
      .optional(),
    normalTexture: textureInfoSchema.optional(),
    occlusionTexture: textureInfoSchema.optional(),
    emissiveTexture: textureInfoSchema.optional(),
    emissiveFactor: z.tuple([finiteNumber, finiteNumber, finiteNumber]).optional(),
    alphaMode: z.enum(['OPAQUE', 'MASK', 'BLEND']).optional(),
    alphaCutoff: finiteNumber.optional(),
    doubleSided: z.boolean().optional()
  })
  .passthrough()
const primitiveSchema = z
  .object({
    attributes: z.record(z.string(), z.number().int().nonnegative()),
    indices: z.number().int().nonnegative().optional(),
    material: z.number().int().nonnegative().optional(),
    targets: z.array(z.unknown()).optional()
  })
  .passthrough()
const documentSchema = z
  .object({
    nodes: z.array(
      z
        .object({
          mesh: z.number().int().nonnegative().optional(),
          skin: z.number().int().nonnegative().optional()
        })
        .passthrough()
    ),
    meshes: z.array(z.object({primitives: z.array(primitiveSchema)}).passthrough()),
    materials: z.array(materialSchema).optional(),
    textures: z.array(z.unknown()).optional(),
    accessors: z.array(z.object({count: z.number().int().positive()}).passthrough()).optional()
  })
  .passthrough()
const inspectionRowSchema = z
  .object({
    id: z.string(),
    worldBounds: z
      .array(z.tuple([finiteNumber, finiteNumber, finiteNumber]))
      .length(2)
      .optional(),
    unavailable: z.string().optional()
  })
  .passthrough()
const comparisonInputSchema = z
  .object({referenceId: z.string().min(1).max(96), candidateId: z.string().min(1).max(96)})
  .strict()
const positionValuesSchema = z.instanceof(Float32Array)
const indexValuesSchema = z.instanceof(Uint32Array)
const matrixValuesSchema = z.array(finiteNumber).length(matrixEntries)

/** @typedef {{raw:unknown,values:(index:number,components:number,kind?:'index')=>Float32Array|Uint32Array,matrix:(nodeIndex:number)=>Matrix4}} GlbScene */
/** @typedef {z.infer<typeof documentSchema>} GlbDocument */
/** @typedef {GlbDocument['nodes'][number]} GlbNode */
/** @typedef {GlbDocument['meshes'][number]['primitives'][number]} GlbPrimitive */
/** @typedef {NonNullable<GlbDocument['materials']>[number]} GlbMaterial */
/** @typedef {{node:GlbNode,nodeIndex:number,primitive:GlbPrimitive,material:GlbMaterial|undefined}} GlbPart */
/** @typedef {z.infer<typeof inspectionRowSchema>} InspectionRow */
/** @typedef {z.infer<typeof comparisonInputSchema>} ComparisonInput */
/** @typedef {[number,number,number]} Point3 */
/** @typedef {{boundsDelta:[Point3,Point3],scaleRatio:Array<number|'unknown'>,boundsChanged:boolean,vertexCount?:number,maximumDisplacement?:number,rmsDisplacement?:number,unavailable?:string}} GeometryEvidence */
/** @typedef {{vertexCount:number,maximumDisplacement:number,rmsDisplacement:number}|{unavailable:string}} DisplacementEvidence */
/** @typedef {{status:'compared'|'unknown',factorsChanged:boolean|undefined,bindingsChanged:boolean|undefined,reason?:string}} MaterialEvidence */
/** @typedef {{version:1,status:'compared'|'unknown',referenceId:string,candidateId:string,reason?:string,geometry?:GeometryEvidence,material?:MaterialEvidence}} PartComparison */
/** @typedef {{offset:[number,number],scale:[number,number],rotation:number,texCoord:number}} TextureBinding */
/** @typedef {{readonly referenceBytes:Uint8Array,readonly candidateBytes:Uint8Array,readonly referenceRow:unknown,readonly candidateRow:unknown,readonly input:ComparisonInput}} ComparisonPair */

/** Keep supported fields typed while retaining future GLB fields.
 * @param {GlbScene} scene - Native parsed scene. @returns {GlbDocument} - Validated document.
 */
function readDocument(scene) {
  return documentSchema.parse(scene.raw)
}

/** Resolve stable node/primitive IDs emitted by inspection.
 * @param {GlbDocument} document - Parsed GLB. @param {string} id - Stable component ID.
 * @returns {GlbPart|undefined} - Matching primitive, if it still exists.
 */
function findPart(document, id) {
  const match = /^node:(\d+)\/primitive:(\d+)$/.exec(id)
  if (!match) return undefined
  const nodeIndex = Number(match[1])
  const primitiveIndex = Number(match[2])
  const node = document.nodes[nodeIndex]
  const mesh = node && typeof node.mesh === 'number' ? document.meshes[node.mesh] : undefined
  const primitive = mesh?.primitives[primitiveIndex]
  if (!node || !primitive || typeof primitive.attributes.POSITION !== 'number') return undefined
  return {node, nodeIndex, primitive, material: document.materials?.[primitive.material]}
}

/** Compare scalar PBR settings and leave shader extensions untouched.
 * @param {GlbMaterial|undefined} material - Selected primitive's material.
 * @returns {Record<string,unknown>} - Normalized scalar PBR settings.
 */
function materialFactors(material) {
  const pbr = material?.pbrMetallicRoughness
  return {
    alphaCutoff: material?.alphaCutoff ?? 0.5,
    alphaMode: material?.alphaMode ?? 'OPAQUE',
    baseColor: pbr?.baseColorFactor ?? [1, 1, 1, 1],
    doubleSided: material?.doubleSided ?? false,
    emissive: material?.emissiveFactor ?? [0, 0, 0],
    metallic: pbr?.metallicFactor ?? 1,
    roughness: pbr?.roughnessFactor ?? 1
  }
}

/** Resolve UV bindings or explain missing evidence.
 * @param {GlbDocument} document - GLB texture/accessor records. @param {GlbPart} part - Selected primitive.
 * @returns {Record<string,TextureBinding>|string} - Bindings or evidence gap.
 */
function textureBindings(document, part) {
  const {material, primitive} = part
  if (typeof primitive.material === 'number' && !material) return 'Material index is missing.'
  const bindings = {}
  for (const channel of materialChannels) {
    const binding = textureBinding(document, part, channel)
    if (typeof binding === 'string') return binding
    if (binding) bindings[channel] = binding
  }
  return bindings
}

/** Resolve one glTF texture slot against its accessor and transform.
 * @param {GlbDocument} document - Texture/accessor records. @param {GlbPart} part - Selected primitive.
 * @param {typeof materialChannels[number]} channel - Slot name.
 * @returns {TextureBinding|string|undefined} - Binding, evidence gap, or no slot.
 */
function textureBinding(document, part, channel) {
  const {material, primitive} = part
  const pbr = material?.pbrMetallicRoughness
  const slot = pbr?.[channel] ?? material?.[channel]
  if (!slot) return undefined
  const transform = slot.extensions?.KHR_texture_transform
  const texCoord = transform?.texCoord ?? slot.texCoord ?? 0
  const position = document.accessors?.[primitive.attributes.POSITION]
  const uvIndex = primitive.attributes[`TEXCOORD_${texCoord}`]
  const uv = typeof uvIndex === 'number' ? document.accessors?.[uvIndex] : undefined
  if (!document.textures?.[slot.index]) return `${channel} texture evidence is missing.`
  if (!uv || uv.count !== position?.count) return `${channel} requires missing or mismatched UV set ${texCoord}.`
  return {
    offset: transform?.offset ?? [0, 0],
    rotation: transform?.rotation ?? 0,
    scale: transform?.scale ?? [1, 1],
    texCoord
  }
}

/** Inspection bounds and node matrices use world-space GLB units.
 * @param {InspectionRow} reference - Approved row. @param {InspectionRow} candidate - Candidate row.
 * @returns {GeometryEvidence|undefined} - Bounds delta and scale when available.
 */
function boundsEvidence(reference, candidate) {
  if (!reference.worldBounds || !candidate.worldBounds) return undefined
  const boundsDelta = reference.worldBounds.map((point, side) =>
    point.map((value, axis) => candidate.worldBounds[side][axis] - value)
  )
  const referenceSize = reference.worldBounds[1].map((value, axis) => value - reference.worldBounds[0][axis])
  const candidateSize = candidate.worldBounds[1].map((value, axis) => value - candidate.worldBounds[0][axis])
  const scaleRatio = referenceSize.map((size, axis) => {
    if (size !== 0) return candidateSize[axis] / size
    return candidateSize[axis] === 0 ? 1 : 'unknown'
  })
  return {boundsDelta, scaleRatio, boundsChanged: boundsDelta.some(point => point.some(value => value !== 0))}
}

/** Compare vertices only when source order and face indexing still correspond.
 * @param {GlbScene} referenceScene - Reference. @param {GlbScene} candidateScene - Candidate.
 * @param {GlbPart} reference - Reference primitive. @param {GlbPart} candidate - Candidate primitive.
 * @returns {DisplacementEvidence} - Measured displacement or explicit uncertainty.
 */
function displacementEvidence(referenceScene, candidateScene, reference, candidate) {
  const unsupported = unsupportedDisplacement(reference, candidate)
  if (unsupported) return {unavailable: unsupported}
  const referencePositions = positionValuesSchema.parse(
    referenceScene.values(reference.primitive.attributes.POSITION, positionComponents)
  )
  const candidatePositions = positionValuesSchema.parse(
    candidateScene.values(candidate.primitive.attributes.POSITION, positionComponents)
  )
  if (referencePositions.length !== candidatePositions.length) return {unavailable: 'Vertex correspondence changed.'}
  const faceReason = faceCorrespondenceReason(referenceScene, candidateScene, reference, candidate)
  if (faceReason) return {unavailable: faceReason}
  return measureDisplacement(referenceScene, candidateScene, reference, candidate, referencePositions, candidatePositions)
}

/** @param {GlbPart} reference - Reference primitive. @param {GlbPart} candidate - Candidate primitive.
 * @returns {string|undefined} - Why displacement cannot be compared.
 */
function unsupportedDisplacement(reference, candidate) {
  const hasDeformation = part => typeof part.node.skin === 'number' || Boolean(part.primitive.targets?.length)
  return hasDeformation(reference) || hasDeformation(candidate)
    ? 'A matched pose is needed for skinned or morphable parts.'
    : undefined
}

/** @param {GlbScene} referenceScene - Reference. @param {GlbScene} candidateScene - Candidate.
 * @param {GlbPart} reference - Reference primitive. @param {GlbPart} candidate - Candidate primitive.
 * @returns {string|undefined} - Why faces cannot be compared.
 */
function faceCorrespondenceReason(referenceScene, candidateScene, reference, candidate) {
  const referenceIndices = reference.primitive.indices
  const candidateIndices = candidate.primitive.indices
  if (typeof referenceIndices !== typeof candidateIndices) return 'Face correspondence changed.'
  if (typeof referenceIndices !== 'number') return undefined
  const first = indexValuesSchema.parse(referenceScene.values(referenceIndices, 1, 'index'))
  const second = indexValuesSchema.parse(candidateScene.values(candidateIndices, 1, 'index'))
  return first.length === second.length && first.every((value, index) => value === second[index])
    ? undefined
    : 'Face correspondence changed.'
}

/** Transform vertices into world space before displacement measurement.
 * @param {GlbScene} referenceScene - Reference. @param {GlbScene} candidateScene - Candidate.
 * @param {GlbPart} reference - Reference primitive. @param {GlbPart} candidate - Candidate primitive.
 * @param {Float32Array} referencePositions - Ordered reference vertices.
 * @param {Float32Array} candidatePositions - Corresponding candidate vertices.
 * @returns {DisplacementEvidence} - Maximum and RMS displacement in GLB units.
 */
function measureDisplacement(referenceScene, candidateScene, reference, candidate, referencePositions, candidatePositions) {
  const referenceTransform = matrixFor(referenceScene, reference.nodeIndex)
  const candidateTransform = matrixFor(candidateScene, candidate.nodeIndex)
  const referencePoint = new Vector3()
  const candidatePoint = new Vector3()
  let maximumDisplacement = 0
  let squaredDistanceTotal = 0
  for (let offset = 0; offset < referencePositions.length; offset += positionComponents) {
    referencePoint.fromArray(referencePositions, offset).applyMatrix4(referenceTransform)
    candidatePoint.fromArray(candidatePositions, offset).applyMatrix4(candidateTransform)
    const distance = referencePoint.distanceTo(candidatePoint)
    maximumDisplacement = Math.max(maximumDisplacement, distance)
    squaredDistanceTotal += distance * distance
  }
  const vertexCount = referencePositions.length / positionComponents
  return {vertexCount, maximumDisplacement, rmsDisplacement: Math.sqrt(squaredDistanceTotal / vertexCount)}
}

/** Validate matrix values before Three.js consumes them.
 * @param {GlbScene} scene - Native reader. @param {number} nodeIndex - Zero-based node index.
 * @returns {Matrix4} - Validated node world transform.
 */
function matrixFor(scene, nodeIndex) {
  const values = matrixValuesSchema.parse(scene.matrix(nodeIndex).elements)
  return new Matrix4().fromArray(values)
}

/** Match inspection evidence; a stale row is unknown.
 * @param {unknown} value - Untrusted inspector row. @param {string} id - Stable component ID.
 * @returns {InspectionRow|undefined} - Valid matching row.
 */
function matchingRow(value, id) {
  const parsed = inspectionRowSchema.safeParse(value)
  return parsed.success && parsed.data.id === id ? parsed.data : undefined
}

/** Build the stable unknown result for absent or stale evidence.
 * @param {string} referenceId - Requested reference ID. @param {string} candidateId - Requested candidate ID.
 * @param {string} reason - Why evidence is incomplete.
 * @returns {PartComparison} - Unknown comparison with no guessed values.
 */
function unknownComparison(referenceId, candidateId, reason) {
  return {version: 1, status: 'unknown', referenceId, candidateId, reason}
}

/** Compare selected parts using native GLB and inspector evidence.
 * @param {Readonly<ComparisonPair>} pair - Bytes, rows, and stable IDs.
 * @returns {PartComparison} - Measurements or an explicit unknown result.
 */
export function comparePartEvidence(pair) {
  const {referenceId, candidateId} = comparisonInputSchema.parse(pair.input)
  const referenceRow = matchingRow(pair.referenceRow, referenceId)
  const candidateRow = matchingRow(pair.candidateRow, candidateId)
  if (!referenceRow) return unknownComparison(referenceId, candidateId, 'Unknown reference component ID.')
  if (!candidateRow) return unknownComparison(referenceId, candidateId, 'Unknown candidate component ID.')
  if (referenceRow.unavailable || candidateRow.unavailable)
    return unknownComparison(referenceId, candidateId, 'Selected component geometry is unavailable.')
  return compareResolvedPair(pair, referenceRow, candidateRow, referenceId, candidateId)
}

/** Resolve GLB records after inspection confirms both rows.
 * @param {Readonly<ComparisonPair>} pair - Bytes and source-bound evidence.
 * @param {InspectionRow} referenceRow - Reference row. @param {InspectionRow} candidateRow - Candidate row.
 * @param {string} referenceId - Reference ID. @param {string} candidateId - Candidate ID.
 * @returns {PartComparison} - Comparison or missing-primitive result.
 */
function compareResolvedPair(pair, referenceRow, candidateRow, referenceId, candidateId) {
  const referenceScene = glbScene(pair.referenceBytes)
  const candidateScene = glbScene(pair.candidateBytes)
  const referenceDocument = readDocument(referenceScene)
  const candidateDocument = readDocument(candidateScene)
  const reference = findPart(referenceDocument, referenceId)
  const candidate = findPart(candidateDocument, candidateId)
  if (!reference || !candidate)
    return unknownComparison(referenceId, candidateId, 'Selected ID does not identify a GLB primitive.')
  return compareMatchedParts(referenceScene, candidateScene, referenceDocument, candidateDocument,
    reference, candidate, referenceRow, candidateRow, referenceId, candidateId)
}

/** Combine bounds, corresponding vertices, and material evidence.
 * @param {GlbScene} referenceScene - Reference. @param {GlbScene} candidateScene - Candidate.
 * @param {GlbDocument} referenceDocument - Reference GLB. @param {GlbDocument} candidateDocument - Candidate GLB.
 * @param {GlbPart} reference - Reference part. @param {GlbPart} candidate - Candidate part.
 * @param {InspectionRow} referenceRow - Reference bounds. @param {InspectionRow} candidateRow - Candidate bounds.
 * @param {string} referenceId - Reference ID. @param {string} candidateId - Candidate ID.
 * @returns {PartComparison} - Measurements, unknown when evidence is incomplete.
 */
function compareMatchedParts(referenceScene, candidateScene, referenceDocument, candidateDocument,
  reference, candidate, referenceRow, candidateRow, referenceId, candidateId) {
  const geometry = boundsEvidence(referenceRow, candidateRow)
  if (!geometry) return unknownComparison(referenceId, candidateId, 'World bounds are unavailable.')
  const displacement = displacementEvidence(referenceScene, candidateScene, reference, candidate)
  const material = materialEvidence(referenceDocument, candidateDocument, reference, candidate)
  const reason = material.reason ?? displacement.unavailable
  return {
    version: 1,
    status: reason ? 'unknown' : 'compared',
    referenceId,
    candidateId,
    ...(reason ? {reason} : {}),
    geometry: {...geometry, ...displacement},
    material
  }
}

/** A missing texture or UV binding makes material comparison unknown.
 * @param {GlbDocument} referenceDocument - Reference records. @param {GlbDocument} candidateDocument - Candidate records.
 * @param {GlbPart} reference - Reference part. @param {GlbPart} candidate - Candidate part.
 * @returns {MaterialEvidence} - Factors and bindings or their evidence gap.
 */
function materialEvidence(referenceDocument, candidateDocument, reference, candidate) {
  const referenceBindings = textureBindings(referenceDocument, reference)
  const candidateBindings = textureBindings(candidateDocument, candidate)
  const reason = typeof referenceBindings === 'string' ? referenceBindings
    : typeof candidateBindings === 'string' ? candidateBindings
      : undefined
  if (reason) return {status: 'unknown', factorsChanged: undefined, bindingsChanged: undefined, reason}
  return {
    status: 'compared',
    factorsChanged: JSON.stringify(materialFactors(reference.material)) !== JSON.stringify(materialFactors(candidate.material)),
    bindingsChanged: JSON.stringify(referenceBindings) !== JSON.stringify(candidateBindings)
  }
}
