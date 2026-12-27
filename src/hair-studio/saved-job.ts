/*
 * This createPanel stands in for the one in create.js, which clears a saved job once its load or onGroom
 * callback resolves. The callbacks passed through here reject unless their draft mounted. The empty
 * message clears the status while the panel is still open.
 *
 * The record is keyed by the panel's abort signal, which is unique per panel. `aborted` can't tell success
 * apart, because mounting a draft closes the old panel too. The draft name is kept as well, because another
 * draft started from the same panel may mount first. Known limit: a file with the same name, opened from
 * the same panel while the job loads, still counts as shown.
 */
import {createPanel as createEditorPanel} from './create.js'

type Load = (file: Readonly<File>, key: string | undefined) => Promise<unknown>
type Groom = (buffer: Readonly<ArrayBuffer>, edge: number | undefined) => Promise<unknown>
type PanelArgs = readonly [
  editor: unknown,
  ui: unknown,
  load: Load,
  signal: Readonly<AbortSignal>,
  onGroom?: Groom
]

const byPanel = new WeakMap<Readonly<AbortSignal>, unknown>(),
  // Call once the panel is rebuilt. hairPreview is set only if the draft mounted.
  confirmShown = (signal: Readonly<AbortSignal>, editor: unknown, name: unknown): boolean => {
    const shown = editor instanceof Object && 'hairPreview' in editor && Boolean(editor.hairPreview)
    if (shown) {
      byPanel.set(signal, name)
    }
    return shown
  },
  createPanel = (...[editor, ui, load, signal, onGroom]: PanelArgs): unknown => {
    const assertShown = async (applied: Readonly<Promise<unknown>>, name: string): Promise<void> => {
        await applied
        if (byPanel.get(signal) !== name) {
          throw new globalThis.DOMException('', 'AbortError')
        }
      },
      // Left absent when the caller has none. createPanel then disables the fitting buttons.
      groomShown =
        onGroom &&
        (async (buffer: Readonly<ArrayBuffer>, edge?: number): Promise<void> => {
          await assertShown(onGroom(buffer, edge), 'Portrait hairstyle')
        }),
      loadShown = async (file: Readonly<File>, key?: string): Promise<void> => {
        await assertShown(load(file, key), file.name)
      }
    return createEditorPanel(editor, ui, loadShown, signal, groomShown)
  }

export {confirmShown, createPanel}
export {steps} from './create.js'
