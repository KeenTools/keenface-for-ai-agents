// SPDX-License-Identifier: Apache-2.0
import { ViewerError, type Core, type Viewer, type Settings, type SettingsPatch, type MaterialSettings, type StudioSettings } from './api'
import { defaults, fields, updateLighting } from './lighting'
import { color, strokeDefaults, updateWire, wireDefaults, wireStyle } from './wireframe'
import { parseCube, uploadLUT, validateLUT } from './cube'
import { inspect } from './photo-decode'
import type { Display } from './port'

const studioDefaults:StudioSettings = Object.freeze({
  environment:'off',power:1,reflections:.7,floor:false,
})

function studio(before:StudioSettings, patch:Partial<StudioSettings>, full:boolean) {
  if (patch === before) return before
  fields(patch,studioDefaults,'settings',full)
  const next = {...before,...patch}
  const {environment,power,reflections,floor} = next
  if (!['off','dark','light'].includes(environment) || typeof floor !== 'boolean' ||
      !Number.isFinite(power) || power < 0 || power > 2 ||
      !Number.isFinite(reflections) || reflections < 0 || reflections > 1) throw new ViewerError('settings')
  return (Object.keys(studioDefaults) as (keyof StudioSettings)[]).every(k=>next[k]===before[k]) ? before : Object.freeze(next)
}

const materialDefaults:MaterialSettings = Object.freeze({
  normalStrength:1,roughnessScale:1,metallicScale:1,specularGain:1,scatterMix:.85,scatterRadius:.35,corneaCoat:1,
})

function surface(before:MaterialSettings, patch:Partial<MaterialSettings>, full:boolean) {
  if (patch === before) return before
  fields(patch,materialDefaults,'settings',full)
  const next = {...before,...patch}
  let changed = false
  for (const key of Object.keys(materialDefaults) as (keyof MaterialSettings)[]) {
    const min = key === 'scatterRadius' ? .01 : 0
    const max = key === 'scatterMix' || key === 'corneaCoat' ? 1 : 2
    if (!Number.isFinite(next[key]) || next[key] < min || next[key] > max) throw new ViewerError('settings')
    changed ||= before[key] !== next[key]
  }
  return changed ? Object.freeze(next) : before
}

export const initialSettings:Settings = Object.freeze({version:1,lighting:defaults,material:materialDefaults,studio:studioDefaults,toneMapping:'neutral',contrast:1,
  saturation:1,...wireDefaults,background:null,lut:null})
const curves = ['neutral','reinhard','linear']

function validate(base:Settings, patch:SettingsPatch, full:boolean):Settings {
  fields(patch,initialSettings,'settings',full)
  const next = {...base,...patch}
  const {version,lighting,toneMapping,contrast,saturation,background,lut} = next
  if (version!==1 || !curves.includes(toneMapping) ||
      !Number.isFinite(contrast) || contrast<0 || contrast>10 ||
      !Number.isFinite(saturation) || saturation<0 || saturation>2) throw new ViewerError('settings')
  return Object.freeze({version,lighting:updateLighting(base.lighting,lighting,full),
    material:surface(base.material,next.material,full),studio:studio(base.studio,next.studio,full),toneMapping,contrast,saturation,
    ...wireStyle(next),background:background==='transparent'?background:color(background),
    lut:lut===null || lut===base.lut ? lut : validateLUT(lut)})
}

export function appearance(core:Core, display:Display, signal:AbortSignal):Viewer {
  const v = core as Viewer
  const root = v.canvas.parentElement!
  const setLights = core.setLighting
  display.settings = Object.freeze({...initialSettings,lighting:v.lighting})
  display.material = initialSettings.material
  display.studio = studioDefaults
  let image:string|undefined, pending:string|undefined, revision = 0

  const live = () => { if (v.destroyed) throw new ViewerError('disposed') }
  const changed = () => root.dispatchEvent(new Event('kfsettingschange'))
  function clearTable() {
    display.table?.dispose()
    display.table = undefined
  }
  function cancelImage() {
    revision++
    if (pending) URL.revokeObjectURL(pending)
    pending = undefined
  }
  function backdrop(next?:string) {
    if (image) URL.revokeObjectURL(image)
    image = next
    const base = v.settings.background ?? (v.settings.studio.environment==='light' ? '#e5e6e9' : null)
    if (image) root.style.setProperty('--kf-backdrop','url("'+image+'") center / cover no-repeat '+(base ?? 'var(--kf-background,#212121)'))
    else if (base) root.style.setProperty('--kf-backdrop',base)
    else root.style.removeProperty('--kf-backdrop')
  }
  function apply(patch:SettingsPatch, full=false) {
    live()
    const before = v.settings
    const next = validate(before,patch,full)
    const {contrast,saturation,toneMapping,lut} = next
    const tableChanged = lut!==before.lut && (lut?.data!==before.lut?.data ||
      lut?.dimension!==before.lut?.dimension || lut?.size!==before.lut?.size)
    // All checks and fallible GPU allocation finish before changing the stage.
    if (tableChanged) {
      const replacement = lut ? uploadLUT(lut) : undefined
      if (replacement) display.prepareTable!(replacement)
      clearTable()
      display.table = replacement
    }
    const studioChanged = before.studio !== next.studio
    const gradeChanged = next.material !== before.material || studioChanged || tableChanged || lut?.min.join()!==before.lut?.min.join() ||
      lut?.max.join()!==before.lut?.max.join() || contrast!==before.contrast ||
      saturation!==before.saturation || toneMapping!==before.toneMapping
    const strokesChanged = updateWire(display,next)
    const background = Object.hasOwn(patch,'background')
    if (background) cancelImage()
    if (!gradeChanged && !strokesChanged && before.lighting===next.lighting && before.background===next.background &&
        !(background && image)) return
    if (gradeChanged) {
      display.material = next.material
      display.studio = next.studio
      display.grade = [curves.indexOf(toneMapping),contrast-1,saturation-1,lut ? (lut.dimension===3?1:-1)*lut.size : 0]
      display.min = lut?.min
      display.max = lut?.max
    }
    if (before.lighting!==next.lighting) setLights(next.lighting)
    display.settings = Object.freeze({...next,lighting:v.lighting})
    if (background || (studioChanged && !image && !next.background)) backdrop()
    if ((gradeChanged && v.mode==='textured') ||
        (v.mode==='solid' && before.material.normalStrength!==next.material.normalStrength) ||
        (strokesChanged && (v.mode==='wireframe' || v.inspection.wireOverlay))) v.resize()
    changed()
  }
  Object.defineProperty(v,'hasBackgroundImage',{get:()=>!!image,enumerable:true})
  v.setLighting = lighting=>apply({lighting})
  v.setSettings = patch=>apply(patch)
  v.resetSettings = ()=>apply(initialSettings)
  v.exportSettings = ()=>{ live(); return JSON.stringify(v.settings,null,2) }
  v.importSettings = json=>{
    live()
    const limit = 5*1024**2
    let value
    try {
      if (typeof json!=='string' || json.length>limit || new TextEncoder().encode(json).length>limit) throw new Error()
      value = JSON.parse(json)
      if (!value || typeof value!=='object' || Array.isArray(value)) throw new Error()
    } catch { throw new ViewerError('preset') }
    if (Object.hasOwn(value,'version')) {
      // Upgrade only a complete old preset. A partial new preset is invalid.
      const preset = value
      if (Object.keys(strokeDefaults).every(key=>!Object.hasOwn(preset,key))) value = {...strokeDefaults,...preset}
      if (!Object.hasOwn(value,'material')) value = {...value, material:materialDefaults}
      if (!Object.hasOwn(value,'studio')) value = {...value, studio:studioDefaults}
      apply(value,true)
    } else apply({lighting:updateLighting(v.lighting,value,true)})
  }
  v.setLUT = cube=>{ live(); apply({lut:cube===null?null:parseCube(cube)}) }
  v.setBackgroundImage = async input=>{
    live()
    cancelImage()
    if (input===null) {
      if (image) { backdrop(); changed() }
      return
    }
    const id = revision
    try {
      if (!(input instanceof Blob) || !input.size || input.size>16*1024**2) throw new Error()
      const bytes = await input.arrayBuffer()
      if (revision!==id) throw new Error()
      const {width,height,type} = inspect(bytes)
      if (width*height>16_777_216 || Math.max(width,height)>8192) throw new Error()
      const img = new Image()
      // Only a freshly typed and checked raster can become a CSS background.
      pending = URL.createObjectURL(new Blob([bytes],{type}))
      img.src = pending
      await img.decode()
      if (id!==revision || img.naturalWidth*img.naturalHeight!==width*height) throw new Error()
      backdrop(pending)
      pending = undefined
      changed()
    } catch {
      if (id!==revision) throw new DOMException('Background loading was canceled.','AbortError')
      cancelImage()
      throw new ViewerError('background')
    }
  }
  v.canvas.addEventListener('webglcontextlost',clearTable,{signal})
  v.canvas.addEventListener('webglcontextrestored',()=>{
    if (v.settings.lut) {
      const table = uploadLUT(v.settings.lut)
      display.prepareTable!(table)
      display.table = table
    }
  },{signal})
  signal.addEventListener('abort',()=>{
    clearTable()
    cancelImage()
    display.settings = initialSettings
    backdrop()
  },{once:true})
  return v
}
