import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {Mesh,BoxGeometry,Group,MeshBasicMaterial} from 'three/webgpu'
import {framing} from './framing.js'
import {lifetime} from './lifetime.js'
import {photoStudio,showSnapshot} from '../src/app/photo-studio.js'
import {photoRoutes} from './server.mjs'
import {checkCamera,checkGLB} from './contract.js'

test('switching projects during lazy import or editing in place never starts export',async t=>{
  const events=new EventTarget()
  globalThis.window=events
  t.after(()=>{delete globalThis.window})
  const state={name:'first'},origin={}
  const ctx={s:state,origin,snapshot:()=>ctx.s,task:()=>assert.fail('stale request')}
  for(const change of [()=>{ctx.s={...state}},()=>{ctx.s=state;ctx.origin={}},()=>{ctx.origin=origin;state.name='edit'}]){
    const fingerprint=JSON.stringify(state)
    const pending=Promise.resolve().then(()=>photoStudio(ctx,state,origin,fingerprint))
    change()
    await pending
  }
})
for(const stage of ['renderer.init','parseAsync','setScene']){
  test('close before '+stage+' resolves releases late resources exactly once',async()=>{
    const owner=lifetime(),calls=[]
    owner.own(()=>calls.push('early'))
    const pending=Promise.resolve().then(()=>owner.own(()=>calls.push(stage)))
    owner.close()
    assert.equal(await pending,false)
    owner.close()
    assert.deepEqual(calls,['early',stage])
  })
}
test('exclude backdrop and floor, use material eye landmarks, reject empty scenes',()=>{
  const root=new Group()
  function add(name,size,y){
    const mesh=new Mesh(new BoxGeometry(...size),new MeshBasicMaterial({name}))
    mesh.position.y=y
    root.add(mesh)
  }
  add('set',[8,5,.01],2.5)
  add('floor',[8,.01,8],0)
  const ground=new Group()
  ground.name='Ground_Plane'
  ground.add(new Mesh(new BoxGeometry(50,1,50)))
  root.add(ground)
  assert.throws(()=>framing(root))
  add('skin',[.4,1.8,.25],.9)
  add('sclera',[.08,.01,.01],1.63)
  const {head,size}=framing(root)
  assert.ok(Math.abs(head.y-1.63)<.001&&Math.abs(size.y-1.8)<.001)
})
const view={position:[0,1,2],target:[0,1,0],size:512}
function binary(extra={}){
  const json=JSON.stringify({asset:{version:'2.0'},buffers:[{byteLength:4}],bufferViews:[{buffer:0,byteLength:4}],meshes:[{}],...extra})
  const end=20+Math.ceil(json.length/4)*4
  const b=Buffer.alloc(end+12,32)
  ;[0x46546c67,2,b.length,end-20,0x4e4f534a].forEach((n,i)=>b.writeUInt32LE(n,i*4))
  b.write(json,20)
  b.writeUInt32LE(4,end)
  b.writeUInt32LE(0x004e4942,end+4)
  return b
}
test('reject malformed, external and animated snapshots and arbitrary output settings',()=>{
  checkGLB(binary())
  for(const b of [binary().subarray(1),binary({images:[{uri:'file:///image.png'}]}),binary({animations:[{}]}),
    binary({bufferViews:[{buffer:0,byteLength:20}]})])assert.throws(()=>checkGLB(b))
  for(const extra of [{size:4096},{path:'out.png'},{target:view.position},{target:[21,0,0]}])
    assert.throws(()=>checkCamera({...view,...extra}))
  assert.throws(()=>photoRoutes({host:'localhost',blender:'relative'}))
})
test('local worker is optional, origin and key bound, serialized and cancellable',async t=>{
  let route
  const server=createServer((req,res)=>route(req,res,()=>res.end()))
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>{server.closeAllConnections();server.close()})
  const host='127.0.0.1:'+server.address().port,origin='http://'+host,url=origin+'/__photo/'
  const headers={origin,'sec-fetch-site':'same-origin','sec-fetch-dest':'iframe','content-type':'model/gltf-binary','x-view':JSON.stringify(view)}
  const post=(body=binary(),signal,path='render')=>fetch(url+path,{method:'POST',headers,body,signal})
  route=photoRoutes({host})
  assert.equal((await post()).status,404)
  const started=Promise.withResolvers(),stopped=Promise.withResolvers()
  route=photoRoutes({host,blender:process.execPath,worker:async(b,data,v,signal)=>{
    started.resolve()
    await once(signal,'abort')
    stopped.resolve()
  }})
  assert.equal((await post()).status,403)
  const html=await (await fetch(url,{headers})).text()
  headers['x-photo']=html.match(/data-key="([0-9a-f]+)"/)[1]
  headers.origin='http://localhost'
  assert.equal((await post()).status,403)
  headers.origin=origin
  assert.equal((await post(binary(),undefined,'render?path=x')).status,404)
  assert.equal((await post(binary({images:[{uri:'x'}]}))).status,400)
  assert.equal((await post(Buffer.alloc(2))).status,413)
  const controller=new AbortController()
  const pending=post(binary(),controller.signal)
  await started.promise
  assert.equal((await post()).status,409)
  controller.abort()
  await assert.rejects(pending,{name:'AbortError'})
  await stopped.promise
})

for(const reason of ['pagehide','close']){
  test(reason+' releases the frame once before modal removal',async t=>{
    const events=new EventTarget(),session=new AbortController()
    /** @type {string[]} */
    const calls=[]
    const viewer=new EventTarget()
    viewer.addEventListener('photo-close',()=>calls.push('release'))
    const frame={style:{},contentWindow:viewer,remove(){calls.push('frame')}}
    const host=Object.assign(new EventTarget(),{
      style:{},open:true,isConnected:true,
      close(){this.open=false},
      remove(){calls.push('dialog')}
    })
    const main={style:{},append(element=frame){assert.equal(element,frame)}}
    Object.defineProperty(globalThis,'window',{value:events,configurable:true})
    Object.defineProperty(globalThis,'document',{value:{
      createElement(tag=''){
        if(tag==='dialog')return host
        if(tag==='div')return main
        return frame
      }
    },configurable:true})
    t.after(()=>{
      Reflect.deleteProperty(globalThis,'window')
      Reflect.deleteProperty(globalThis,'document')
    })
    events.addEventListener('pagehide',()=>session.abort(),{signal:session.signal})
    const pending=showSnapshot(new ArrayBuffer(4),()=>true,session,(title,options)=>{
      assert.equal(title,'Photo Studio')
      assert.equal(options.cls,'photo-studio')
      return {dialog:document.createElement('dialog'),main:document.createElement('div')}
    })
    if(reason==='close')host.dispatchEvent(new Event('close'))
    else events.dispatchEvent(new Event('pagehide'))
    assert.equal(session.signal.aborted,true)
    events.dispatchEvent(new Event('pagehide'))
    await pending
    assert.deepEqual(calls,['release','frame','dialog'])
  })
}
