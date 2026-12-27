import {bodyColliders} from './cloth-contact.js'
import {project} from './stretch-fit.js'

type Fields = Record<string, unknown>

/*
 * A rigid object, such as a brooch, is posed whole by its joint. Moving single vertices out of the skin
 * would squash it, so its points never change: the overlap is only measured and reported.
 */
const first = 0,
  isCallable = (value: unknown): value is (...args: readonly unknown[]) => unknown =>
    typeof value === 'function',
  isFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null,
  isRigid = (item: unknown): boolean => isFields(item) && item.type === 'projectProp',
  // The points a layer shows, held by its first mesh.
  meshPoints = (group: Readonly<Fields>): Float32Array => {
    const {children} = group
    if (Array.isArray(children)) {
      const mesh: unknown = children.at(first)
      if (isFields(mesh) && isFields(mesh.geometry) && isFields(mesh.geometry.attributes)) {
        const {position} = mesh.geometry.attributes
        if (isFields(position) && position.array instanceof Float32Array) {
          return position.array
        }
      }
    }
    throw new TypeError('Missing layer points.')
  },
  millimetresPerMetre = 1000,
  minimumSunk = 1,
  // A skin that nothing touches, so the fitting that follows leaves a rigid object alone.
  noSkin = {closest: (): boolean => false, encloses: (): boolean => false},
  // The overlap text stored on a worn layer.
  overlapStatus = (instance: unknown): string | undefined => {
    if (isFields(instance) && isFields(instance.group) && isFields(instance.group.userData)) {
      const {fitStatus} = instance.group.userData
      if (typeof fitStatus === 'string') {
        return fitStatus
      }
    }
    return undefined
  },
  // The body as posed, without the frame's finer surface: fitting has always collided with positions only.
  posedSkin = (body: unknown, frame: unknown): Fields => {
    if (!isFields(frame)) {
      throw new TypeError('Missing body frame.')
    }
    const skins: unknown = bodyColliders(body, {positions: frame.positions})
    if (Array.isArray(skins)) {
      const skin: unknown = skins.at(first)
      if (isFields(skin) && isFields(skin.tree)) {
        return skin.tree
      }
    }
    throw new TypeError('Missing body skin.')
  },
  // Measure how deep a rigid object lies, on a copy of its points, and store the text.
  reportOverlap = (item: unknown, group: unknown, body: unknown, frame: unknown): void => {
    if (isRigid(item)) {
      if (!isFields(group) || !isFields(group.userData)) {
        throw new TypeError('Missing layer group.')
      }
      const points = new Float32Array(meshPoints(group)),
        sunk = Math.round(project(posedSkin(body, frame), points) * millimetresPerMetre)
      if (sunk >= minimumSunk) {
        group.userData.fitStatus = `Overlaps body ${String(sunk)} mm`
      } else {
        delete group.userData.fitStatus
      }
    }
  },
  // The skin a new fitting is projected onto.
  seatSkin = (item: unknown, body: unknown, frame: unknown): Fields => {
    if (isRigid(item)) {
      return noSkin
    }
    return posedSkin(body, frame)
  }

export {isCallable, isFields, isRigid, overlapStatus, reportOverlap, seatSkin}
