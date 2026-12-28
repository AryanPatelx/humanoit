// node desktop/measure.mjs <arm> <dataFolder> [edge] : one launch in the app, or in Edge with its own server. Prints ready, first camera response and skin link times in ms from process start.
import {createRequire} from 'node:module'
import {appendFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {_electron,chromium} from 'playwright-core'
import {spawn,execFileSync} from 'node:child_process'
import {createInterface} from 'node:readline'

const [arm,data,browser]=process.argv.slice(2)
if(!arm||!data)throw Error('usage: node desktop/measure.mjs <arm> <dataFolder>')
const here=fileURLToPath(new URL('./',import.meta.url))
function init(){
  const w=window.ab={links:[],ready:0,picture:0},g=WebGL2RenderingContext.prototype,src=new WeakMap(),kind=new WeakMap()
  const ss=g.shaderSource,as=g.attachShader,lp=g.linkProgram,gp=g.getProgramParameter
  g.shaderSource=function(s,t){src.set(s,t);return ss.call(this,s,t)}
  g.attachShader=function(p,s){const t=src.get(s)||'';if(t.includes('void footSkin('))kind.set(p,true);return as.call(this,p,s)}
  g.linkProgram=function(p){const t=performance.now();lp.call(this,p);if(!kind.has(p))return
    const e={ms:null,done:0};w.links.push(e);const poll=()=>gp.call(this,p,0x91B1)?(e.done=performance.now(),e.ms=Math.round(e.done-t)):setTimeout(poll,20);poll()}
  for(const m of ['drawElements','drawArrays']){const f=g[m];g[m]=function(...a){const r=f.apply(this,a);if(this.canvas.closest?.('#view')){w.picture||=performance.now();if(w.input&&!w.responded)requestAnimationFrame(()=>w.responded??=performance.now())}return r}}
  addEventListener('pointermove',e=>{if(e.altKey&&e.buttons===1)w.input??=performance.now()},true)
}
const start=Date.now(),since=()=>Date.now()-start
let app,server,page
try{
  if(browser==='edge'){
    server=spawn('node',['scripts/start-editor.mjs','--preview','--port','5872'],{cwd:here+'..',windowsHide:true,stdio:['ignore','pipe','inherit']})
    await new Promise((ok,fail)=>{createInterface({input:server.stdout}).on('line',l=>{if(l.startsWith('Humanoit Editor at '))ok()});server.once('exit',c=>fail(Error('server exited '+c)))})
    app=await chromium.launchPersistentContext(data,{channel:'msedge',headless:false,viewport:{width:1440,height:980}})
    await app.addInitScript(init)
    page=app.pages()[0]??await app.newPage()
    await page.goto('http://127.0.0.1:5872/editor?engine=epic',{timeout:180000})
  }else{
    app=await _electron.launch({executablePath:createRequire(here+'package.json')('electron'),args:[here+'main.mjs'],env:{...process.env,HUMANOIT_DESKTOP_DATA:data}})
    await app.context().addInitScript(init)
    page=await app.firstWindow()
  }
  await page.waitForFunction(()=>document.documentElement.dataset.ready==='true',null,{timeout:180000})
  const ready=since(),box=await page.locator('#view canvas').first().boundingBox(),x=box.x+box.width*.5,y=box.y+box.height*.55
  await page.mouse.move(x,y);await page.keyboard.down('Alt');await page.mouse.down();await page.mouse.move(x+35,y,{steps:3});await page.mouse.up();await page.keyboard.up('Alt')
  await page.waitForFunction(()=>window.ab.responded,null,{timeout:180000})
  const camera=since()
  await page.waitForFunction(()=>window.ab.links.every(e=>e.ms!==null),null,{timeout:180000,polling:200})
  await page.waitForTimeout(3000)
  await page.screenshot({path:here+'data/'+arm+'.png'})
  const title=browser?null:await app.evaluate(({BrowserWindow})=>new Promise(r=>{const w=BrowserWindow.getAllWindows()[0],t=setInterval(()=>{if(w.getTitle().startsWith('Humanoit |')){clearInterval(t);r(w.getTitle())}},200)}))
  const row={arm,where:browser??'app',shownByApp:title,ready,camera,...await page.evaluate(start=>{const at=t=>Math.round(performance.timeOrigin+t-start);return {page:at(performance.getEntriesByType('navigation')[0].domContentLoadedEventEnd),assets:at(Math.max(0,...performance.getEntriesByType('resource').filter(e=>e.name.includes('/character/')).map(e=>e.responseEnd))),picture:at(window.ab.picture)}},start),full:await page.evaluate(start=>Math.round(performance.timeOrigin+Math.max(...window.ab.links.map(e=>e.done))-start),start),links:await page.evaluate(()=>window.ab.links.map(e=>e.ms))}
  console.log(JSON.stringify(row));appendFileSync(here+'results.jsonl',JSON.stringify(row)+'\n')
}finally{await app?.close();if(server){server.kill();await new Promise(r=>server.exitCode!==null||server.once('exit',r))}}
