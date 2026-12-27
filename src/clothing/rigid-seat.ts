import {bodyColliders} from './cloth-contact.js'
import {nightDesigns} from './night.js'
import {project} from './stretch-fit.js'

type Fields = Record<string, unknown>
type Fit = Readonly<{contacts: unknown; points: unknown; tree: unknown}>

/*
 * A rigid object, such as a brooch, is posed whole by its joint. Moving single vertices out of the skin
 * would squash it, so its points never change: the overlap is only measured and reported.
 */
const asPoints = (value: unknown): Float32Array => {
    if (value instanceof Float32Array) {
      return value
    }
    throw new TypeError('Missing layer points.')
  },
  first = 0,
  freedContact = -1,
  isCallable = (value: unknown): value is (...args: readonly unknown[]) => unknown =>
    typeof value === 'function',
  isDesign = (type: unknown): type is keyof typeof nightDesigns =>
    typeof type === 'string' && Object.hasOwn(nightDesigns, type),
  isFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null,
  isRigid = (item: unknown): boolean => isFields(item) && item.type === 'projectProp',
  // Measure the overlap on a copy, and leave no vertex for a body edit to drag.
  leaveWhole = (fitting: Readonly<Fields>, tree: Readonly<Fields>): number => {
    const depth = project(tree, new Float32Array(asPoints(fitting.points)))
    if (fitting.contacts instanceof Float32Array) {
      fitting.contacts.fill(freedContact)
    }
    return depth
  },
  millimetresPerMetre = 1000,
  minimumSunk = 1,
  nothingPinned = 0,
  // Fit the points with a night design's own gap to the skin, else the default of `project`.
  posedFit = (item: unknown, {contacts, points, tree}: Fit): number => {
    if (isFields(item) && isDesign(item.type)) {
      const design = nightDesigns[item.type]
      if ('clearance' in design && typeof design.clearance === 'number') {
        return project(tree, points, contacts, design.clearance)
      }
    }
    return project(tree, points, contacts)
  },
  posedSkin = (body: unknown, frame: unknown): Fields => {
    const skins: unknown = bodyColliders(body, frame)
    if (Array.isArray(skins)) {
      const skin: unknown = skins.at(first)
      if (isFields(skin) && isFields(skin.tree)) {
        return skin.tree
      }
    }
    throw new TypeError('Missing body skin.')
  },
  // Move the layer out of the skin and return the collision tree.
  seat = (item: unknown, fitting: Readonly<Fields>): Fields => {
    const {contacts, positions, support} = fitting,
      points = asPoints(fitting.points),
      tree = posedSkin(support, {positions})
    posedFit(item, {contacts, points, tree})
    return tree
  },
  // Seat the layer again while a pin or a drag holds part of it. A rigid object needs no second pass.
  seatHeld = (item: unknown, held: Readonly<Fields>): void => {
    if (!(held.pins instanceof Map)) {
      throw new TypeError('Missing held layer.')
    }
    if (!isRigid(item) && (held.pins.size > nothingPinned || Boolean(held.drag))) {
      seat(item, held)
    }
  },
  // Seat the fitted layer on the posed body and return the skin for the caller's later passes.
  seatLayer = (item: unknown, group: unknown, fitting: Readonly<Fields>): Fields => {
    if (!isFields(group) || !isFields(group.userData)) {
      throw new TypeError('Missing layer group.')
    }
    if (!isRigid(item)) {
      return seat(item, fitting)
    }
    const {positions, support} = fitting,
      tree = posedSkin(support, {positions}),
      sunk = Math.round(leaveWhole(fitting, tree) * millimetresPerMetre)
    if (sunk >= minimumSunk) {
      group.userData.fitStatus = `Overlaps body ${String(sunk)} mm`
    } else {
      delete group.userData.fitStatus
    }
    return tree
  }

export {isCallable, isFields, isRigid, seatHeld, seatLayer}
