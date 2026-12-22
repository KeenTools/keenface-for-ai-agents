// SPDX-License-Identifier: Apache-2.0
// A host-proxied, single-view GLB. The server fixes the endpoint in the HTML.
// Only the initial capability handshake is sent before pinning the parent.
import {createViewer} from '../../dist/viewer.js'
import {installInspector} from '../../dist/inspector.js'

const stage = document.querySelector('main')
const endpoint = document.querySelector('meta[name="viewer-endpoint"]').content
const requestId = crypto.randomUUID()
const life = new AbortController()
let peer, viewer, started = false
let timer = setTimeout(fail,15000)
function dispose() {
  clearTimeout(timer)
  life.abort()
  viewer?.destroy()
  viewer = undefined
  stage.replaceChildren()
}
function fail() {
  if (life.signal.aborted) return
  dispose()
  stage.textContent = '3D view unavailable. Ask to show this head again or open Studio.'
}
function send(message) {
  parent.postMessage({jsonrpc:'2.0',...message},peer || '*')
}
async function render(ticket) {
  if (typeof ticket !== 'string' || !/^[a-zA-Z0-9_-]{32,2048}$/.test(ticket)) throw Error()
  clearTimeout(timer)
  timer = setTimeout(fail,90000)
  const reply = await fetch(endpoint,{
    method:'POST',credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',
    cache:'no-store',signal:life.signal,headers:{Authorization:'Bearer '+ticket}
  })
  if (!reply.ok || reply.headers.get('content-type')!=='model/gltf-binary') throw Error()
  const reader = reply.body.getReader()
  const chunks = []
  let total = 0
  for (;;) {
    const {done,value} = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > 96*1024**2) {
      await reader.cancel()
      throw Error()
    }
    chunks.push(value)
  }
  const bytes = await new Blob(chunks).arrayBuffer()
  chunks.length = 0
  if (life.signal.aborted) return
  stage.replaceChildren()
  viewer = createViewer(stage,{wheel:'focus',fullscreen:false,inspectorPanel:installInspector,
    imageConcurrency:1,maxTextureSize:2048})
  await viewer.load(bytes,{format:'glb',profile:'portrait',normalY:'up'})
  clearTimeout(timer)
}
function receive(event) {
  const msg = event.data
  if (event.source!==parent || msg?.jsonrpc!=='2.0' || (peer && event.origin!==peer)) return
  if (!peer) {
    if (msg.id!==requestId || !msg.result?.protocolVersion || !event.origin.startsWith('https://')) return
    peer = event.origin
    send({method:'ui/notifications/initialized'})
    send({method:'ui/notifications/size-changed',params:{height:440}})
    return
  }
  if (msg.method==='ui/resource-teardown') {
    dispose()
    send({id:msg.id,result:{}})
    window.removeEventListener('message',receive)
  } else if (msg.method==='ui/notifications/tool-cancelled') dispose()
  else if (!started && !life.signal.aborted && msg.method==='ui/notifications/tool-result') {
    started = true
    if (msg.params?.isError) return fail()
    render(msg.params?._meta?.ticket).catch(fail)
  }
}
if (window===parent) fail()
else {
  window.addEventListener('message',receive)
  window.addEventListener('pagehide',dispose,{once:true})
  send({id:requestId,method:'ui/initialize',params:{protocolVersion:'2026-01-26',
    appInfo:{name:'KeenFace Viewer',version:'1.0.0'},appCapabilities:{}}})
}
