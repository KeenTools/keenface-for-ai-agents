// SPDX-License-Identifier: Apache-2.0
import { createViewer, limits } from './viewer.js'

// Pin this value in the child build when hosting the UI on its own origin.
// Never derive it from a URL parameter, referrer or incoming message.
const parentOrigin = location.origin
if (parentOrigin !== 'null' && parent !== window) {
  const mount = document.querySelector('main')
  const life = new AbortController()
  const send = message => {
    if (!life.signal.aborted) parent.postMessage(message, parentOrigin)
  }
  const object = value => value !== null && typeof value === 'object' &&
    Object.getPrototypeOf(value) === Object.prototype
  const flag = value => typeof value === 'boolean'
  const index = value => Number.isSafeInteger(value) && value >= 0
  const commands = new Map()
  const register = (type,fields,run,reply='kf:updated') => {
    commands.set(type,{fields:Object.entries(fields),run,reply})
  }
  let last = 0, busy = false, viewer, extensions

  // The trusted child document decides which controls the parent may use.
  if (mount.hasAttribute('data-lighting')) {
    register('kf:lighting',{patch:object},d=>viewer.setLighting(d.patch),'kf:lit')
    register('kf:reset-lighting',{},()=>viewer.resetLighting(),'kf:lit')
  }
  if (mount.hasAttribute('data-settings')) {
    register('kf:settings',{json:s=>typeof s==='string' && s.length<=5*1024**2},d=>viewer.importSettings(d.json))
    register('kf:reset-settings',{},()=>viewer.resetSettings())
  }
  if (mount.hasAttribute('data-controls')) {
    const switches = {explode:Number.isFinite,turntable:Number.isFinite,wireOverlay:flag,checker:flag,skeleton:flag,weights:flag}
    const inspection = patch => object(patch) && Object.keys(patch).length>0 &&
      Object.entries(patch).every(([key,value])=>Object.hasOwn(switches,key) && switches[key](value))
    register('kf:inspect',{patch:inspection},d=>viewer.setInspection(d.patch))
    register('kf:mode',{mode:s=>typeof s==='string' && /^[a-zA-Z]{1,32}$/.test(s)},d=>viewer.setMode(d.mode))
    register('kf:direction',{direction:s=>['front','back','top','bottom','left','right'].includes(s)},d=>viewer.setDirection(d.direction))
    register('kf:fov',{fov:s=>s==='auto' || Number.isFinite(s)},d=>viewer.setFOV(d.fov))
    register('kf:reset-camera',{},()=>viewer.reset())
    register('kf:part',{index,visible:flag},d=>viewer.setPartVisible(d.index,d.visible))
    register('kf:morph',{index,value:Number.isFinite},d=>viewer.setMorph(d.index,d.value))
    register('kf:reset-morphs',{},()=>viewer.resetMorphs())
    register('kf:clip',{index},d=>viewer.setClip(d.index))
    register('kf:play',{},()=>viewer.play())
    register('kf:play-all',{},()=>viewer.playAll())
    register('kf:pause',{},()=>viewer.pause())
    register('kf:rest',{},()=>viewer.restPose())
    register('kf:seek',{seconds:Number.isFinite},d=>viewer.seek(d.seconds))
    register('kf:speed',{speed:Number.isFinite},d=>viewer.setSpeed(d.speed))
    register('kf:loop',{loop:flag},d=>viewer.setLoop(d.loop))
    // Return only bounded public values. Omit asset names, paths, URLs,
    // settings, file bytes, model text and parser diagnostics.
    register('kf:state',{},()=>({
      mode:viewer.mode, modes:viewer.model.modes, fov:viewer.fov,
      parts:viewer.parts.length, morphs:viewer.morphs.length, clips:viewer.clips.length,
      canPlayAll:viewer.canPlayAll, playback:viewer.playback, inspection:viewer.inspection,
    }),'kf:status')
  }

  async function receive(event) {
    if (event.origin!==parentOrigin || event.source!==parent || busy) return
    const data = event.data
    if (!object(data) || data.v!==1 || typeof data.type!=='string' ||
        !Number.isSafeInteger(data.id) || data.id<=last) return
    const keys = Object.keys(data).length
    if (data.type==='kf:load') {
      const explicit = Object.hasOwn(data,'format')
      if (keys!==(explicit?5:4) || (explicit && !extensions?.includes(data.format)) ||
          !(data.bytes instanceof ArrayBuffer) || !data.bytes.byteLength || data.bytes.byteLength>limits.file) return
      last = data.id
      busy = true
      try {
        await viewer.load(data.bytes,{format:explicit?data.format:'glb'})
        send({type:'kf:loaded',v:1,id:last})
      } catch {
        send({type:'kf:error',v:1,id:last})
      } finally {
        busy = false
      }
      return
    }
    const command = commands.get(data.type)
    if (!viewer.model || !command || keys!==3+command.fields.length ||
        !command.fields.every(([key,check])=>Object.hasOwn(data,key) && check(data[key]))) return
    last = data.id
    try {
      const result = command.run(data)
      const reply = {type:command.reply,v:1,id:last}
      if (command.reply==='kf:status') reply.state=result
      send(reply)
    } catch {
      send({type:'kf:error',v:1,id:last})
    }
  }

  window.addEventListener('pagehide',event=>{
    if (event.persisted) return
    life.abort()
    viewer?.destroy()
  })

  async function start() {
    // A cross-origin host may deny fullscreen. Some WebKit builds report
    // a policy violation even when reading document.fullscreenEnabled.
    const options = {
      entrance:true,
      fullscreen:parentOrigin === location.origin || mount.hasAttribute('data-fullscreen'),
    }
    if (mount.hasAttribute('data-formats')) {
      const {formats} = await import('./formats.js')
      extensions = formats.extensions
      options.importers = [formats]
    }
    if (mount.hasAttribute('data-inspector')) {
      const link = document.createElement('link')
      link.rel = 'stylesheet'
      link.href = new URL('./inspector.css',import.meta.url).href
      const styled = new Promise((resolve,reject)=>{
        link.onload=resolve
        link.onerror=reject
        document.head.append(link)
      })
      const [{installInspector}] = await Promise.all([import('./inspector.js'),styled])
      options.inspectorPanel = installInspector
    }
    if (life.signal.aborted) return
    viewer = createViewer(mount,options)
    window.addEventListener('message',receive,{signal:life.signal})
    send({type:'kf:ready',v:1})
  }
  start().catch(()=>send({type:'kf:unavailable',v:1}))
}
