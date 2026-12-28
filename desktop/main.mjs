// Trial shell (investigation only): one window, fixed data folder, the existing local server.
import {app,BrowserWindow,Menu,Tray,nativeImage} from 'electron'
import {spawn} from 'node:child_process'
import {createInterface} from 'node:readline'
import {fileURLToPath} from 'node:url'

// HUMANOIT_DESKTOP_ROOT: serve another checkout's finished build, to compare versions in the same app
const root=process.env.HUMANOIT_DESKTOP_ROOT||fileURLToPath(new URL('../',import.meta.url))
import {appendFileSync,existsSync} from 'node:fs'
import {join} from 'node:path'
import {showTimes} from './times.mjs'
const log=(...a)=>appendFileSync(fileURLToPath(new URL('./data/trace.log',import.meta.url)),new Date().toISOString().slice(11,23)+' '+a.join(' ')+'\n')
const url='http://127.0.0.1:5872/editor?engine=epic'
// log and exit instead of Electron's blocking error window
process.on('uncaughtException',error=>{log('error',error?.stack);app.exit(1)})
process.on('unhandledRejection',error=>{log('error',error?.stack);app.exit(1)})
// one fixed folder, so setup and later launches share the saved skin
app.setPath('userData',process.env.HUMANOIT_DESKTOP_DATA||fileURLToPath(new URL('./data/profile',import.meta.url)))
// --prepare: setup's one-time first launch, which saves the skin and closes
const preparing=process.argv.includes('--prepare'),marks={}
log('start',process.versions.electron,process.cwd())
// read before this launch writes anything
const prepared=existsSync(join(app.getPath('userData'),'GPUCache'))
if(!app.requestSingleInstanceLock()){log('no lock');app.exit()}

// ponytail: uses the system Node; a real app would ship one (companion/runtimes.mjs already does)
const server=spawn('node',['scripts/start-editor.mjs','--preview','--port','5872'],{cwd:root,windowsHide:true,stdio:['ignore','pipe','inherit']})
const listening=new Promise((ok,fail)=>{
  createInterface({input:server.stdout}).on('line',line=>{if(line.startsWith('Humanoit Editor at ')){marks.server=Date.now();ok()}})
  server.once('exit',code=>fail(Error('editor server exited '+code)))
})
app.on('quit',()=>server.kill())
app.on('window-all-closed',()=>app.quit())

// no top-level await: it stalls under Playwright's Electron launcher
app.on('will-quit',()=>log('will-quit'))
app.on('child-process-gone',(_,d)=>log('child gone',d.type,d.reason,d.exitCode))
app.on('render-process-gone',(_,__,d)=>log('renderer gone',d.reason))
app.whenReady().then(async()=>{
log('ready')
await listening
log('listening')
const win=new BrowserWindow({width:1440,height:980,useContentSize:true,autoHideMenuBar:true,webPreferences:{preload:fileURLToPath(new URL('./preload.cjs',import.meta.url))}})
marks.window=Date.now()
win.webContents.setWindowOpenHandler(()=>({action:'deny'}))
win.webContents.on('will-navigate',(event,to)=>{if(new URL(to).origin!==new URL(url).origin)event.preventDefault()})
// --tray: closing the window keeps the app loaded, so reopening is immediate. Quit from the tray icon.
if(process.argv.includes('--tray')&&!preparing){
  let quitting=false
  const show=()=>{win.show();win.focus()}
  const tray=new Tray(nativeImage.createFromPath(join(root,'public','humanoit.png')).resize({width:16,height:16}))
  tray.setToolTip('Humanoit')
  tray.setContextMenu(Menu.buildFromTemplate([{label:'Open',click:show},{label:'Quit',click:()=>app.quit()}]))
  tray.on('click',show)
  app.on('second-instance',show)
  app.on('before-quit',()=>{quitting=true})
  win.on('close',event=>{if(!quitting){event.preventDefault();win.hide()}})
}
await win.loadURL(url)
const timed=showTimes(win,app.getPath('userData'),prepared,marks)
if(preparing)win.setTitle('Preparing Humanoit (one time, about a minute)')
if(preparing){await timed;await new Promise(r=>setTimeout(r,3000));app.quit()}
else timed.catch(error=>log('times',error.stack))
log('loaded',win.getTitle())
}).catch(error=>{log('error',error?.stack);app.exit(1)})
