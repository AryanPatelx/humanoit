import {Reflections,createReflectionsRenderer} from '@pmndrs/reflections/three'
import {FfxReflectionDenoiser} from 'denoiser/ffx'

export {createReflectionsRenderer}

export async function buildEffect(renderer,scene){
  const effect=await Reflections.create(renderer,scene,{
    preset:'performance',probes:false,rayTracing:true,
    denoiser:(device,{roughnessThreshold:r})=>new FfxReflectionDenoiser(device,{roughnessThreshold:r*r})
  })
  if(!effect.trace){
    effect.dispose()
    throw Error('Scene tracing unavailable')
  }
  return effect
}
