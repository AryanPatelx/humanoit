// Trial shell (investigation only): one window, fixed data folder, the existing local server.
import {app,BrowserWindow} from 'electron'
import {spawn} from 'node:child_process'
import {createInterface} from 'node:readline'
import {fileURLToPath} from 'node:url'

const root=fileURLToPath(new URL('../',import.meta.url))
import {appendFileSync,existsSync} from 'node:fs'
import {join} from 'node:path'
import {showTimes} from './times.mjs'
const log=(...a)=>appendFileSync(root+'desktop/data/trace.log',new Date().toISOString().slice(11,23)+' '+a.join(' ')+'\n')
const url='http://127.0.0.1:5872/editor?engine=epic'
// log and exit instead of Electron's blocking error window
process.on('uncaughtException',error=>{log('error',error?.stack);app.exit(1)})
process.on('unhandledRejection',error=>{log('error',error?.stack);app.exit(1)})
if(process.env.HUMANOIT_DESKTOP_DATA)app.setPath('userData',process.env.HUMANOIT_DESKTOP_DATA)
log('start',process.versions.electron,process.cwd())
// read before this launch writes anything
const prepared=existsSync(join(app.getPath('userData'),'GPUCache'))
if(!app.requestSingleInstanceLock()){log('no lock');app.exit()}

// ponytail: uses the system Node; a real app would ship one (companion/runtimes.mjs already does)
const server=spawn('node',['scripts/start-editor.mjs','--preview','--port','5872'],{cwd:root,windowsHide:true,stdio:['ignore','pipe','inherit']})
const listening=new Promise((ok,fail)=>{
  createInterface({input:server.stdout}).on('line',line=>{if(line.startsWith('Humanoit Editor at '))ok()})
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
const shown=Date.now()
win.webContents.setWindowOpenHandler(()=>({action:'deny'}))
win.webContents.on('will-navigate',(event,to)=>{if(new URL(to).origin!==new URL(url).origin)event.preventDefault()})
await win.loadURL(url)
showTimes(win,app.getPath('userData'),prepared,shown).catch(error=>log('times',error.stack))
log('loaded',win.getTitle())
}).catch(error=>{log('error',error?.stack);app.exit(1)})
