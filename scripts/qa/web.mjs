// Use only an isolated, local static preview. Substitute OPFS directories
// for the native picker so no test opens or writes the user's Projects.
import {
  announce,
  browserChannel,
  inspectAccess,
  pairedClient,
  refused,
  resumeAssistant,
  startCompanion,
  stopCompanions,
  withCharacterFiles
} from './shipped-companion.mts'
import {exerciseAssistant} from './mcp.mjs'
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {localEditor} from '../start-editor.mjs'
import {packageRoutes} from '../../services/package-catalog.mjs'
import {once} from 'node:events'

const server = await withCharacterFiles(localEditor)
server.listen(0,'127.0.0.1')
await once(server,'listening')
const origin='http://127.0.0.1:'+server.address().port
const local='http://127.0.0.1:5868'
const network=[],companionRequests=[]
let requested=false,approved=false,disconnecting=false,popups=0

server.on('request',req=>{
  if(req.method==='HEAD'&&requested&&req.url.startsWith('/companion/'))return
  if(req.method!=='GET'||/^\/(api|head|dna|epic|presets|posing|motion)\//.test(req.url))network.push(req.url)
})
const out='output/playwright/web/'
const browser = await chromium.launch({channel: browserChannel})
const page = await browser.newPage({viewport: {height: 900, width: 1440}})
page.setDefaultTimeout(15000)
const errors=[],unexpected=[]
page.on('pageerror',e=>{errors.push(e.message);console.error(e)})
page.on('popup',()=>{popups++})
page.on('console',m=>{if(m.type()==='error')console.log(m.text().slice(0,180))})
page.context().on('request',r=>{
  const url=new URL(r.url())
  if(url.protocol==='http:'||url.protocol==='https:'){
    if(url.origin===local){
      const session=requested&&['/connect','/v1/approve','/v1/status'].includes(url.pathname)
      const read=requested&&approved&&r.method()==='GET'&&
        (url.pathname==='/api/forma-hair/status'||packageRoutes.get(url.pathname)?.includes('GET'))
      const revoke=disconnecting&&url.pathname==='/v1/disconnect'&&r.method()==='POST'
      if(session||read||revoke)companionRequests.push(url.pathname)
      else unexpected.push(r.method()+' '+url.pathname)
    }else if(url.origin!==origin||r.method()!=='GET')unexpected.push(url.pathname)
    if(url.pathname.startsWith('/companion/')&&!requested)unexpected.push(url.pathname)
  }
})
page.on('response',r=>{
  const url=new URL(r.url())
  if(url.origin===origin&&/^\/(api|head|dna|epic|presets|posing)\//.test(url.pathname)&&!r.fromServiceWorker())unexpected.push(url.pathname)
})
const click=name=>page.getByRole('button',{name,exact:true}).click()
// The first load in a fresh browser profile is slow (#100).
const firstLoadMs = 90_000
async function ready(){
  await page.waitForSelector('html[data-ready=true]', {timeout: firstLoadMs})
  assert.equal(await page.evaluate(()=>window.startupLeak),undefined)
  assert.equal(await page.locator('#loading, #app[inert]').count(),0)
  assert.equal(await page.locator('.pg-nav-gizmo .pg-nav-axis[transform]').count(),6)
}
const setup=page.getByRole('dialog',{name:'Humanoit Companion'})
const launcher=page.getByRole('dialog',{name:'Project launcher'})
const settings=page.locator('dialog.settings-window')
const remember=settings.getByRole('checkbox',{name:'Remember this connection'})
const connect = settings.getByRole('button', {exact: true, name: 'Connect'})
const count=path=>companionRequests.filter(item=>item===path).length
const checkApproval = () => {
  assert.equal(count('/connect'),1)
  assert.equal(count('/v1/approve'),1)
  assert.equal(count('/v1/disconnect'),0)
  assert.equal(popups,1)
  assert.deepEqual(unexpected,[])
}
async function connectWorkspace(){
  await setup.getByText('Companion is running').waitFor()
  assert(await setup.getByRole('checkbox',{name:'Remember this connection'}).isChecked())
  const popup=page.waitForEvent('popup')
  await setup.getByRole('button',{name:'Connect',exact:true}).click()
  const approve=await popup
  await approve.getByText(origin,{exact:true}).waitFor()
  approved=true
  await approve.getByRole('button',{name:'Allow connection'}).click()
  await setup.waitFor({state:'hidden',timeout:45000})
  checkApproval()
}
try{
  await page.addInitScript(()=>{
    // Check painted frames between closing setup and the first usable viewport.
    requestAnimationFrame(function checkLoader(){
      if(document.documentElement.dataset.ready)return
      const app=document.querySelector('#app.pg-editor-shell')
      if(app&&!document.querySelector('dialog:modal')){
        const loader=document.querySelector('#loading')
        const bar=loader?.querySelector('progress')
        if(!loader?.contains(document.elementFromPoint(innerWidth-1,1))||
           getComputedStyle(loader).backgroundColor!=='rgb(28, 26, 24)'||
           !loader.querySelector('.brand')?.offsetHeight||!bar||bar.value>=bar.max||
           (app.querySelector('#view')&&!app.inert)){
          window.startupLeak='Incomplete editor exposed during '+(loader?.innerText||'startup')
          return
        }
      }
      requestAnimationFrame(checkLoader)
    })
    // Catch even a transient prompt during an otherwise successful reload.
    window.companionPrompted=false
    new MutationObserver(changes=>{
      if(changes.some(({target})=>target.matches('dialog[aria-label="Humanoit Companion"]')))
        window.companionPrompted=true
    }).observe(document,{subtree:true,attributes:true,attributeFilter:['open']})
    window.folderRequests=0
    window.showDirectoryPicker=async({id,mode})=>{
      window.folderRequests++
      if(id!=='humanoit-projects'||mode!=='readwrite')throw Error('Unexpected folder request')
      return (await navigator.storage.getDirectory()).getDirectoryHandle('Projects',{create:true})
    }
  })
  // Simulate a missing install without contacting any existing app.
  await page.route(local+'/**',route=>route.abort('connectionrefused'))
  await page.goto(origin)
  await launcher.getByRole('button',{name:'New Project'}).waitFor()
  await page.screenshot({path:out+'launcher.png'})
  assert.equal(await page.getByRole('button',{name:/^(Choose pack|Choose projects|Use Companion|Continue)$/}).count(),0)
  assert.equal(await page.evaluate(()=>window.companionPrompted),false)
  assert.equal(await page.evaluate(()=>window.folderRequests),0)
  assert.deepEqual(companionRequests,[])
  assert.deepEqual(unexpected,[])
  await click('New Project')
  await ready()
  assert.ok(!(await setup.isVisible()))
  requested = true
  await click('Settings')
  await click('Companion')
  await connect.click()
  await setup.waitFor()
  assert.equal(await setup.getByRole('link',{name:'Download ZIP'}).count(),0)
  const copy=setup.getByRole('button',{name:/^Copy (Terminal|PowerShell) command$/})
  const ai=setup.getByRole('button',{name:'Copy AI instructions',exact:true})
  const preview=setup.getByLabel('Install command')
  const installText=await preview.inputValue()
  const archive=installText.match(/'(https?:[^']+\/companion\/humanoit-companion-cli-[a-f0-9]{16}\.zip)'/)?.[1]
  assert.equal(new URL(archive).origin,origin)
  assert.match(installText,/curl/)
  const download=await page.request.head(archive)
  assert.equal(download.status(),200)
  assert.equal(download.headers()['content-type'],'application/zip')
  // Browsers may block clipboard access. The same text should be selected for manual copying.
  await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{value:{writeText(){throw Error('Denied')}}}))
  await copy.click()
  await setup.getByText(/Clipboard blocked/).waitFor()
  assert(await preview.isVisible())
  assert(await preview.evaluate(el=>document.activeElement===el&&el.selectionStart===0&&el.selectionEnd===el.value.length))
  await ai.click()
  const prompt=setup.getByLabel('AI instructions')
  assert(await prompt.evaluate(el=>document.activeElement===el&&el.selectionStart===0&&el.selectionEnd===el.value.length))
  assert((await prompt.inputValue()).includes(installText))
  await setup.getByText('Show AI instructions').click()
  await page.evaluate(()=>Object.defineProperty(navigator.clipboard,'writeText',{value:text=>{window.copied=text}}))
  await ai.click()
  await setup.getByText('Waiting for connection…').waitFor()
  assert.equal(await page.evaluate(()=>window.copied),await prompt.inputValue())
  assert.match(await setup.innerText(),/Paste into an AI assistant/)
  await copy.click()
  await setup.getByText('Copied',{exact:true}).waitFor()
  assert.equal(await page.evaluate(()=>window.copied),installText)
  assert.match(await setup.innerText(),/press Enter/)
  assert.equal(popups,0)
  await setup.screenshot({path:out+'companion-setup.png'})
  assert.equal(await setup.getByRole('heading', {name: /Companion is required/u}).isVisible(), false)
  await setup.getByRole('button', {exact: true, name: 'Cancel'}).waitFor()
  await page.keyboard.press('Escape')
  await setup.waitFor({state: 'hidden'})
  assert.equal(await page.evaluate(()=>window.folderRequests),0)
  assert.equal(popups,0)
  assert(!companionRequests.includes('/v1/approve'))
  // Reserve the real companion port before allowing browser connections.
  const shipped = await startCompanion(origin)
  await page.unroute(local+'/**')
  await connect.click()
  await connectWorkspace()
  assert.equal(await page.evaluate(()=>window.folderRequests),0)
  await page.screenshot({path:out+'studio.png'})
  assert(await remember.isChecked())
  await page.evaluate(()=>window.addEventListener('humanoit-projects-changed',()=>{window.folderChosen=true},{once:true}))
  await click('Choose Projects folder')
  await page.waitForFunction(()=>window.folderChosen)
  await click('Cancel')
  await settings.waitFor({state:'hidden'})
  await page.locator('.top-save').click()
  const save=page.getByRole('dialog',{name:'Save project as'})
  await save.getByLabel('File name').fill('Web check')
  await save.getByRole('button',{name:'Save',exact:true}).click()
  await save.waitFor({state:'hidden'})
  assert.equal(await page.evaluate(()=>window.folderRequests),1)
  const reloading=companionRequests.length
  await page.reload()
  await ready()
  assert.equal(companionRequests.length, reloading)
  assert.equal(await page.evaluate(()=>window.companionPrompted),false)
  assert.equal(await page.evaluate(()=>window.folderRequests),0)
  assert.equal(await page.locator('.pg-project-tab-name').first().textContent(),'Web check')
  // Exercise the real nested motion workers with the selected package reader.
  // Live playback can start even if the first baked frame never arrives.
  const dynamic=page.getByRole('button',{name:'Dynamic',exact:true})
  await dynamic.click()
  await page.locator('.dynamic-toggle[aria-busy="true"]').waitFor()
  await page.locator('.dynamic-toggle[aria-busy="false"]').waitFor({timeout:180000})
  assert.equal(await dynamic.getAttribute('aria-pressed'),'true','Dynamic stopped before finishing the bake')
  await dynamic.click()
  await click('Settings')
  await click('Companion')
  assert(await remember.isChecked())
  await connect.click()
  await page.getByText('Connected to this computer',{exact:true}).waitFor()
  checkApproval()
  await page.getByRole('heading',{name:'3D hair generation'}).waitFor()
  await click('Check this computer')
  await page.getByText('Unchecked',{exact:true}).first().waitFor({state:'hidden',timeout:50000})
  await page.locator('dialog.settings-window').screenshot({path:out+'companion-connected.png'})
  await click('Cancel')
  await exerciseAssistant(page, out, shipped.command, shipped.script)
  await click('AI assistant settings')
  await click('Disable MCP')
  await click('Enable MCP')
  await click('Copy instructions')
  await pairedClient(page)
  await click('Cancel')
  await settings.waitFor({state: 'hidden'})
  assert.equal(await inspectAccess(), 'control')
  await resumeAssistant()
  await click('AI assistant settings')
  await click('Disable MCP')
  await click('Cancel')
  await settings.waitFor({state: 'hidden'})
  assert.equal(await refused('humanoit_open_panel', {panel: 'Hair'}), true)
  await click('Settings')
  await click('Companion')
  disconnecting=true
  const disconnected=page.waitForResponse(r=>r.url()===local+'/v1/disconnect')
  await click('Disconnect')
  assert.equal((await disconnected).status(),204)
  approved=disconnecting=false
  assert.equal(count('/v1/disconnect'),1)
  await click('Cancel')
  await page.locator('.top-save').click()
  await page.getByText('Saved Web check.humanoit',{exact:true}).waitFor()
  // Simulate a competing native save. Conflict recovery must keep its bytes.
  await page.evaluate(async()=>{
    const projects=await (await navigator.storage.getDirectory()).getDirectoryHandle('Projects')
    const file=await projects.getFileHandle('Web check.humanoit')
    window.savedProject=await (await file.getFile()).arrayBuffer()
    const writer=await file.createWritable()
    await writer.write('other editor')
    await writer.close()
  })
  await page.locator('.top-save').click()
  await page.getByText(/project changed on disk/).waitFor()
  assert.equal(await page.evaluate(async()=>{
    const projects=await (await navigator.storage.getDirectory()).getDirectoryHandle('Projects')
    const file=await projects.getFileHandle('Web check.humanoit')
    const afterConflict=await (await file.getFile()).text()
    // Keep the next reload focused on the disconnected grant with a valid project.
    const writer=await file.createWritable()
    await writer.write(window.savedProject)
    await writer.close()
    return afterConflict
  }),'other editor')
  const silent = companionRequests.length
  await page.reload()
  await ready()
  await click('Settings')
  await click('Companion')
  await page.getByText('Disconnected', {exact: true}).waitFor()
  assert.equal(companionRequests.length, silent)
  assert.equal(count('/v1/approve'),1)
  assert.equal(popups,1)
  assert.equal(await page.evaluate(()=>window.folderRequests),0)
  assert.deepEqual(network,[])
  assert.deepEqual(errors,[])
  assert.deepEqual(unexpected,[])
  announce(
    'Launcher, optional setup, one approval, save, reload without Companion, remembered reconnect, MCP, MCP reconnect without a new code, Disable MCP, explicit disconnect, stale version protection and network isolation passed.'
  )
}catch(e){
  console.log((await page.locator('body').innerText()).slice(-680))
  await page.screenshot({path:out+'failed.png'})
  throw e
} finally {
  await browser.close()
  server.close()
  await stopCompanions()
}
