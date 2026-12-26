import {Quaternion,Vector3} from 'three'
import {project} from '../likeness/solve.js'
import {standardLens} from '../../studio/optics.js'
import {azimuth} from '../../app/reference-camera.js'
import {cameraLimits} from '../../app/reference-data.js'

// The reference board turns about this place beside the head joint, whichever way the head
// is held and however large it is.
export const boardPivot=[0,.052,.024]
// Points about that place on a head grown from its joint.
export const onScaledHead=(points,scale)=>points.map((v,k)=>scale*v+(scale-1)*boardPivot[k%3])
// The camera that sees a scaled head where this one sees it at its published size.
export function scaledCamera(camera,scale){
  const out=Array.from(camera),middle=[0,0],moved=[0,0]
  out[3]+=Math.log(scale);out[4]+=Math.log(scale)
  project(out,[0,0,0],middle);project(out,onScaledHead([0,0,0],scale),moved)
  out[5]-=moved[0]-middle[0];out[6]-=moved[1]-middle[1]
  return out
}

// Where the board has to put the photo and its camera for the model to cover the head.
export function photoPlacement(angle,[yaw,pitch,roll,logDistance,logHeight,x,y],ratio){
  const height=Math.exp(logHeight),distance=Math.exp(logDistance),film=standardLens.defaults[3]
  const within=(key,v)=>Math.max(cameraLimits[key][0],Math.min(cameraLimits[key][1],v))
  const round=(v,digits)=>+v.toFixed(digits),focal=round(within('focal',distance*film/(height*ratio)),1),turned=((yaw-(azimuth[angle]??0)+540)%360+360)%360-180
  return {height:round(height,5),x:round(-x*height,5),y:round(-y*height,5),rotation:0,camera:{ortho:false,focal,size:100,
    frame:round(distance*film/focal,5),pivot:0,yaw:round(within('yaw',turned),2),pitch:round(within('pitch',pitch),2),
    roll:round(within('roll',-roll),2),x:0,y:0}}
}

const pivot=new Vector3(...boardPivot)
// The head of the body in this state, at rest and as it is held.
export function readHead(ctx,state){
  const {body}=ctx,{head}=body,m=ctx.fitIdentity(false,state),joint=name=>body.jointNames.indexOf(name)
  const at=(array,name)=>new Vector3().fromArray(array,3*joint(name))
  const turn=new Quaternion().fromArray(m.rotations,4*joint('head')).multiply(new Quaternion().fromArray(m.restRotations,4*joint('head')).invert())
  const base=new Float64Array(3*head.ids.length),origin=at(m.restJoints,'head'),v=new Vector3()
  head.ids.forEach((id,i)=>{for(let c=0;c<3;c++)base[3*i+c]=m.restPositions[3*id+c]})
  return {base,eyeAt:['eye_l','eye_r'].map(name=>at(m.restJoints,name).toArray()),
    turn:axis=>v.set(+(axis===0),+(axis===1),+(axis===2)).applyQuaternion(turn).toArray(),
    frame(points){
      const out=new Float64Array(points.length)
      for(let i=0;i<points.length;i+=3)v.fromArray(points,i).sub(origin).applyQuaternion(turn).sub(pivot).toArray(out,i)
      return out
    }}
}
