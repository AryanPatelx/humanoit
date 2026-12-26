// Disposable, local development editor only. Never attach to an existing tab.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,resolve,sep} from 'node:path'
import {fileURLToPath} from 'node:url'
import {chromium} from 'playwright-core'
import {createServer} from 'vite'
import {Client} from '@modelcontextprotocol/sdk/client/index.js'
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js'
import {manifest,compare} from './trial-plan.mjs'

const [recipe,folder,source,flag,number]=process.argv.slice(2)
assert(flag==='--port'&&/^\d{4,5}$/.test(number),'Usage: node scripts/trial.mjs recipe.json new-folder copy.humanoit|fixture --port 5895')
const config=manifest.parse(JSON.parse(await readFile(recipe,'utf8')))
const digest=bytes=>createHash('sha256').update(bytes).digest('hex')
const fixture=source==='fixture'
const bytes=fixture?null:await readFile(source)
assert.equal(config.base,fixture?'fixture':digest(bytes),'Stale source')
const out=resolve(folder)
assert(!out.toLowerCase().startsWith(process.cwd().toLowerCase()+sep),'Keep trial evidence outside source')
await mkdir(out)
const home=await mkdtemp(join(tmpdir(),'humanoit-trial-'))
process.env.HUMANOIT_PROJECTS=join(home,'Projects')
const createClient=()=>new Client({name:'character-trial',version:'1.0.0'})
let client,browser,server,calls=0
const start=performance.now()
try{
  await mkdir(process.env.HUMANOIT_PROJECTS)
  server=await createServer({mode:'petite',server:{port:Number(number),strictPort:true,host:'127.0.0.1'}})
  await server.listen()
  const origin='http://127.0.0.1:'+number
  browser=await chromium.launch({channel:process.env.TRIAL_BROWSER||'msedge',args:['--enable-unsafe-swiftshader']})
  const page=await browser.newPage({viewport:{width:960,height:720},reducedMotion:'reduce',serviceWorkers:'block'})
  await page.route('**/*',route=>{
    const request=route.request()
    return new URL(request.url()).origin===origin&&request.method()==='GET'?route.continue():route.abort()
  })
  await page.goto(origin+'/editor?qa=1&preset=asian&motion=off',{timeout:120000})
  await page.waitForFunction(()=>window.humanoit&&!humanoit.loading,null,{timeout:120000})
  const project=await page.evaluateHandle(async encoded=>{
    if(encoded)return Uint8Array.from(atob(encoded),c=>c.charCodeAt(0))
    const {bundle}=await import('/src/app/storage.js')
    return bundle(humanoit.snapshot())
  },bytes?.toString('base64'))
  async function reopen(){
    return page.evaluate(async data=>{
      const {readProject}=await import('/src/app/storage.js')
      const state=await readProject(data.slice(),humanoit.library)
      // setup() assigns a random history ID to older documents on each open.
      // Allocate once for this private session, preserving any supplied ID.
      state.hairHistoryId??=(window.trialHistory??=crypto.randomUUID())
      if(!await humanoit.replace(state,{newProject:true}))throw Error('Project refused')
      const stateCopy=humanoit.snapshot(),{head}=stateCopy
      if(Object.keys(head.rawExpression??{}).length)throw Error('Clear raw expression overrides on a copy first')
      const first=window.trialOriginal??=stateCopy
      const changed=Object.keys({...first,...stateCopy}).filter(k=>JSON.stringify(first[k])!==JSON.stringify(stateCopy[k]))
      if(changed.length)throw Error('Reopen mismatch: '+changed.join(', '))
    },project)
  }
  await reopen()
  const script=fileURLToPath(new URL('../mcp/server.mjs',import.meta.url))
  async function connect(){
    client=createClient()
    await client.connect(new StdioClientTransport({command:process.execPath,args:[script,origin],
      env:{HOME:home,USERPROFILE:home,LOCALAPPDATA:home,XDG_CONFIG_HOME:home}}))
    const port=Number(process.env.HUMANOIT_MCP_PORT||25867)
    assert([15867,25867].includes(port))
    const code=await page.evaluate(async port=>{
      humanoit.assistant.enable(true,{port})
      return (await humanoit.assistant.pairingLine()).match(/with code ([a-f0-9-]+)/)[1]
    },port)
    await call('pair',{code,port})
    assert.equal((await call('inspect')).access,'control')
    await assert.rejects(call('capture'),/allow viewport captures/i)
    await page.evaluate(files=>{
      humanoit.assistant.setPermission('capture',true)
      if(files)humanoit.assistant.setPermission('files',true)
    },!!(config.hair||config.guides))
  }
  async function call(name,args={},image){
    calls++
    const reply=await client.callTool({name:'humanoit_'+name,arguments:args})
    if(reply.isError)throw Error(name+': '+reply.content[0].text)
    if(image){
      const png=reply.content.find(c=>c.type==='image')
      assert.equal(png?.mimeType,'image/png')
      await writeFile(join(out,image+'.png'),Buffer.from(png.data,'base64'),{flag:'wx'})
    }
    return reply.structuredContent
  }
  await connect()
  console.log('Paired disposable editor')
  if(fixture){
    const id='face.jawWidth'
    const value=async()=> (await call('list_controls',{ids:[id]})).controls[0].value
    const snapshot=()=>page.evaluate(()=>JSON.stringify(humanoit.snapshot()))
    const expected=await value(),initial=await snapshot()
    await page.evaluate(()=>{
      const dialog=document.createElement('dialog')
      dialog.id='trial-busy'
      document.body.append(dialog)
      dialog.showModal()
    })
    await assert.rejects(call('set_controls',{changes:[{id,expected,value:1}]}),/open dialog/i)
    await page.evaluate(()=>document.getElementById('trial-busy').remove())
    await assert.rejects(call('set_controls',{changes:[{id,expected:expected+1,value:1}]}),/Slider changed/)
    await assert.rejects(call('set_controls',{changes:[{id,expected,value:999}]}),/range/)
    assert.equal(await value(),expected)
    assert.equal(await snapshot()===initial,true,'Rejected edits changed the fixture')
  }
  const ready=performance.now(),setupCalls=calls
  const frames=new Map()
  async function frame(label,angle,focus,shot){
    const view=await page.evaluate(({saved,angle,focus,shot})=>{
      const {view,s}=humanoit
      const lights=Object.entries(s.look).filter(([k])=>/^(light|key|fill|ambient|rim|edge|exposure)/.test(k))
      const key=JSON.stringify([lights,s.head.expression,s.head.rawExpression])
      const states=window.trialStates??=new Map()
      if(!states.has(shot))states.set(shot,key)
      else if(states.get(shot)!==key)throw Error('Lighting or expression drift')
      if(!saved)view.focus(focus,angle,false)
      const pose=saved||view.save()
      view.restore(pose)
      return pose
    },{saved:frames.get(label),angle,focus,shot})
    frames.set(label,view)
  }
  const geometry=label=>page.evaluate(async label=>{
    const {projectedAreas}=await import('/src/precision/solve/expression-sweep.js')
    const points=humanoit.model.head.anchor
    const samples=window.trialSamples??=new Map()
    if(!samples.has(label)){samples.set(label,points.slice());return}
    const base=samples.get(label)
    const {measured,low,reversed,min}=projectedAreas(humanoit.body.triangles,base,points)
    return {measured,low,reversed,min,...(label==='rest'&&{regions:regional(base,points)})}
    function regional(a,b){
      const ys=a.filter((_,i)=>i%3===1),bottom=Math.min(...ys),span=Math.max(...ys)-bottom
      const bands=['lower','middle','upper'].map(band=>({band,n:0,sum:0,maxMm:0}))
      for(let i=0;i<a.length;i+=3){
        const row=bands[Math.min(2,Math.floor(3*(a[i+1]-bottom)/span))]
        const mm=1000*Math.hypot(a[i]-b[i],a[i+1]-b[i+1],a[i+2]-b[i+2])
        row.n++;row.sum+=mm;row.maxMm=Math.max(row.maxMm,mm)
      }
      return bands.map(({sum,...row})=>({...row,meanMm:sum/row.n}))
    }
  },label)
  const reset=async(reconnect=false)=>{
    await page.evaluate(()=>humanoit.assistant.disable())
    await client.close()
    await reopen()
    if(reconnect)await connect()
  }
  const report=await compare(config,{call,frame,geometry,reset})
  if(bytes)assert.equal(digest(await readFile(source)),config.base,'Source changed during trial')
  const result={recipe:config,...report,calls,comparisonCalls:calls-setupCalls,comparisonMs:Math.round(performance.now()-ready),
    totalMs:Math.round(performance.now()-start),reset:true}
  await writeFile(join(out,'report.json'),JSON.stringify(result,null,2))
  console.log('Review',out,result.comparisonMs,'ms',result.comparisonCalls,'comparison calls',calls,'total calls')
}finally{
  await browser?.close()
  await client?.close()
  await server?.close()
  await rm(home,{recursive:true,force:true})
}
