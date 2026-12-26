// The GNM body as the editor knows it before it is loaded. src/app/body-contract.js says
// what each entry is for.
import {bodySources,faceSources} from '../../services/gnm-source.mjs'

const nailShoulders=Object.fromEntries(['thumb','index','middle','ring','pinky'].map(finger=>[finger+'NailShoulder',-12]))

function googlePackage(path,sources,title,use){
  return {publisher:'Google',license:'Apache 2.0',terms:'./licenses/GNM.txt',converter:'./gnm-install.mjs',
    title,use,path,key:'Addons/body/'+path,url:sources[0].url,bytes:sources.reduce((n,item)=>n+item.bytes,0),onDemand:true,optional:true}
}
const body=googlePackage('gnm.bin',bodySources,'GNM body',
  'Parametric body with shape, face and pose. Downloaded from Google and converted locally when it is first opened.')
const face=googlePackage('gnm-face.bin',faceSources,'GNM photo fitting',
  'Finds a head in a photo to fit the face of the GNM body to it. Downloaded from Google and converted locally on first use.')

export const gnm={
  name:'GNM',about:'Google GNM body with shape, face, pose, hands and feet',
  terms:[['Google GNM · Apache 2.0','./licenses/GNM.txt'],' · Feet after ',['BodyParts3D · CC BY 4.0','./licenses/BodyParts3D.txt']],
  notice:['','This file contains data of the GNM body model, Copyright Google LLC, licensed under the Apache License, Version 2.0.',
    'https://www.apache.org/licenses/LICENSE-2.0',
    'Humanoit changed it: shape, pose and texture layout, a finer mesh at the lids and fingers, and new feet.',
    'The feet are shaped after BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International.',
    'https://creativecommons.org/licenses/by/4.0/'],
  file:body.key,
  packages:{gnm:body,gnmFace:{...face,needs:'gnm'}},
  companion:'services/gnm-companion.mjs',
  photos:['Photo 4','Photo 5','Photo 6'],
  look:{faceFidelity:true,lipFeather:50,eyeIris:40},
  // These hands have no modelled joint creases, tendons or veins.
  handDetail:{wrinkles:55,ridge:40,tendon:60,veinColor:50,veinRelief:30},
  // These fingers and toes are smooth where a nail grows.
  digits:{fingerPlates:100,fingerPlateSheer:45,fingerPlateTint:60,fingerPlateRed:226,fingerPlateGreen:152,fingerPlateBlue:132,
    fingerPlateCool:-30,fingerPlateCurve:50,fingerPlateGloss:-20,...nailShoulders,toePlates:100}
}
