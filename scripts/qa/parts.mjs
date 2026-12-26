import {chromium} from 'playwright-core'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {writeGlb} from '../../src/rig/sparse.js'
import assert from 'node:assert/strict'
import {Client} from '@modelcontextprotocol/sdk/client/index.js'
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js'
import {inspectParts} from '../fit/part-source.js'
import {resolve} from 'node:path'

// Original rectangles in the head joint's rest frame. Swap changes both shape and color.
function fixture(green){
  const points=[]
  function quad(x,y,w,h){
    for(const [u,v] of [[0,0],[1,0],[1,1],[0,0],[1,1],[0,1]])points.push(x+w*u,y+h*v,.16)
  }
  quad(-.08,.125,.16,.018)
  quad(-.01,.035,.02,.08)
  quad(green?-.038:-.028,.08,green?.076:.056,.016)
  quad(.07,-.015,.024,.14)
  const bin=new Uint8Array(new Float32Array(points).buffer)
  const nodes=['Headpiece','Cross','Hair'].map((name,mesh)=>({name,mesh}))
  const materials=[[0,0,1,1],green?[0,1,0,1]:[1,0,0,1],[.3,.1,.04,1]].map(baseColorFactor=>({pbrMetallicRoughness:{baseColorFactor}}))
  const meshes=nodes.map(({mesh})=>({primitives:[{attributes:{POSITION:mesh},material:mesh}]}))
  const accessors=[0,6,18].map((start,i)=>({bufferView:0,byteOffset:start*12,type:'VEC3',componentType:5126,
    count:i===1?12:6,min:[-.08,-.015,.16],max:[.094,.143,.16]}))
  const byteLength=bin.length
  return writeGlb({asset:{version:'2.0'},scene:0,scenes:[{nodes:[0,1,2]}],nodes,meshes,materials,
    accessors,buffers:[{byteLength}],bufferViews:[{buffer:0,byteLength}]},bin)
}

const origin=new URL(process.env.HUMANOIT_URL||'http://127.0.0.1:5848').origin
assert.ok(/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin))
const home=await mkdtemp(resolve(tmpdir(),'humanoit-parts-'))
const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL||'chrome'})
const page=await browser.newPage({viewport:{width:1280,height:832},reducedMotion:'reduce'})
const client=new Client({name:'part-test',version:'1.0.0'})
const click=name=>page.getByRole('button',{name,exact:true}).first().click()
page.setDefaultTimeout(40000)
page.on('pageerror',e=>console.log(e.message.slice(0,200)))
page.on('console',m=>{if(m.type()==='error')console.log(m.text().slice(0,130))})
const shot=name=>page.screenshot({path:'output/qa/parts/'+name+'.png'})
try{
  await page.route('**/companion/ports.mjs*',r=>r.fulfill({contentType:'application/javascript',body:'export const mcpPorts=[25867]'}))
  await page.goto(origin+'/?qa=1&motion=off&preset=asian&pose=asianFitted&tab=Style&tool=Clothing',{waitUntil:'domcontentloaded'})
  await page.waitForFunction(()=>document.documentElement.dataset.ready==='true'&&!window.humanoit?.loading,null,{timeout:160000})
  await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{value:{writeText:async s=>window.pairLine=s}}))
  await click('Settings')
  await click('AI assistant (MCP)')
  await page.getByText('Allow editor control',{exact:true}).click()
  await click('Enable MCP')
  await click('Copy instructions')
  await page.waitForFunction(()=>window.pairLine?.includes('with code '))
  const pairing=await page.evaluate(()=>{
   const [,code]=window.pairLine.match(/with code ([a-f0-9-]+)(?: and port (\d+))?/)
   return {code,port:25867}
  })
  await client.connect(new StdioClientTransport({command:process.execPath,args:[resolve('mcp/server.mjs'),origin],env:{LOCALAPPDATA:home,HOME:home,USERPROFILE:home,XDG_CONFIG_HOME:home}}))
  async function run(name,args={}){
   const r=await client.callTool({name:'humanoit_'+name,arguments:args})
   assert(!r.isError,r.content[0].text)
   return r.structuredContent
  }
  await run('pair',pairing)
  await page.waitForFunction(()=>document.body.innerText.includes('Connected'))
  await click('Cancel')
  const {tools}=await client.listTools()
  assert(tools.find(t=>t.name==='humanoit_import_garment').inputSchema.properties.replaceId)
  assert(tools.some(t=>t.name==='humanoit_restore_part'))
  const parts=await inspectParts(fixture(false)),green=(await inspectParts(fixture(true)))[1]
  let {version}=await run('list_outfit')
  const packet=p=>JSON.stringify(p.packet('head',p.node))
  async function send(p,replaceId){
   const data=Buffer.from(packet(p)).toString('base64')
   const r=await run('import_garment',{version,format:'garment.json',replaceId,chunk:{data,offset:0,final:true}})
   version=r.version
   return r.added||r.id
  }
  const ids=[]
  for(const p of parts)ids.push(await send(p))
  const id=ids[1]
  async function adjust(changes){
   const r=await run('adjust_garment',{id,version,...changes})
   version=r.version
  }
  await adjust({label:'Emblem',select:true,visible:false})
  await adjust({visible:true})
  await page.waitForTimeout(600)
  await shot('before')
  const current=()=>page.evaluate(()=>JSON.parse(JSON.stringify(humanoit.s.wardrobe)))
  const original=await current()
  assert.equal(original.selected,id)
  const fresh=await run('list_outfit')
  assert.ok(fresh.layers.find(p=>p.id===id&&p.selected&&p.anchor==='head'&&!p.label))
  const start=performance.now()
  for(let i=0;i<9;i++)assert.equal(await send(i%2?parts[1]:green,id),id)
  console.log('9 swaps ms',performance.now()-start)
  await page.waitForTimeout(700)
  await shot('after')
  const result=await current()
  assert.deepEqual(original.items.filter(p=>p.id!==id),result.items.filter(p=>p.id!==id))
  assert.notDeepEqual(original.items.find(p=>p.id===id).geometry.parts[0].positions,result.items.find(p=>p.id===id).geometry.parts[0].positions)
  assert.equal(result.items.find(p=>p.id===id).regions.whole.material.color,'#00ff00')
  version=(await run('restore_part',{id,version})).version
  assert.deepEqual(await current(),original)
  console.log('MCP restore exact')
  await send(green,id)
  await page.keyboard.press('Control+z')
  await page.waitForFunction(()=>!humanoit.loading&&humanoit.s.wardrobe.items.some(p=>p.name==="Emblem"&&p.regions.whole.material.color==="#ff0000"))
  assert.deepEqual(await current(),original)
  console.log('undo ok')
  await page.locator('.garment-pick').filter({hasText:'Hair'}).click()
  await page.locator('.garment-pick').filter({hasText:'Emblem'}).click()
  await page.locator('.garment-inspector').getByRole('button',{name:'Import',exact:true}).click()
  const chooser=page.waitForEvent('filechooser')
  await click('Replace selected mesh')
  await (await chooser).setFiles({name:'green.garment.json',mimeType:'application/json',buffer:Buffer.from(packet(green))})
  await page.waitForFunction(()=>humanoit.s.wardrobe.items.some(p=>p.name==='Emblem'&&p.regions.whole.material.color==='#00ff00'))
  assert.deepEqual(await current(),result)
  const restored=await page.evaluate(async()=>{
   const {bundle,readProject}=await import('/src/app/storage.js')
   const bytes=await bundle(humanoit.s)
   return JSON.parse(JSON.stringify((await readProject(bytes,humanoit.library)).wardrobe))
  })
  assert.deepEqual(restored,result)
  console.log('reopen ok')
}finally{
  await client.close()
  await browser.close()
  await rm(home,{recursive:true,force:true})
}
