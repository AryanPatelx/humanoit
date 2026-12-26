import {chromium} from 'playwright-core'
import {mkdtemp,rm,readdir,stat} from 'node:fs/promises'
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

// Optional private QA server. Only this server can be granted file access.
const home=await mkdtemp(resolve(tmpdir(),'humanoit-parts-'))
const disk=process.env.PARTS_DISK_TEST==='1'
let server
if(disk){
  assert.ok(process.env.HUMANOIT_HOME,'Set HUMANOIT_HOME for the installed petite runtime.')
  const {createServer}=await import('vite')
  const {projectMiddleware}=await import('../../services/projects.mjs')
  const projects=projectMiddleware(resolve(home,'projects'))
  server=await createServer({mode:'petite',cacheDir:'node_modules/.vite-parts-qa',plugins:[{
    name:'parts-qa-projects',enforce:'pre',
    configureServer(s){s.middlewares.use('/api/humanoit/projects',projects)}
  }],server:{host:'127.0.0.1',port:5976,strictPort:true}})
  await server.listen()
}
const origin=server?'http://127.0.0.1:5976':new URL(process.env.HUMANOIT_URL||'http://127.0.0.1:5848').origin
assert.ok(/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin))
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
  assert(!tools.find(t=>t.name==='humanoit_import_garment').inputSchema.properties.replaceId)
  assert(!tools.find(t=>t.name==='humanoit_adjust_garment').inputSchema.properties.label)
  for(const name of ['list_parts','edit_part','replace_part'])assert(tools.some(t=>t.name==='humanoit_'+name))
  assert(tools.some(t=>t.name==='humanoit_restore_part'))
  const parts=await inspectParts(fixture(false)),green=(await inspectParts(fixture(true)))[1]
  let {version}=await run('list_outfit')
  const packet=p=>JSON.stringify(p.packet('head',p.node))
  async function send(p,replaceId){
   const data=Buffer.from(packet(p)).toString('base64')
   const chunk={data,offset:0,final:true}
   const r=replaceId?await run('replace_part',{id:replaceId,version,chunk}):
    await run('import_garment',{version,format:'garment.json',chunk})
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
  version=(await run('edit_part',{id,version,label:'Emblem',select:true})).version
  await adjust({visible:false})
  await adjust({visible:true})
  await page.waitForTimeout(600)
  await shot('before')
  const current=()=>page.evaluate(()=>JSON.parse(JSON.stringify(humanoit.s.wardrobe)))
  const original=await current()
  assert.equal(original.selected,id)
  const ordinary=(await run('list_outfit')).layers.find(p=>p.id===id)
  assert(!('selected' in ordinary||'label' in ordinary||'anchor' in ordinary))
  const fresh=await run('list_parts')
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
  await assert.rejects(run('restore_part',{id:ids[0],version}),/No matching replacement/)
  await assert.rejects(run('restore_part',{id,version:fresh.version}),/Outfit changed/)
  assert.deepEqual(await current(),result)
  version=(await run('restore_part',{id,version})).version
  assert.deepEqual(await current(),original)
  await assert.rejects(run('restore_part',{id,version}),/No matching replacement/)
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
  console.log('archive round trip ok')
  if(disk){
    await assert.rejects(run('list_projects'),/allow project files/)
    await click('Settings')
    await click('AI assistant (MCP)')
    page.once('dialog',dialog=>dialog.message().startsWith('Allow the connected assistant to list, open and save projects')?dialog.accept():dialog.dismiss())
    await page.getByText('Allow project files',{exact:true}).click()
    assert.ok(await page.getByRole('checkbox',{name:'Allow project files'}).isChecked())
    await click('Cancel')
    assert.deepEqual((await run('list_projects')).files,[])
    const fresh=await run('list_parts')
    assert(!('label' in (await run('list_outfit')).layers.find(p=>p.id===id)))
    assert.equal(fresh.layers.find(p=>p.id===id).label,'Emblem')
    console.log('granted access in temporary directory')
    const {file}=await run('save_project',{name:'Parts QA'})
    assert.equal(file,'Parts QA.humanoit')
    // A checkpoint has no open tab, so opening it must read real project bytes.
    const copy=await run('save_project',{expectedFile:file,mode:'checkpoint',name:'Parts Checkpoint'})
    assert.equal(copy.file,'Parts Checkpoint.humanoit')
    assert.deepEqual((await readdir(resolve(home,'projects'))).sort(),[copy.file,file])
    const bytes=(await stat(resolve(home,'projects',copy.file))).size
    assert.ok(bytes>0)
    version=(await run('list_outfit')).version
    await adjust({visible:false})
    const read=page.waitForResponse(r=>r.request().method()==='GET'&&new URL(r.url()).searchParams.get('file')===copy.file&&r.headers()['content-type']==='application/octet-stream')
    assert.equal((await run('open_project',{name:copy.file})).file,copy.file)
    assert.equal((await read).status(),200)
    assert.deepEqual(await current(),result)
    const opened=await run('list_parts')
    assert.ok(opened.layers.find(p=>p.id===id&&p.label==='Emblem'&&p.visible&&p.selected&&p.anchor==='head'))
    console.log('MCP disk save, checkpoint and reopen ok',bytes,'bytes')
    const motion=await page.evaluate(async id=>{
      const {body,stage,motion}=humanoit
      const index=body.jointNames.indexOf('head')*3
      const samples=[]
      const check=await motion.reviewGarments([0,1.4,3.6],()=>{},()=>{
        const frame=stage.model
        const mesh=frame.preview.group.children.find(m=>m.userData.previewGarmentId===id)
        const p=mesh?.geometry.attributes.position.array
        if(!p?.length||!p.every(Number.isFinite))throw Error('Missing animated part geometry')
        const joint=frame.joints.slice(index,index+3)
        const distances=[]
        for(let i=0;i<p.length;i+=3)distances.push(1000*Math.hypot(p[i]-joint[0],p[i+1]-joint[1],p[i+2]-joint[2]))
        samples.push({joint:[...joint],distances})
      })
      return {check,samples}
    },id)
    assert.ok(motion.check?.routine)
    assert.equal(motion.samples.length,3)
    assert.notDeepEqual(motion.samples[0].joint,motion.samples[1].joint)
    const baseline=motion.samples[0].distances
    const drift=Math.max(...motion.samples.flatMap(s=>s.distances.map((n,i)=>Math.abs(n-baseline[i]))))
    assert.ok(drift<.01,'Rigid distances to head joint changed more than 0.01 mm')
    assert.deepEqual(await current(),result)
    console.log('3 decoded frames',motion.check.routine,'max radial drift mm',drift)
  }
}finally{
  await client.close()
  await browser.close()
  await server?.close()
  await rm(home,{recursive:true,force:true})
}
