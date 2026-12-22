// SPDX-License-Identifier: Apache-2.0
import { ViewerError, type Light, type Lighting, type LightingPatch } from './api'

function source(azimuth:number, elevation:number, distance:number, intensity:number, size:number): Light {
  return Object.freeze({azimuth, elevation, distance, intensity, size, color:'#ffffff', shadow:1})
}

export const defaults: Lighting = Object.freeze({
  exposure:0, ambient:0,
  key:source(15,7,7.6,52,21),
  fill:source(-30,0,7,17.5,10),
  rim:source(-144,17,6.6,8,10),
})

function invalid(): never { throw new ViewerError('lighting') }

export function fields(patch:object, base:object, code:'lighting'|'settings'|'cube'|'positions', complete=false) {
  const reject = () => { throw new ViewerError(code) }
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) reject()
  const proto = Object.getPrototypeOf(patch)
  if (proto !== Object.prototype && proto !== null) reject()
  const names = Reflect.ownKeys(patch)
  if (complete && names.length !== Object.keys(base).length) reject()
  for (const name of names) {
    const descriptor = Object.getOwnPropertyDescriptor(patch,name)!
    if (!Object.hasOwn(base,name) || !descriptor.enumerable || !Object.hasOwn(descriptor,'value')) reject()
  }
}

function record<T extends object>(patch: Partial<T>, base: T, complete: boolean) {
  fields(patch,base,'lighting',complete)
  return { ...base, ...patch }
}

function range(value: number, min: number, max: number) {
  if (!Number.isFinite(value) || value < min || value > max) invalid()
}

function lamp(patch: Partial<Light>, base: Light, complete:boolean): Light {
  if (patch === base) return base
  const light = record(patch,base,complete)
  range(light.azimuth,-180,180)
  range(light.elevation,-90,90)
  range(light.distance,2,50)
  range(light.intensity,0,200)
  range(light.size,0,90)
  range(light.shadow,0,1)
  if (typeof light.color !== 'string' || !/^#[a-f0-9]{6}$/i.test(light.color)) invalid()
  const next = { ...light, color:light.color.toLowerCase() }
  return (Object.keys(base) as (keyof Light)[]).every(k => base[k] === next[k]) ? base : Object.freeze(next)
}

// Validate before touching either the live snapshot or any GPU state.
export function updateLighting(base: Lighting, patch: LightingPatch, complete=false): Lighting {
  const {key,fill,rim,ambient,exposure} = record<Required<LightingPatch>>(patch,base,complete)
  range(exposure,-3,3)
  range(ambient,0,2)
  const next = {exposure,ambient,key:lamp(key,base.key,complete),fill:lamp(fill,base.fill,complete),rim:lamp(rim,base.rim,complete)}
  return (Object.keys(base) as (keyof Lighting)[]).every(k => base[k] === next[k]) ? base : Object.freeze(next)
}

const radians = Math.PI / 180
function linear(hex:string, i:number) {
  const c = parseInt(hex.slice(i,i+2),16)/255
  return c <= .04045 ? c/12.92 : ((c+.055)/1.055)**2.4
}

export function lights(rig: Lighting) {
  return [rig.key,rig.fill,rig.rim].map(l => {
    const a = l.azimuth*radians, b = l.elevation*radians, horizontal = l.distance*Math.cos(b)
    const position = [Math.sin(a)*horizontal, Math.sin(b)*l.distance, Math.cos(a)*horizontal]
    const color = [1,3,5].map(i => linear(l.color,i) * l.intensity)
    return { position, color, spread:Math.tan(l.size*radians*.5), shadow:l.shadow }
  })
}
