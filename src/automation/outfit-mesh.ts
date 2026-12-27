import {CommandError} from './errors.js'
import OutfitEdit from './outfit-edit.ts'

// Identity and selection of one worn project mesh, on top of the guarded outfit transaction.
export default class OutfitMesh extends OutfitEdit {
  // Only a worn project mesh can be identified, selected or renamed.
  protected mesh(id: string): ReturnType<OutfitEdit['worn']> {
    const layer = this.worn(id)
    if (layer.type !== 'projectProp' && layer.type !== 'projectGarment') {
      throw new CommandError('Choose a worn project mesh.')
    }
    return layer
  }

  // The exact selection, never the native first-layer fallback.
  private selected(id: string): boolean {
    const {wardrobe} = this.state
    return wardrobe instanceof Object && 'selected' in wardrobe && wardrobe.selected === id
  }

  // A read, so it stays allowed during motion. The name is private project data.
  public identify(
    args: Readonly<{id: string; includeName?: true; version: string}>,
    live: unknown
  ): Readonly<Record<string, unknown>> {
    if (args.version !== live) {
      throw new CommandError('Outfit changed. Read humanoit_list_outfit again.')
    }
    const {geometry, id, name, type} = this.mesh(args.id),
      result: Record<string, unknown> = {id, selected: this.selected(id), version: args.version}
    if (type === 'projectProp' && geometry) {
      result.joint = geometry.anchor
    }
    if (args.includeName === true) {
      result.name = name
    }
    return result
  }

  // Native UI state, so no Undo step. The active region stays.
  public select(
    args: Readonly<{changes: readonly unknown[]; id: string; version: string}>,
    live: unknown
  ): void {
    this.check(live, args.version)
    const {id, region} = this.mesh(args.id),
      {clothing} = this
    if (
      args.changes.some(Boolean) ||
      ['index', 'name', 'shader', 'visible', 'baseCoverage'].some(key => key in args)
    ) {
      throw new CommandError('Send select alone, without other adjustments.')
    }
    if (this.context.tab !== 'Clothing' && this.context.switchTab) {
      this.context.switchTab('Clothing', true, 'Outfit')
    }
    if (this.context.tab === 'Clothing' && clothing && typeof clothing.select === 'function') {
      clothing.select(id, region)
    }
    if (this.context.tab !== 'Clothing' || !this.selected(id)) {
      throw new CommandError('The editor rejected the project layer selection.')
    }
  }
}
