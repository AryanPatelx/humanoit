import assert from 'node:assert/strict'
import {once} from 'node:events'
import {createServer} from 'node:net'
import test from 'node:test'
import {Client} from '@modelcontextprotocol/sdk/client/index.js'
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js'
import {WebSocket} from 'ws'
import {createBridge} from '../../mcp/bridge.mjs'
import {discovery} from '../../mcp/discovery.mjs'
import {commands,endpoint,sign} from '../../src/automation/protocol.js'

const origin='http://localhost:5848'
const payload=tools=>({version:1,tools,guides:{wizard:'Current editor instructions'},hairBrief:'Current prompt'})
test('untrusted catalog shapes cannot replace pairing or change bundled validators',()=>{
  const catalog=discovery(()=>{})
  const tools=catalog.tools
  for(const name of ['humanoit_pair','humanoit_editor_catalog','constructor','../file']){
    assert.equal(catalog.accept(payload([{...tools[0],name}])),undefined)
  }
  assert.equal(catalog.accept(payload([tools[0],tools[0]])),undefined)
  assert.equal(catalog.guides,undefined)
  const matched=catalog.accept(JSON.parse(JSON.stringify(payload(tools))))
  for(const [name,tool] of matched)assert.equal(tool,commands[name])
})

test('an authenticated tab can add a tool and revise a guide without replacing the bridge',async t=>{
  const server=createServer().listen(0,'127.0.0.1')
  await once(server,'listening')
  const port=server.address().port
  await new Promise(resolve=>server.close(resolve))
  const {promise:loaded,resolve}=Promise.withResolvers()
  const catalog=discovery(resolve)
  const bridge=createBridge(origin,port,catalog)
  t.after(()=>bridge.close())
  const code=crypto.randomUUID(),nonce=crypto.randomUUID()
  const paired=bridge.pair(code)
  const socket=new WebSocket('ws://127.0.0.1:'+port+endpoint,{origin})
  await once(socket,'open')
  socket.send(JSON.stringify({nonce}))
  const [challenge]=await once(socket,'message')
  assert.equal(JSON.parse(challenge).signature,await sign(code,nonce,'bridge'))
  const next=once(socket,'message')
  socket.send(JSON.stringify({signature:await sign(code,nonce,'editor')}))
  await paired
  const request=JSON.parse((await next)[0])
  assert.equal(request.name,'humanoit_editor_catalog')
  const name='humanoit_new_editor_action'
  const tool={...catalog.tools[0],name,inputSchema:{type:'object'},outputSchema:{type:'object'}}
  assert.throws(()=>bridge.call(name,{}),/Unknown/)
  socket.send(JSON.stringify({id:request.id,result:payload([tool])}))
  await loaded
  assert.equal(catalog.guides.wizard,'Current editor instructions')
  assert.throws(()=>bridge.call('humanoit_capture',{}),/Unknown/)
  const call=bridge.call(name,{count:2})
  const packet=JSON.parse((await once(socket,'message'))[0])
  assert.deepEqual(packet,{id:packet.id,name,args:{count:2},api:2})
  socket.send(JSON.stringify({id:packet.id,result:{ok:true}}))
  assert.deepEqual(await call,{ok:true})
  bridge.close()
  assert.equal(catalog.guides,undefined)
  assert.ok(!catalog.tools.some(t=>t.name===name))
})

test('offline MCP routes creator decisions to the shared fitting guide',async t=>{
  const client=new Client({name:'fitting-discovery-test',version:'1'})
  t.after(()=>client.close())
  await client.connect(new StdioClientTransport({command:process.execPath,args:['mcp/server.mjs','http://127.0.0.1:6196']}))
  const uri='humanoit://fitting'
  const {tools}=await client.listTools()
  assert.match(client.getInstructions(),/humanoit:\/\/fitting.*smallest missing view or part proxy/)
  for(const name of ['humanoit_inspect','humanoit_fit_mesh']){
    assert.ok(tools.find(tool=>tool.name===name).description.includes(uri))
  }
  assert.ok((await client.listResources()).resources.some(resource=>resource.uri===uri))
  const {contents}=await client.readResource({uri})
  assert.match(contents[0].text,/regional residuals/)
  assert.match(contents[0].text,/Stylized face.*neutral left profile/)
  assert.match(contents[0].text,/Realistic turntable.*missing neutral three-quarter.*calibrated camera.*head proxy/)
})
