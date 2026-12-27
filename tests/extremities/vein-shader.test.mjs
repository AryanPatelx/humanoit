import {test} from 'node:test'
import assert from 'node:assert/strict'
import {footVeinPaths,footVeinGLSL,veinSpan} from '../../src/extremities/foot-veins.js'

// A route suppressed by a style must never strand a visible branch.
// The full, unfiltered graph can hide these errors at shared junctions.
function activePaths(anchor,branches){
  return footVeinPaths.filter(path=>path.visibility[anchor]>0&&(!path.fine||branches))
}
test('each vascular variant stays connected with or without its tributaries',()=>{
  for(const pattern of [0,1,2,3])for(const branches of [false,true]){
    const paths=activePaths(pattern,branches),links=new Map()
    const tips=new Set()
    for(const {points} of paths)for(const [i,[p,,strength]] of points.entries()){
      if(!links.has(p))links.set(p,new Set())
      if(!strength)tips.add(p)
      if(i===0)continue
      const from=points[i-1][0]
      links.get(from).add(p)
      links.get(p).add(from)
    }
    for(const [p,neighbors] of links)if(neighbors.size===1)
      assert.ok(tips.has(p),'exposed end should fade at '+p)
    const reached=new Set([paths[0].points[0][0]])
    for(const p of reached)for(const next of links.get(p))reached.add(next)
    assert.equal(reached.size,links.size)
  }
})

test('pattern zero retains the original network and each variant changes a main route',()=>{
  const original=activePaths(0,true)
  assert.equal(original.length,15)
  assert.equal(original.reduce((n,p)=>n+p.points.length-1,0),36)
  assert.ok(original.every(p=>p.visibility[0]===1))
  for(const path of footVeinPaths){
    assert.equal(path.visibility.length,4)
    assert.ok(path.visibility.every(v=>Number.isFinite(v)&&v>=0&&v<=1))
  }
  const signatures=new Set()
  for(const anchor of [0,1,2,3]){
    const main=activePaths(anchor,false)
    assert.ok(activePaths(anchor,true).length>main.length)
    signatures.add(JSON.stringify(main.map(p=>p.points)))
  }
  assert.equal(signatures.size,4)
})

test('swept and outer layouts taper toward the toes without a loop across the instep',()=>{
  for(const pattern of [1,2]){
    const points=new Set()
    let edges=0
    for(const route of activePaths(pattern,true)){
      const path=route.points
      assert.equal(path.at(-1)[2],0)
      assert.ok(path.at(-1)[1]<path[0][1])
      for(let i=0;i<path.length;i++){
        points.add(path[i][0])
        if(i)assert.ok(path[i][0][1]>path[i-1][0][1])
      }
      edges+=path.length-1
    }
    assert.equal(edges,points.size-1)
  }
})

test('the foot shader switches match every path, span and gain with one call',()=>{
  // Returns the numbers of each case, checking labels run 0.. and end in default.
  /** @param {string} name */
  function cases(name){
    const body=footVeinGLSL.match(new RegExp('void '+name+'\\([^]*?\\n\\}\\}','u'))?.[0]
    assert.ok(body!==undefined)
    assert.equal(body.match(/default:/gu)?.length,1)
    /** @type {unknown[]} */
    const labels=[]
    /** @type {unknown[]} */
    const found=[]
    for(const [,label,index,statements] of body.matchAll(/(case (\d+)|default):(.*?)break;/gu)){
      assert.ok(statements!==undefined)
      labels.push(index??label)
      const values=[]
      for(const [,key,list] of statements.matchAll(/(\w+)=i?vec\d\(([^()]*)\);/gu)){
        assert.ok(list!==undefined)
        values.push([key,list.split(',').map(Number)])
      }
      found.push(values)
    }
    assert.deepEqual(labels,labels.map((_,i)=>i<labels.length-1?String(i):'default'))
    return found
  }
  /** @param {readonly unknown[]} values @param {number} [digits] */
  const round=(values,digits=5)=>values.map(t=>Number(Number(t).toFixed(digits)))
  const spans=cases('footSpanAt'),paths=cases('footPathAt')
  assert.equal(paths.length,footVeinPaths.length)
  let next=0
  /** @type {readonly Readonly<{points: readonly unknown[], visibility: readonly unknown[], fine: boolean}>[]} */
  const source=footVeinPaths
  for(const [p,{points,visibility,fine}] of source.entries()){
    assert.deepEqual(paths[p],[['gains',round(visibility,2)],['range',[next,next+points.length-1,Number(fine)]]])
    for(let i=0;i<points.length-1;i++,next++){
      const [basis,curve,shape,rates]=veinSpan(points,i).map((/** @type {readonly unknown[]} */v)=>round(v))
      assert.deepEqual(spans[next],[['basis',basis],['curve',curve],['shape',shape],['rates',rates]])
    }
  }
  assert.equal(spans.length,next)
  assert.equal(footVeinGLSL.match(/(?<!void )footSpan\(/gu)?.length,1)
  assert.doesNotMatch(footVeinGLSL,/const i?vec[34] \w+\[/u)
  // The loop is written by hand, so pin its text, ignoring comments and layout.
  /** @param {string} code */
  const flat=code=>code.replaceAll(/\/\/.*$/gmu,'').replaceAll(/\s+/gu,' ').trim()
  for(const expected of [
    'void footSpanAt(int i,out vec4 basis,out vec3 curve,out vec4 shape,out vec4 rates){',
    'void footPathAt(int p,out vec4 gains,out ivec3 range){',
    `for(int p=0;p<${footVeinPaths.length};p++){
      vec4 gains;
      ivec3 range;
      footPathAt(p,gains,range);
      float gain=dot(blend,gains);
      if(range.z==1)gain*=style.y;
      if(gain>.001){
        vec4 path=vec4(0.);
        for(int i=range.x;i<range.y;i++){
          vec4 basis,shape,rates;
          vec3 curve;
          footSpanAt(i,basis,curve,shape,rates);
          footSpan(path,uv,pixel,w,branch,basis,curve,shape,rates);
        }
        path*=gain;
        field+=vec4(path.x,path.y*path.yzw);
      }
    }`
  ]){
    assert.ok(flat(footVeinGLSL).includes(flat(expected)),expected)
  }
}).catch(assert.ifError)
