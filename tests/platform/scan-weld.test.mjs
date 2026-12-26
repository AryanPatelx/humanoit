import test from 'node:test'
import assert from 'node:assert/strict'
import {reduceScan} from '../../src/conform/scan.js'

test('dense weld keeps the first exact representative and removes collapsed faces',async()=>{
  const p=Float32Array.of(0,0,0,1,0,0,0,1,0,0,0,0,0,1,0,1,1,0)
  const t=Uint32Array.of(0,1,2,3,4,5,0,3,1)
  const priorP=p.slice(),priorT=t.slice()
  const m=await reduceScan(p,t,4)
  assert.deepEqual(m.positions,Float32Array.of(0,0,0,1,0,0,0,1,0,1,1,0))
  assert.deepEqual(m.triangles,Uint32Array.of(0,1,2,0,2,3))
  assert.equal(m.originalPoints,6)
  assert.equal(m.originalFaces,3)
  assert.deepEqual(p,priorP)
  assert.deepEqual(t,priorT)
})

test('unique positions keep their exact typed array when only collapsed triangles need removal',async()=>{
  const p=Float32Array.of(-0,0,0,1,0,0,0,1,0)
  const t=Uint32Array.of(0,1,2,...Array(6).fill([0,0,1]).flat())
  const m=await reduceScan(p,t,3)
  assert.strictEqual(m.positions,p)
  assert.equal(Object.is(m.positions[0],-0),true)
  assert.deepEqual(m.triangles,Uint32Array.of(0,1,2))
  assert.equal(t.length,21)
})

test('an all-collapsed dense scan still rejects',async()=>{
  const p=new Float32Array(12),t=Uint32Array.of(0,1,2,1,2,3)
  await assert.rejects(reduceScan(p,t,3),/only collapsed triangles/)
})
