/*
 * This createPanel stands in for the one in create.js, which clears a saved job once its load or onGroom
 * callback resolves. The callbacks passed through here reject unless their draft mounted. The empty
 * message clears the status while the panel is still open.
 *
 * The record is keyed by the panel's abort signal, which is unique per panel. `aborted` can't tell success
 * apart, because mounting a draft closes the old panel too. The draft name is kept as well, because another
 * draft started from the same panel may mount first. Known limit: a file with the same name, opened from
 * the same panel while the job loads, still counts as shown.
 *
 * A Meshy draft is only in memory once create.js forgets the job. So once it is shown, the paid mesh is
 * stored in the record behind create.js's "Review last raw mesh", before the job is forgotten. A mesh that
 * cannot be opened leaves the earlier record alone. The key 'meshy' marks the record: create.js hands it
 * over as Tripo.glb, and it is renamed here so the draft keeps its provider's name.
 */
import {createPanel as createEditorPanel} from './create.js'
import {saveAsset} from '../app/storage.js'

type Load = (file: Readonly<File>, key?: string) => PromiseLike<unknown>
type Groom = (buffer: Readonly<ArrayBuffer>, edge: number | null) => PromiseLike<unknown>
type PanelArgs = readonly [
  editor: unknown,
  ui: Readonly<{jobKey?: string}>,
  load: Load,
  signal: Readonly<AbortSignal>,
  onGroom: Groom
]

const byPanel = new WeakMap<Readonly<AbortSignal>, unknown>(),
  // Stores a Meshy mesh in create.js's raw record.
  cacheMesh = async (file: Readonly<File>, jobKey: string): Promise<void> => {
    const saved: unknown = await saveAsset(await file.arrayBuffer(), 'Meshy raw GLB')
    if (!(saved instanceof Object)) {
      throw new TypeError('Could not store the Meshy mesh.')
    }
    globalThis.localStorage.setItem(`${jobKey}.raw`, JSON.stringify(Object.assign(saved, {key: 'meshy'})))
  },
  // Call once the panel is rebuilt. hairPreview is set only if the draft mounted.
  confirmShown = (signal: Readonly<AbortSignal>, editor: unknown, name: unknown): boolean => {
    const shown = editor instanceof Object && 'hairPreview' in editor && Boolean(editor.hairPreview)
    if (shown) {
      byPanel.set(signal, name)
    }
    return shown
  },
  createPanel = (...[editor, ui, load, signal, onGroom]: PanelArgs): unknown => {
    const assertShown = async (applied: Readonly<PromiseLike<unknown>>, name: string): Promise<void> => {
        await applied
        if (byPanel.get(signal) !== name) {
          throw new globalThis.DOMException('', 'AbortError')
        }
      },
      groomShown = async (buffer: Readonly<ArrayBuffer>, edge: number | null): Promise<void> => {
        await assertShown(onGroom(buffer, edge), 'Portrait hairstyle')
      },
      loadShown = async (file: Readonly<File>, key?: string): Promise<void> => {
        // The reopened record. Its mesh is already stored.
        if (key === 'meshy') {
          await assertShown(load(new globalThis.File([file], 'Meshy.glb')), 'Meshy.glb')
          return
        }
        // Read before any await: the character may be renamed while the mesh loads.
        const {jobKey} = ui
        await assertShown(load(file, key), file.name)
        if (file.name === 'Meshy.glb' && typeof jobKey === 'string') {
          await cacheMesh(file, jobKey)
        }
      }
    return createEditorPanel(editor, ui, loadShown, signal, groomShown)
  }

export {confirmShown, createPanel}
export {steps} from './create.js'
