import {RigidClothingError, checkRigidObject} from '../clothing/project-geometry.js'
import {CommandError} from './errors.js'
import {checkWardrobeSize} from '../clothing/wardrobe-size.js'
import {wornProjectMesh} from '../clothing/project-parts.ts'

interface LayerControls {
  readonly s: unknown
  readonly tab: string
  readonly clothing: {readonly select: (id: string, region: string) => void}
  readonly switchTab?: (tab: string, preserve: boolean, sub: string) => void
  readonly edit: (write: () => void, phase: 'commit', options: Readonly<{panel: true}>) => void
}

const record = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && Boolean(value)

const hasLayerControls = (value: unknown): value is LayerControls =>
  record(value) &&
  typeof value.tab === 'string' &&
  record(value.clothing) &&
  typeof value.clothing.select === 'function' &&
  (value.tab === 'Clothing' || typeof value.switchTab === 'function') &&
  typeof value.edit === 'function'

const requireMesh = (state: unknown, target: unknown): Exclude<ReturnType<typeof wornProjectMesh>, false> => {
  const mesh = wornProjectMesh(state, target)
  if (mesh === false) {
    throw new CommandError('Choose a worn project mesh.')
  }
  return mesh
}

interface Identity {
  id: string
  version: string
  selected: boolean
  name?: string
}

/**
 * @param {unknown} state - Current editor state, borrowed for this synchronous call.
 * @param {unknown} target - Instance resolved by the versioned dispatcher.
 * @param {unknown} request - Validated query. The files grant protects includeName.
 * @returns {Identity} One slot's metadata without geometry or neighboring names.
 */
const layerIdentity = (state: unknown, target: unknown, request: unknown): Identity => {
  if (!record(request) || typeof request.version !== 'string') {
    throw new CommandError('Read the current outfit first.')
  }
  const {layer, selected} = requireMesh(state, target),
    result: Identity = {id: layer.id, selected, version: request.version}
  if (request.includeName === true) {
    result.name = layer.name
  }
  return result
}

const selectLayer = (editor: LayerControls, target: unknown): void => {
  const {layer} = requireMesh(editor.s, target)
  if (editor.tab !== 'Clothing' && editor.switchTab) {
    editor.switchTab('Clothing', true, 'Outfit')
  }
  if (editor.tab !== 'Clothing') {
    throw new CommandError('Open Clothing to select a project mesh.')
  }
  editor.clothing.select(layer.id, layer.region)
  if (!requireMesh(editor.s, target).selected) {
    throw new CommandError('The editor rejected the project layer selection.')
  }
}

const checkLabel = ({layer, wardrobe}: Readonly<ReturnType<typeof requireMesh>>, name: string): void => {
  // Measure the UTF-8 proposal without editing the live layer or copying its geometry.
  const items = wardrobe.items.map(item => {
    if (item === layer) {
      return {...item, name}
    }
    return item
  })
  try {
    // A rigid object labelled as clothing would fail the next native mesh replacement.
    if (layer.type === 'projectProp') {
      checkRigidObject({geometry: layer.geometry, name})
    }
    checkWardrobeSize({...wardrobe, items})
  } catch (error) {
    if (error instanceof RigidClothingError) {
      throw new CommandError(error.message)
    }
    throw new CommandError('Cannot save this rename. Check the wardrobe and its 32 MB limit.')
  }
}

const renameLayer = (editor: LayerControls, target: unknown, label: unknown): void => {
  if (
    typeof label !== 'string' ||
    !label.trim() ||
    typeof target !== 'object' ||
    !target ||
    !('name' in target)
  ) {
    throw new CommandError('Choose a nonempty project layer name.')
  }
  const mesh = requireMesh(editor.s, target)
  if (mesh.layer.name === label) {
    return
  }
  checkLabel(mesh, label)
  editor.edit(
    () => {
      target.name = label
    },
    'commit',
    {panel: true}
  )
  if (requireMesh(editor.s, target).layer.name !== label) {
    throw new CommandError('The editor rejected the project layer rename.')
  }
}

/**
 * @param {unknown} editor - Existing editor with native selection and undo.
 * @param {unknown} target - Exact worn layer resolved before checking the version.
 * @param {unknown} action - Whole-layer selection or rename, exclusive of fit changes.
 * @returns {void} Selection adds no history. Rename is one native commit.
 */
const editLayer = (editor: unknown, target: unknown, action: unknown): void => {
  if (!hasLayerControls(editor) || !record(action)) {
    throw new CommandError('Open Clothing to edit a project mesh.')
  }
  if (
    action.region !== 'whole' ||
    !Array.isArray(action.changes) ||
    action.changes.length > 0 ||
    ['shader', 'index', 'visible', 'baseCoverage'].some(key => Object.hasOwn(action, key)) ||
    (action.select === true && 'name' in action)
  ) {
    throw new CommandError('Send selection or rename separately from other adjustments.')
  }
  if (action.select === true) {
    selectLayer(editor, target)
    return
  }
  renameLayer(editor, target, action.name)
}

export {editLayer, layerIdentity}
