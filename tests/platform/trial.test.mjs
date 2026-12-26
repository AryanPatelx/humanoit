import test from 'node:test'
import assert from 'node:assert/strict'
import {manifest,compare} from '../../scripts/trial-plan.mjs'
import example from '../../scripts/trial.example.json' with {type:'json'}

function fixture({busy=false,drift=false}={}){
  const original={ 'face.jawWidth':0 }
  let state={...original},resets=0
  const calls=[]
  async function call(name,args){
    calls.push(name)
    switch(name){
      case 'list_controls':return {controls:args.ids.map(id=>({id,value:state[id]??0}))}
      case 'set_controls':
        if(busy)throw Error('busy')
        for(const c of args.changes){
          assert.equal(c.expected,state[c.id]??0)
          if(Math.abs(c.value)>8)throw Error('invalid')
          state[c.id]=c.value
        }
        return
      case 'get_preview':case 'set_preview':return {renderStyle:'realistic'}
      case 'capture':return {cameraKey:drift&&resets?'changed':'fixed'}
      default:throw Error('Unexpected call '+name)
    }
  }
  return {call,calls,frame:()=>{},geometry:()=>({low:0}),reset(){state={...original};resets++},
    check(count){assert.deepEqual(state,original);assert.equal(resets,count);assert(!calls.includes('save_project'))}}
}
test('trial recipes are versioned and reject paths, unknown fields and pose edits',()=>{
  for(const bad of [{base:'D:/private'},{version:2},{reference:'photo.jpg'},
    {face:[{id:'expression.blink',expected:0,value:1}]},{renderer:{renderStyle:'anime',expected:{}}}]){
    assert(!manifest.safeParse({...example,...bad}).success)
  }
  assert(manifest.safeParse({...example,hair:{changes:{hold:50}},outfit:[{id:'shirt',visible:false}],
    renderer:{renderStyle:'anime',animeFace:false}}).success)
})
test('matched review always discards candidate and records gaps',async()=>{
  const io=fixture(),result=await compare(manifest.parse(example),io)
  assert.equal(io.calls.filter(n=>n==='capture').length,24)
  assert.equal(Object.keys(result.motion).length,8)
  assert(result.untested.includes('hair guides'))
  io.check(2)
})
for(const problem of ['busy','invalid','drift','stale']){
  test('trial rejects '+problem+' without retaining edits',async()=>{
    const io=fixture({[problem]:true}),plan=manifest.parse(example)
    if(problem==='invalid')plan.face[0].value=10
    if(problem==='stale')plan.face[0].expected=.9
    await assert.rejects(compare(plan,io),new RegExp(problem,'i'))
    if(problem==='stale')assert.deepEqual(io.calls,['list_controls'])
    io.check(problem==='stale'?0:problem==='busy'?1:2)
  })
}
test('hair and outfit use current revisions and report unavailable coverage',async()=>{
  const io=fixture(),calls=[]
  const plan=manifest.parse({...example,hair:{changes:{hold:45}},outfit:[{id:'shirt',visible:true}],garment:'shirt'})
  const result=await compare(plan,{...io,call:async(name,args)=>{
    switch(name){
      case 'list_hairstyles':return {current:{revision:'groom'}}
      case 'groom_hair':assert.equal(args.expected,'groom');calls.push(name);return
      case 'list_outfit':return {version:'layers'}
      case 'set_outfit_visibility':assert.equal(args.version,'layers');calls.push(name);return
      case 'measure_hair_guides':return {locks:[{peakMm:4},{peakMm:12}]}
      case 'garment_fit_map':return {panels:[{id:'front'}]}
      case 'check_garment_motion':throw Error('Dynamic review interrupted or unavailable.')
      default:return io.call(name,args)
    }
  }})
  assert.deepEqual(calls,['groom_hair','set_outfit_visibility'])
  assert.deepEqual(result.candidateHair,{locks:2,peakMm:12})
  assert.equal(result.baselineGarment.panels.length,1)
  assert(result.untested.includes('candidate garment motion unavailable'))
  io.check(2)
})
test('a permission refusal halts the trial',async()=>{
  const io=fixture()
  await assert.rejects(compare({...example,guides:true},{...io,call:(name,args)=>{
    if(name==='measure_hair_guides')throw Error('Permission denied')
    return io.call(name,args)
  }}),/Permission denied/)
  io.check(1)
})
