import {bodyColliders} from './cloth-contact.js'
import {foldDepth} from './fold-clearance.js'
import {nightDesigns} from './night.js'
import {project} from './stretch-fit.js'

type Fields = Record<string, unknown>
type Fit = Readonly<{contacts: unknown; points: unknown; tree: unknown}>

/*
 * A rigid object, such as a brooch, is posed whole by its joint. The skin moves single vertices out of
 * it, which would tear it apart. So a rigid object is seated like any small fitting up to the fold depth
 * (12 mm) of overlap and keeps its authored shape from twice that (24 mm), with a linear blend between.
 * Past 24 mm its contacts are cleared, so a body edit does not drag single vertices either.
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
  // Give a buried rigid object its authored shape back, wholly or in part.
  keepShape = (shape: Readonly<Fields>, depth: number): void => {
    if (depth >= foldDepth + foldDepth) {
      asPoints(shape.points).set(asPoints(shape.authored))
      if (shape.contacts instanceof Float32Array) {
        shape.contacts.fill(freedContact)
      }
    } else if (depth > foldDepth) {
      const keep = (depth - foldDepth) / foldDepth,
        points = asPoints(shape.points)
      for (const [index, wanted] of asPoints(shape.authored).entries()) {
        const seated = points[index] ?? wanted
        points[index] = seated + keep * (wanted - seated)
      }
    }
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
  rigidFit = (item: unknown, fit: Fit): number => {
    const authored = new Float32Array(asPoints(fit.points)),
      depth = posedFit(item, fit)
    keepShape({authored, contacts: fit.contacts, points: fit.points}, depth)
    return depth
  },
  // Fit the points to the skin and return how deep a rigid object lay inside it.
  seat = (item: unknown, fitting: Readonly<Fields>): Readonly<{depth: number; tree: Fields}> => {
    const {contacts, positions, support} = fitting,
      points = asPoints(fitting.points),
      tree = posedSkin(support, {positions})
    if (!isRigid(item)) {
      return {depth: posedFit(item, {contacts, points, tree}), tree}
    }
    return {depth: rigidFit(item, {contacts, points, tree}), tree}
  },
  // Seat the layer again while a pin or a drag holds part of it.
  seatHeld = (item: unknown, held: Readonly<Fields>): void => {
    if (!(held.pins instanceof Map)) {
      throw new TypeError('Missing held layer.')
    }
    if (held.pins.size > nothingPinned || Boolean(held.drag)) {
      seat(item, held)
    }
  },
  // Seat the fitted layer on the posed body and return the skin for the caller's later passes.
  seatLayer = (item: unknown, group: unknown, fitting: Readonly<Fields>): Fields => {
    if (!isFields(group) || !isFields(group.userData)) {
      throw new TypeError('Missing layer group.')
    }
    const {depth, tree} = seat(item, fitting)
    if (isRigid(item)) {
      const sunk = Math.round(depth * millimetresPerMetre)
      if (sunk >= minimumSunk) {
        group.userData.fitStatus = `Overlaps body ${String(sunk)} mm`
      } else {
        delete group.userData.fitStatus
      }
    }
    return tree
  }

export {isCallable, isFields, isRigid, seatHeld, seatLayer}
