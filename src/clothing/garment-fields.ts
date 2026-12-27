import {isCallable, isFields, isRigid} from './rigid-seat.ts'
import {garmentFields as authoredFields} from './panel-fields.js'

type Call = readonly [ctx: unknown, item: unknown, key: unknown, active: unknown]

const isElement = (value: unknown): value is HTMLElement => isFields(value) && isCallable(value.append),
  // A live line that names how deep the object sinks, while it does.
  overlapNote = (ctx: unknown, id: unknown): HTMLParagraphElement => {
    if (
      !isFields(ctx) ||
      !isFields(ctx.clothing) ||
      !isCallable(ctx.watch) ||
      !isCallable(ctx.clothing.restStatus)
    ) {
      throw new TypeError('Missing editor.')
    }
    const {clothing} = ctx,
      {restStatus} = ctx.clothing,
      note = globalThis.document.createElement('p')
    note.className = 'hint pad'
    note.setAttribute('aria-live', 'polite')
    ctx.watch(() => {
      const status: unknown = restStatus.call(clothing, id)
      note.hidden = typeof status !== 'string'
      if (typeof status === 'string') {
        note.textContent = status
      }
    })
    return note
  },
  // The inspector's fields on every tab, with the note first for a visible rigid object.
  shownFields = (...call: Call): HTMLElement[] => {
    const [ctx, item] = call,
      fields: unknown = authoredFields(...call)
    if (!Array.isArray(fields) || !fields.every((field: unknown): field is HTMLElement => isElement(field))) {
      throw new TypeError('Missing inspector fields.')
    }
    if (isFields(item) && isRigid(item) && item.visible === true) {
      fields.unshift(overlapNote(ctx, item.id))
    }
    return fields
  }

export default shownFields
