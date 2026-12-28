import {BufferAttribute, BufferGeometry} from 'three'
import {isFields, isRigid} from './rigid-seat.ts'

/**
 * Assign a rigid project accessory's exported vertices to its declared body joint.
 * The caller has already transformed the cloned mesh into the exported bind frame.
 * Returns false for other garment kinds, whose existing surface binding still applies.
 */
export function bindRigidExport(geometry: unknown, owner: unknown, item: unknown, body: unknown): boolean {
  if (!isRigid(owner)) {
    return false
  }
  if (
    !isFields(item) ||
    !isFields(item.geometry) ||
    typeof item.geometry.anchor !== 'string' ||
    !isFields(body) ||
    !Array.isArray(body.jointNames) ||
    !(geometry instanceof BufferGeometry)
  ) {
    throw new Error('Missing declared joint for rigid project prop.')
  }
  const jointNames: readonly unknown[] = body.jointNames
  const joint = jointNames.indexOf(item.geometry.anchor)
  if (joint === -1 || joint > 65_535) {
    throw new Error('Missing declared joint for rigid project prop.')
  }
  const position: unknown = geometry.getAttribute('position')
  if (!(position instanceof BufferAttribute)) {
    throw new TypeError('Missing rigid project prop positions.')
  }
  const {count} = position
  const indices = new Uint16Array(count * 4),
    weights = new Float32Array(count * 4)
  for (let i = 0; i < count; i += 1) {
    indices[i * 4] = joint
    weights[i * 4] = 1
  }
  geometry.setAttribute('skinIndex', new BufferAttribute(indices, 4))
  geometry.setAttribute('skinWeight', new BufferAttribute(weights, 4))
  return true
}
