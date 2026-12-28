/** Optional desktop window for the local editor. See docs/desktop.md. */
import {BrowserWindow, type WebContents, app, dialog, session, shell} from 'electron'
import {mayUse, moveTarget, popupTarget, timingLine} from './rules.ts'
import {appendFile} from 'node:fs/promises'
import {spawn} from 'node:child_process'

/** One of the editor's three ports. A second copy needs its own, with its own --user-data-dir. */
const port = globalThis.process.env.HUMANOIT_DESKTOP_PORT ?? '5872'
const editor = `http://127.0.0.1:${port}/editor?engine=epic`
const root = `${import.meta.dirname}/..`
const preparing = globalThis.process.argv.includes('--prepare')
const size = {height: 980, width: 1440}
const wait = 200
const limit = 600_000
/** Lets the graphics process write the saved skin before setup closes the app. */
const settle = 3000
const started = globalThis.process.getCreationTime() ?? Date.now()

/** Runs in the page before its own scripts: notes the first drawing and each skin shader link. */
const probe = `(() => {
  const times = {links: [], picture: 0}, gl = WebGL2RenderingContext.prototype, sources = new WeakMap(), skins = new WeakSet(), full = new WeakSet()
  globalThis.desktopTimes = times
  const now = () => performance.timeOrigin + performance.now()
  const wrap = (name, after) => { const real = gl[name]; gl[name] = function (...args) { after(this, ...args); return real.apply(this, args) } }
  wrap('shaderSource', (_, shader, text) => sources.set(shader, text))
  // Every skin program defines footSkin. Only the full one calls it, for feet and hands.
  wrap('attachShader', (_, program, shader) => {
    const source = sources.get(shader)
    if (source?.includes('void footSkin(')) skins.add(program)
    if (source?.includes('footSkin(tissue,p,paint.specular,footRecess);')) full.add(program)
  })
  wrap('drawElements', context => { if (!times.picture && context.canvas.closest?.('#view')) times.picture = now() })
  wrap('linkProgram', (context, program) => {
    if (!skins.has(program)) return
    const link = {from: now(), done: 0, full: full.has(program)}
    times.links.push(link)
    const poll = () => context.getProgramParameter(program, 0x91B1) ? link.done = now() : setTimeout(poll, 20)
    setTimeout(poll)
  })
})()`

/** True once the editor is ready, the full skin has linked and no skin link is still running. */
const finished = `(() => {
  const times = globalThis.desktopTimes
  if (document.documentElement.dataset.ready !== 'true' || !times.links.some(link => link.full) || !times.links.every(link => link.done)) return null
  const at = value => performance.timeOrigin + value
  const files = performance.getEntriesByType('resource').filter(entry => entry.name.includes('/character/'))
  return {
    page: at(performance.getEntriesByType('navigation')[0].domContentLoadedEventEnd),
    assets: at(Math.max(0, ...files.map(entry => entry.responseEnd))),
    picture: times.picture,
    skin: Math.max(...times.links.map(link => link.done)),
    skinLink: Math.max(...times.links.map(link => link.done - link.from)),
  }
})()`

const sleep = async (milliseconds: number): Promise<void> => {
  await new Promise<void>(resolve => {
    globalThis.setTimeout(resolve, milliseconds)
  })
}

/** Starts the local editor server and resolves once it listens. It builds first when `build` is set. */
const serve = async (build: boolean): Promise<void> => {
  const flags = build ? [] : ['--preview']
  const server = spawn('node', ['scripts/start-editor.mjs', ...flags, '--port', port], {
    cwd: root,
    stdio: ['ignore', 'pipe', 'inherit'],
    windowsHide: true
  })
  app.on('quit', () => {
    server.kill()
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.once('exit', code => {
      reject(new Error(`The editor server stopped (${String(code)}). Check the messages above.`))
    })
    let seen = ''
    server.stdout.on('data', (chunk: Readonly<{toString: () => string}>) => {
      const text = chunk.toString()
      globalThis.process.stdout.write(text)
      seen += text
      if (seen.includes('Humanoit Editor at ')) {
        resolve()
      }
    })
  })
}

/** Only the parts of Electron objects each step touches, so they stay read-only here. */
type Contents = Readonly<Pick<WebContents, 'on' | 'setWindowOpenHandler'>>
type Frame = Readonly<Pick<BrowserWindow, 'destroy' | 'setTitle'>>
type Page = Readonly<Pick<WebContents, 'executeJavaScript'>>
type Cancellable = Readonly<Pick<Event, 'preventDefault'>>

const warn = (error: unknown): void => {
  globalThis.process.stderr.write(`${String(error)}\n`)
}

/** Keeps a window on the editor, sends other links to the system browser and asks before losing work. */
const guard = (frame: Frame, contents: Contents, popup: boolean): void => {
  const follow = (event: Cancellable & Readonly<{url: string}>): void => {
    const target = moveTarget(event.url, editor, popup)
    if (target === 'window') {
      return
    }
    event.preventDefault()
    if (target === 'browser') {
      shell.openExternal(event.url).catch(warn)
      if (popup) {
        // Destroying a window inside its own navigation event is unsafe.
        globalThis.setTimeout(() => {
          frame.destroy()
        }, 0)
      }
    }
  }
  contents.on('will-navigate', follow)
  contents.on('will-redirect', follow)
  // Electron keeps the window open here without a word, so ask and close it ourselves.
  contents.on('will-prevent-unload', () => {
    dialog
      .showMessageBox({
        buttons: ['Stay', 'Close window'],
        cancelId: 0,
        message: 'Close with unsaved changes?'
      })
      .then(({response}: Readonly<{response: number}>) => {
        if (response === 1) {
          frame.destroy()
        }
        return response
      })
      .catch(warn)
  })
  contents.setWindowOpenHandler(({url}: Readonly<{url: string}>) => {
    const target = popupTarget(url, editor)
    if (target === 'browser') {
      shell.openExternal(url).catch(warn)
    }
    return {action: target === 'window' ? 'allow' : 'deny'}
  })
  contents.on('did-create-window', (child: Frame & Readonly<{webContents: Contents}>) => {
    guard(child, child.webContents, true)
  })
}

const isTimes = (value: unknown): value is Readonly<Record<string, number>> =>
  typeof value === 'object' && value !== null

/** Waits until the page has finished loading and linking, then returns its step times. */
const readTimes = async (page: Page, deadline: number): Promise<Readonly<Record<string, number>>> => {
  const times: unknown = await page.executeJavaScript(finished)
  if (isTimes(times)) {
    return times
  }
  if (Date.now() > deadline) {
    throw new Error('The editor did not finish loading.')
  }
  await sleep(wait)
  return readTimes(page, deadline)
}

/** Shows and logs how long each step took. */
const report = async (frame: Frame, page: Page, marks: Readonly<Record<string, number>>): Promise<void> => {
  const {skinLink = null, ...seen} = await readTimes(page, Date.now() + limit)
  const steps = Object.fromEntries(
    Object.entries({...marks, ...seen}).map(([name, at]: readonly [string, number]) => [name, at - started])
  )
  const line = timingLine({skinLink, steps})
  frame.setTitle(`Humanoit | ${line}`)
  await appendFile(`${app.getPath('userData')}/launch-times.log`, `${new Date().toISOString()} | ${line}\n`)
  globalThis.process.stdout.write(`${line}\n`)
}

const run = async (): Promise<void> => {
  await app.whenReady()
  await serve(preparing)
  const server = Date.now()
  session.defaultSession.setPermissionRequestHandler(
    (
      _: unknown,
      permission: string,
      done: (allowed: boolean) => void,
      details: Readonly<{requestingUrl: string}>
    ) => {
      done(mayUse(permission, details.requestingUrl, editor))
    }
  )
  session.defaultSession.setPermissionCheckHandler((_: unknown, permission: string, origin: string) =>
    mayUse(permission, origin, editor)
  )
  const window = new BrowserWindow({
    ...size,
    autoHideMenuBar: true,
    title: preparing ? 'Preparing Humanoit, one time' : 'Humanoit',
    useContentSize: true
  })
  const marks = {server, window: Date.now()}
  guard(window, window.webContents, false)
  window.on('page-title-updated', (event: Cancellable) => {
    event.preventDefault()
  })
  window.webContents.debugger.attach()
  await window.loadURL('about:blank')
  await window.webContents.debugger.sendCommand('Page.enable')
  await window.webContents.debugger.sendCommand('Page.addScriptToEvaluateOnNewDocument', {source: probe})
  await window.loadURL(editor)
  const reported = report(window, window.webContents, marks)
  // A failed timing must not close a working editor. Only setup depends on it.
  if (preparing) {
    await reported
    await sleep(settle)
    app.quit()
  } else {
    reported.catch(warn)
  }
}

if (app.requestSingleInstanceLock()) {
  app.on('window-all-closed', () => {
    app.quit()
  })
  app.on('second-instance', () => {
    for (const open of BrowserWindow.getAllWindows().slice(0, 1)) {
      if (open.isMinimized()) {
        open.restore()
      }
      open.focus()
    }
  })
  run().catch((error: unknown) => {
    dialog.showErrorBox('Humanoit could not start', String(error))
    app.exit(1)
  })
} else {
  app.quit()
}
