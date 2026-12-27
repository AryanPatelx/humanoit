/*
 * Browser half of saved-job.test.mjs: the real hair panel with a stubbed editor. The test answers the
 * provider requests. The query string picks the saved job and what happens to its draft.
 */
import {createPanel} from '../../src/hair-studio/saved-job.ts'
import {hairPanel} from '../../src/hair-studio/panel.js'

const attach = (): void => {
    if (globalThis.location.search.endsWith('=unmounted')) {
      throw new Error('Draft could not be mounted')
    }
  },
  // The property under which both panels read the project from their editor.
  editorKey = 's',
  headRadius = 100,
  ignore = (): boolean => true,
  mount = (child: unknown): void => {
    if (child instanceof globalThis.Node) {
      globalThis.document.body.replaceChildren(child)
    }
  },
  // A callback may resolve without showing anything while its panel stays open. Records what it got.
  nothing = (_first: unknown, second: unknown): PromiseLike<boolean> => {
    globalThis.document.body.dataset.passed = String(second)
    return Promise.resolve(false)
  },
  openDeclined = (): void => {
    const {signal} = new globalThis.AbortController()
    mount(createPanel({[editorKey]: {name: 'fixture', preset: 'test'}}, {}, nothing, signal, nothing))
  },
  // One editor object, as in the app. A 'reopen' event rebuilds its panel, like leaving and reopening the tab.
  openEditor = (): void => {
    const editor = {
      clearHairPanel: ignore,
      draw: ignore,
      [editorKey]: {attachments: {}, look: {}, name: 'fixture', preset: 'test'},
      focus: ignore,
      open: new Map(),
      openHairGenerator: true,
      panel: (): void => {
        editor.clearHairPanel()
        mount(hairPanel(editor, []))
      },
      repaint: ignore,
      stage: {figure: {studio: {attach, root: {}, scalpRadius: (): number => headRadius}}},
      watch: (update: () => void): void => {
        update()
      }
    }
    mount(hairPanel(editor, []))
    globalThis.addEventListener('reopen', editor.panel)
  },
  {search} = globalThis.location,
  [navigation] = globalThis.performance.getEntriesByType('navigation')

// A reload keeps storage, so a case can check what survives it.
if (!(navigation instanceof globalThis.PerformanceNavigationTiming && navigation.type === 'reload')) {
  globalThis.localStorage.clear()
  globalThis.sessionStorage.clear()
  globalThis.localStorage.setItem(
    `forma.hair.task.test.fixture${new globalThis.URLSearchParams(search).get('job') ?? ''}`,
    'saved-task'
  )
}
// A raw mesh record whose asset is gone, or holds bytes that are not a mesh.
if (search.endsWith('=missing') || search.endsWith('=garbage')) {
  globalThis.localStorage.setItem('forma.hair.task.test.fixture.raw', '{"id":"bad","key":"meshy"}')
}
if (search.endsWith('=garbage')) {
  globalThis.sessionStorage.setItem('bad', `Meshy raw GLB\n${globalThis.btoa('junk')}`)
}
if (search.endsWith('=declined')) {
  // The earlier job's recipe names the mannequin colour, which load receives as its key.
  globalThis.localStorage.setItem('forma.hair.task.test.fixture.recipe', '{"key":"lime"}')
  openDeclined()
} else {
  openEditor()
}
