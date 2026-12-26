// Which part of the body a click on the skin means, and the controls that shape it.
import {smooth} from '../math/mesh.js'
import {headRegion} from '../app/control-regions.js'

const parts=[
  [/^neck|^head|^eye/,'neck_01'],[/^clavicle/,'shoulders'],[/^upperarm/,'bicep'],[/^lowerarm/,'forearm'],
  [/^hand|_metacarpal_/,'hand'],[/^thigh/,'thigh'],[/^calf/,'calf'],[/^foot|^ball/,'foot'],
  [/^spine_0[45]/,'chest'],[/^spine/,'waist'],[/./,'pelvis']
]
const digit=/^(thumb|index|middle|ring|pinky|bigtoe|indextoe|middletoe|ringtoe|littletoe)_0[123]_/

// limbs names the joint of the limb that each joint belongs to.
export function regionPicker({head,coarseOf,offsets,jointIds,limbs}){
  return i=>{
    const k=coarseOf(i)-head.offset
    // The mesh of the head runs down the neck.
    if(k>=0&&k<head.vertexCount&&head.chart[3*k+1]>1.485)return headRegion({anchor:head.chart,head},k)
    const joint=limbs[jointIds[offsets[i]]]
    return digit.exec(joint)?.[1]??parts.find(([pattern])=>pattern.test(joint))[1]
  }
}
export const regionControls={
  neck_01:['neck'],shoulders:['shoulders','chest'],bicep:['upperArm','armLength'],forearm:['armLength'],hand:['handLength'],
  thigh:['thigh','legLength'],calf:['calf','legLength'],foot:['footLength'],chest:['chest','torso'],waist:['waist','torso'],pelvis:['hips','waist']
}
// The control of a girth or a length, by the number of the MetaHuman control. A tool that knows nothing
// better than number 4 would read the waist that clothes sit on.
const measures={1:'chest',4:'waist',7:'hips',10:'neck',11:'thigh',13:'calf',15:'armLength',17:'upperArm',20:'torso'}
export const controlFor=key=>measures[key]

// Limb skin weights in the shape the garment, material and dynamics code reads.
export function limbWeights({skeleton,offsets,jointIds,weights},{positions,joints:at}){
  const count=offsets.length-1
  const sets={bicep:/^(upperarm|clavicle)_/,forearm:/^lowerarm_/,hand:/^(hand|thumb|index|middle|ring|pinky)_/,
    thigh:/^thigh_/,calf:/^calf_/,gluteus:/^(pelvis$|thigh_)/,head:/^(head$|eye_)/}
  const out=Object.fromEntries(['bicep','elbow','forearm','wrist','hand','thigh','calf','gluteus','head'].map(name=>[name,new Float32Array(count)]))
  for(const [name,pattern] of Object.entries(sets)){
    const hit=skeleton.limbs.map(name=>pattern.test(name))
    for(let v=0;v<count;v++)for(let k=offsets[v];k<offsets[v+1];k++)if(hit[jointIds[k]])out[name][v]+=weights[k]
  }
  // The seat is the back of the hip, from the crest down to the fold.
  const [,hipY,hipZ]=at.subarray(3*skeleton.index.get('thigh_l'))
  for(let v=0;v<count;v++){
    const rise=positions[3*v+1]-hipY,back=hipZ-positions[3*v+2]
    out.gluteus[v]*=smooth(0,.06,back)*smooth(-.13,-.06,rise)*smooth(.12,.04,rise)
  }
  return out
}
