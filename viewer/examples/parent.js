// SPDX-License-Identifier: Apache-2.0
const object = value => value !== null && typeof value === 'object' &&
  Object.getPrototypeOf(value) === Object.prototype
const exact = (obj,fields) => object(obj) && Object.keys(obj).length===Object.keys(fields).length &&
  Object.entries(fields).every(([key,check])=>Object.hasOwn(obj,key) && check(obj[key]))
const flag = value => typeof value === 'boolean'
const count = value => Number.isSafeInteger(value) && value>=0
const mode = value => typeof value === 'string' && /^[a-zA-Z]{1,32}$/.test(value)
const list = (items,max,check) => {
  if (!Array.isArray(items) || items.length>max || Object.keys(items).length!==items.length) return false
  for (let i=0;i<items.length;i++) if (!Object.hasOwn(items,i) || !check(items[i],i)) return false
  return true
}
function playback(p,{clips,canPlayAll}) {
  if (!object(p)) return false
  const fields = {
    clip:i=>clips ? count(i) && i<clips : i===-1,
    playing:value=>flag(value) && (!value || clips>0),
    time:t=>Number.isFinite(t) && t>=0 && (t===0 || clips>0),
    speed:s=>Number.isFinite(s) && s>=.05 && s<=8,loop:flag,
  }
  if (Object.hasOwn(p,'activeClips')) {
    // The viewer selects a unique, file-ordered group. Its clock belongs to a member.
    fields.activeClips = group=>canPlayAll && list(group,clips,
      (n,i)=>count(n) && n<clips && (!i || n>group[i-1])) && group.length>=2 && group.includes(p.clip)
  }
  return exact(p,fields)
}
const validState = value => exact(value,{
  mode, modes:items=>list(items,32,mode),
  fov:value=>value==='auto' || Number.isFinite(value) && value>=10 && value<=90,
  parts:count, morphs:count, clips:n=>count(n) && n<=4096,
  canPlayAll:enabled=>flag(enabled) && (!enabled || value.clips>=2),
  playback:p=>playback(p,value),
  inspection:p=>exact(p,{
    explode:Number.isFinite,turntable:Number.isFinite,skeleton:flag,weights:flag,checker:flag,
    wireOverlay:flag,hasSkeleton:flag,hasWeights:flag,
  }),
})

/** Connect a mounted iframe to a deployer-chosen URL. Await each operation
 * before sending another. Only the child document can enable capabilities. */
export function connectFrame(frame,src=new URL('./frame.html',import.meta.url),timeout=15000) {
  const url = new URL(src,document.baseURI)
  if (!frame?.contentWindow || !['https:','http:'].includes(url.protocol) || url.username || url.password ||
      !Number.isSafeInteger(timeout) || timeout<1) throw Error('Invalid viewer frame configuration.')
  let id = 0, pending, closed = false

  function settle(error,value) {
    if (!pending) return
    const {resolve,reject,timer} = pending
    pending = undefined
    clearTimeout(timer)
    if (error) reject(error)
    else resolve(value)
  }
  function destroy() {
    closed = true
    window.removeEventListener('message',receive)
    window.removeEventListener('pagehide',hide)
    settle(Error('Viewer frame disconnected.'))
  }
  function hide(event) {
    if (!event.persisted) destroy()
  }
  function wait(reply,id) {
    return new Promise((resolve,reject)=>{
      const timer = setTimeout(()=>{
        settle(Error('Viewer frame timed out. Check the child capabilities and origin.'))
        destroy()
      },timeout)
      pending = {resolve,reject,timer,reply,id}
    })
  }
  function receive(event) {
    if (!pending || event.origin!==url.origin || event.source!==frame.contentWindow) return
    const data = event.data
    if (!object(data) || data.v!==1) return
    const keys = Object.keys(data).length
    if (!pending.id) {
      if (keys!==2) return
      if (data.type==='kf:ready') settle()
      else if (data.type==='kf:unavailable') {
        settle(Error('Viewer frame unavailable.'))
        destroy()
      }
      return
    }
    if (data.id!==pending.id) return
    if (data.type==='kf:error' && keys===3) return settle(Error('Viewer frame rejected the request.'))
    if (data.type!==pending.reply) return
    if (data.type==='kf:status') {
      if (keys===4 && validState(data.state)) settle(null,data.state)
    } else if (keys===3) settle()
  }

  window.addEventListener('message',receive)
  window.addEventListener('pagehide',hide)
  const ready = wait('kf:ready',0)
  frame.src = url.href

  async function send(type,fields={},reply='kf:updated',transfer=[]) {
    await ready
    if (closed || !frame.contentWindow) throw Error('Viewer frame disconnected.')
    if (pending) throw Error('Wait for the current viewer request to finish.')
    const result = wait(reply,++id)
    try {
      frame.contentWindow.postMessage({type,v:1,id,...fields},url.origin,transfer)
    } catch (error) { settle(error) }
    return result
  }

  return {
    ready, destroy,
    load(bytes,format) {
      if (!(bytes instanceof ArrayBuffer) || !bytes.byteLength || bytes.byteLength>192*1024**2)
        return Promise.reject(Error('Supply a nonempty model buffer up to 192 MiB.'))
      // Transfer ownership of this exact byte range. Never send a URL or credentials.
      return send('kf:load',format===undefined?{bytes}:{bytes,format},'kf:loaded',[bytes])
    },
    setLighting:patch=>send('kf:lighting',{patch},'kf:lit'),
    resetLighting:()=>send('kf:reset-lighting',{},'kf:lit'),
    importSettings:json=>send('kf:settings',{json}),
    resetSettings:()=>send('kf:reset-settings'),
    setMode:mode=>send('kf:mode',{mode}),
    setDirection:direction=>send('kf:direction',{direction}),
    setFOV:fov=>send('kf:fov',{fov}),
    resetCamera:()=>send('kf:reset-camera'),
    setInspection:patch=>send('kf:inspect',{patch}),
    setPartVisible:(index,visible)=>send('kf:part',{index,visible}),
    setMorph:(index,value)=>send('kf:morph',{index,value}),
    resetMorphs:()=>send('kf:reset-morphs'),
    setClip:index=>count(index) ? send('kf:clip',{index}) : Promise.reject(Error('Invalid clip index.')),
    play:()=>send('kf:play'),
    playAll:()=>send('kf:play-all'),
    pause:()=>send('kf:pause'),
    restPose:()=>send('kf:rest'),
    seek:seconds=>Number.isFinite(seconds) ? send('kf:seek',{seconds}) : Promise.reject(Error('Invalid time.')),
    setSpeed:speed=>Number.isFinite(speed) ? send('kf:speed',{speed}) : Promise.reject(Error('Invalid speed.')),
    setLoop:loop=>flag(loop) ? send('kf:loop',{loop}) : Promise.reject(Error('Invalid loop flag.')),
    getState:()=>send('kf:state',{},'kf:status'),
  }
}

// Only the tagged example auto-starts. An application can import connectFrame
// from this module and pass its own iframe and local bytes instead.
const example = document.querySelector('iframe[data-kf-example]')
if (example) {
  const status = document.querySelector('[data-kf-status]')
  const life = new AbortController()
  const timer = setTimeout(()=>life.abort(),15000)
  window.addEventListener('pagehide',event=>{ if (!event.persisted) life.abort() })
  let client
  try {
    client = connectFrame(example)
    await client.ready
    const response = await fetch('./orbit-35.glb',{
      credentials:'omit',referrerPolicy:'no-referrer',signal:life.signal,
    })
    if (!response.ok) throw Error()
    await client.load(await response.arrayBuffer())
    status.textContent=''
  } catch {
    client?.destroy()
    status.textContent='Preview unavailable. Open the GLB locally.'
  } finally { clearTimeout(timer) }
}
