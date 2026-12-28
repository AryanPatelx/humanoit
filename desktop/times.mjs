// Trial only: shows this launch's times in the window title and appends one line to desktop/launch-times.log.
import {appendFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'

export async function showTimes(win,userData,prepared,shown){
  const start=process.getCreationTime(),secs=at=>((at-start)/1000).toFixed(1)+' s'
  const page=code=>win.webContents.executeJavaScript(code)
  const until=async code=>{for(const end=Date.now()+180000;Date.now()<end;await new Promise(r=>setTimeout(r,200))){const v=await page(code);if(v)return v}throw Error('timed out: '+code)}
  win.on('page-title-updated',event=>event.preventDefault())
  const ready=await until('window.hd.ready')
  // a short alt-drag there and back, so the camera time does not depend on when someone first touches it
  const {x,y}=await page("(()=>{const r=document.querySelector('#view canvas').getBoundingClientRect();return {x:Math.round(r.x+r.width*.5),y:Math.round(r.y+r.height*.55)}})()")
  const send=(type,dx,modifiers)=>win.webContents.sendInputEvent({type,x:x+dx,y,button:'left',clickCount:1,modifiers})
  send('mouseDown',0,['alt','leftButtonDown']);send('mouseMove',35,['alt','leftButtonDown']);send('mouseMove',0,['alt','leftButtonDown']);send('mouseUp',0,['alt'])
  const camera=await until('window.hd.camera')
  const links=await until('window.hd.links.length&&window.hd.links.every(e=>e.done)&&window.hd.links')
  const link=Math.round(Math.max(...links.map(e=>e.ms)))
  const line=`window ${secs(shown)}, editor ${secs(ready)}, camera ${secs(camera)}, full skin ${secs(Math.max(...links.map(e=>e.done)))} | ${prepared?'prepared':'first-time'} profile, skin ${link<300?'reused':'compiled'} (${link} ms)`
  win.setTitle('Humanoit | '+line)
  appendFileSync(join(fileURLToPath(new URL('./',import.meta.url)),'launch-times.log'),new Date().toISOString()+' | '+line+' | '+userData+'\n')
}
