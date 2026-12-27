import {editRegion, moveGarment, removeGarment, setBaseCoverage} from '../clothing/wardrobe.js'
import {CommandError} from './errors.js'
import {addGarmentPreset} from '../clothing/atelier.js'
import type {commands} from './outfit-protocol.js'
import type {output} from 'zod'
import {preparePattern} from './pattern.js'
import type {commands as sewing} from './sewing-protocol.js'

type Catalog = typeof commands & typeof sewing
type View<Value> = {readonly [Key in keyof Value]: View<Value[Key]>}
type Input<Name extends keyof Catalog> = View<output<Catalog[Name]['inputSchema']>>
// Keep command names paired with the schema that editor.js already parsed.
type Request = {[Name in keyof Catalog]: readonly [Name, Input<Name>]}[keyof Catalog]
interface Layer {
  readonly id: string
  readonly type: string
  visible: boolean
}
interface Wardrobe {
  readonly items: readonly Layer[]
  readonly selected?: string | null
}
interface State {
  engine: string
  wardrobe?: Wardrobe
  look: {clothing?: boolean; shade?: string; skirt?: boolean}
}
interface Session {
  readonly s: View<State>
  readonly tab?: string
  readonly motion?: {readonly active?: boolean; readonly dynamic?: boolean; readonly baking?: boolean}
  readonly clothing?: {
    readonly pattern?: unknown
    readonly showOutfit: () => void
    readonly clearTests?: (id: string) => (() => void) | undefined
  }
  readonly edit: (write: (state: State) => void, phase: 'commit', options: {readonly panel: true}) => void
}
// Only removal writes to the active inspector; other operations borrow its controls.
type Editor = Session & {readonly clothing?: {draftSelection?: unknown}}
const layerLimit = 32

/*
 * A native edit can be refused or roll back to a cloned state. Only the
 * original live state and exact staged proposal count as a commit.
 */
interface EditReceipt {
  applied: boolean
  restore?: () => void
}
const commit = (
  ctx: Session,
  write: (state: State, receipt: EditReceipt) => void,
  proposal?: View<Wardrobe>
): void => {
  const receipt: EditReceipt = {applied: false},
    state = ctx.s
  ctx.edit(
    next => {
      write(next, receipt)
      receipt.applied = true
    },
    'commit',
    {panel: true}
  )
  if (!receipt.applied || ctx.s !== state || (proposal && state.wardrobe !== proposal)) {
    if (receipt.restore) {
      receipt.restore()
    }
    throw new CommandError('The editor rejected the outfit edit. Check the active project.')
  }
}

const checkCapacity = (ctx: Session): void => {
  if (ctx.s.wardrobe && ctx.s.wardrobe.items.length >= layerLimit) {
    throw new CommandError('The outfit already has 32 layers.')
  }
}

const wear = (ctx: Session, preset: string): string => {
  checkCapacity(ctx)
  const result: {id?: string} = {}
  commit(ctx, state => {
    const added: unknown = addGarmentPreset(state, preset)
    if (typeof added !== 'object' || !added || !('id' in added) || typeof added.id !== 'string') {
      throw new CommandError('The editor rejected the garment preset.')
    }
    result.id = added.id
    if (ctx.tab === 'Clothing' && ctx.clothing) {
      ctx.clothing.showOutfit()
    }
  })
  if (typeof result.id !== 'string') {
    throw new CommandError('The editor rejected the garment preset.')
  }
  return result.id
}

const remove = (ctx: Editor, id: string): void => {
  commit(ctx, (state, receipt) => {
    removeGarment(state.wardrobe, id)
    const {clothing} = ctx
    if (clothing) {
      receipt.restore = clothing.clearTests?.(id)
      clothing.draftSelection = null
    }
  })
}

// Repeating a visible layer may still need to switch the character back to Clothing.
const setVisibility = (ctx: Session, layers: readonly Readonly<Pick<Layer, 'id' | 'visible'>>[]): void => {
  const {look, wardrobe} = ctx.s,
    show = layers.some(layer => layer.visible),
    updates = new Map(layers.map(({id, visible}) => [id, visible]))
  if (
    !wardrobe ||
    updates.size !== layers.length ||
    layers.some(({id}) => !wardrobe.items.some(layer => layer.id === id))
  ) {
    throw new CommandError('Use unique worn layer IDs from humanoit_list_outfit.')
  }
  const changed = wardrobe.items.some(
    layer => updates.has(layer.id) && layer.visible !== updates.get(layer.id)
  )
  if (!changed && (!show || (look.clothing !== false && look.shade === 'studio'))) {
    return
  }
  commit(ctx, state => {
    if (!state.wardrobe) {
      throw new CommandError('The outfit no longer exists.')
    }
    for (const layer of state.wardrobe.items) {
      const visible = updates.get(layer.id)
      if (typeof visible === 'boolean') {
        layer.visible = visible
      }
    }
    if (show) {
      Object.assign(state.look, {clothing: true, shade: 'studio'})
    }
  })
}

type Adjustment = Input<'humanoit_adjust_garment'>
const updateLayer = (state: State, item: Layer, args: Adjustment): void => {
  if (typeof args.index === 'number') {
    moveGarment(state.wardrobe, item.id, args.index)
  }
  if (args.baseCoverage) {
    setBaseCoverage(item, args.baseCoverage)
  }
  if (typeof args.visible === 'boolean') {
    item.visible = args.visible
  }
  if (args.visible === true) {
    Object.assign(state.look, {clothing: true, shade: 'studio'})
  }
}

const adjust = (ctx: Session, target: View<Layer>, args: Adjustment): void => {
  commit(ctx, state => {
    const item = state.wardrobe?.items.find((layer: View<Layer>) => layer === target)
    if (!item) {
      throw new CommandError('The outfit changed before the edit.')
    }
    if (typeof args.shader === 'string') {
      editRegion(item, args.region, 'material', 'shader', args.shader)
    }
    for (const {group, key, value} of args.changes) {
      editRegion(item, args.region, group, key, value)
    }
    updateLayer(state, item, args)
  })
}

type PatternResult = Pick<
  output<Catalog['humanoit_set_pattern']['outputSchema']>,
  'vertices' | 'triangles' | 'applied' | 'id'
> & {meshBudget: Readonly<Record<string, unknown>>; version?: string}
/*
 * New garments are normalized copies, while replacements reuse the staged
 * object. Preserve the proposal and let editor.js check the public mesh budget.
 */
const record = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && Boolean(value)
const isProposal = (value: unknown): value is PreparedPattern =>
  record(value) &&
  record(value.staged) &&
  typeof value.staged.id === 'string' &&
  typeof value.staged.type === 'string' &&
  record(value.proposal) &&
  Array.isArray(value.proposal.items) &&
  typeof value.vertices === 'number' &&
  typeof value.triangles === 'number' &&
  record(value.meshBudget)

const setPattern = (ctx: Session, args: Input<'humanoit_set_pattern'>, item?: View<Layer>): PatternResult => {
  if (!item) {
    checkCapacity(ctx)
  }
  const prepared: unknown = preparePattern(ctx.s.wardrobe, item, args)
  if (!isProposal(prepared)) {
    throw new CommandError('Invalid pattern proposal.')
  }
  const {staged, proposal, vertices, triangles, meshBudget} = prepared
  if (args.preview) {
    return {applied: false, id: item?.id, meshBudget, triangles, version: args.version, vertices}
  }
  commit(
    ctx,
    state => {
      state.wardrobe = proposal
      if (!item) {
        Object.assign(state.look, {clothing: true, shade: 'studio'})
        if (staged.type === 'skirt' || staged.type === 'dress') {
          state.look.skirt = false
        }
      }
      if (ctx.tab === 'Clothing' && ctx.clothing && proposal.selected === staged.id) {
        ctx.clothing.showOutfit()
      }
    },
    proposal
  )
  return {applied: true, id: staged.id, meshBudget, triangles, vertices}
}

type PreparedPattern = Pick<PatternResult, 'vertices' | 'triangles' | 'meshBudget'> & {
  staged: Pick<Layer, 'id' | 'type'>
  proposal: Wardrobe
}
export type {Editor, Request, Layer, Session}
export {adjust, remove, setPattern, setVisibility, wear}
