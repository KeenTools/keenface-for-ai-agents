// SPDX-License-Identifier: Apache-2.0
// One self-contained GLB from the fixed service endpoint. The host and the
// service have separate origins. Neither can be selected by a tool result.
import {createViewer} from '../../dist/viewer.js'
import {installInspector} from '../../dist/inspector.js'
import {pinned} from './transport.js'
import {hostDisplay} from './display.js'

const stage = document.querySelector('main')
const endpoint = document.querySelector('meta[name="viewer-endpoint"]').content
const protocolVersion = '2026-01-26'
const requestId = crypto.randomUUID()
const maxBytes = 96 * 1024 ** 2
// A regular touch rail needs 66px, even after a resize down to 248px.
const controlInset = span => Math.min(.3*span,Math.max(68,.11*span))
const record = value => value !== null && typeof value === 'object' &&
  Object.getPrototypeOf(value) === Object.prototype
const headId = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value)
const life = new AbortController()
const transfer = new AbortController()
const display = hostDisplay(stage,send)
let peer, viewer, timer, expires, tool, selection
let phase = 'initialize'

function message(text,role) {
  const p = document.createElement('p')
  p.setAttribute('role',role)
  p.textContent = text
  stage.replaceChildren(p)
}

function stop(failed) {
  if (life.signal.aborted || (failed && phase === 'failed')) return
  phase = 'failed'
  clearTimeout(timer)
  transfer.abort()
  display.dispose()
  viewer?.destroy()
  viewer = undefined
  // A failed frame may still receive a teardown request from the host.
  if (failed) message('3D view unavailable. Ask to show this head again or open Studio.','alert')
  else {
    life.abort()
    stage.replaceChildren()
  }
}

function send(body) {
  peer.send({jsonrpc:'2.0',...body})
}

function hostContext(context) {
  const name = context.toolInfo?.tool?.name
  if (phase === 'waiting' && typeof name === 'string') {
    if (tool !== undefined && name !== tool) return stop(true)
    tool = name
  }
  display.update(context)
}

function grant(result) {
  if (!record(result) || !Array.isArray(result.content) || !record(result._meta) ||
      (result.isError !== undefined && result.isError !== false)) return
  // A direct selection must match. A host that never sent tool input can
  // still deliver a legacy ticket without structured content.
  const data = result.structuredContent
  if (selection) {
    // A retry creates a new head. Bind its receipt to the original failure.
    // Only use retry-specific arguments when the host omitted the tool name.
    const retry = tool === 'retry_failed_head' || (tool === undefined && selection.retry)
    if (!headId(data?.headId) || (retry ? data.retryOf : data.headId) !== selection.id) return
  }
  if (data !== undefined && (!record(data) || 'error' in data || 'gate' in data || 'ticket' in data ||
      ('interactive' in data && data.interactive !== true) ||
      ('downloadsUnlocked' in data && data.downloadsUnlocked !== true) ||
      ('downloads' in data && (!record(data.downloads) || data.downloads.unlocked !== true)) ||
      ('status' in data && (!record(data.status) || data.status.state !== 'ready' ||
        data.status.downloadsUnlocked !== true)) ||
      ('poster' in data && !data.status))) return
  const {ticket} = result._meta
  if (typeof ticket !== 'string' || !/^[a-zA-Z0-9_-]{32,2048}$/.test(ticket)) return
  if (result.content.some(item=>typeof item?.text==='string' && item.text.includes(ticket))) return
  return ticket
}

async function render(ticket) {
  message('Loading 3D preview…','status')
  expires = Date.now()+90_000
  timer = setTimeout(()=>stop(true),90_000)
  const reply = await fetch(endpoint,{
    method:'POST',credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',
    cache:'no-store',signal:transfer.signal,headers:{Authorization:'Bearer '+ticket}
  })
  const type = reply.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
  if (reply.status !== 200 || type !== 'model/gltf-binary' || !reply.body) throw Error()
  // Fetch exposes decoded bytes. Content-Length may describe a compressed
  // representation, so use it only for an early upper bound.
  const length = reply.headers.get('content-length')
  if (length !== null && (!/^\d+$/.test(length) || +length > maxBytes)) throw Error()
  const reader = reply.body.getReader()
  const chunks = []
  let total = 0
  for (;;) {
    const {done,value} = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > maxBytes) throw Error()
    chunks.push(value)
  }
  if (total < 28 || total % 4) throw Error()
  if (transfer.signal.aborted) return
  const model = new Blob(chunks,{type:'model/gltf-binary'})
  chunks.length = 0
  stage.replaceChildren()
  viewer = createViewer(stage,{
    wheel:'focus',fullscreen:false,imageConcurrency:1,maxTextureSize:2048,
    padding(w,h) {
      const right = controlInset(w)
      return {left:Math.min(right,Math.max(.05*w,(w-300)*.31)),right,
        top:.05*h,bottom:controlInset(h)}
    },
    inspectorPanel:__KF_MCP_INSPECTOR__ ? installInspector : undefined,
  })
  await viewer.load(model,{format:'glb',profile:'portrait',normalY:'auto'})
  if (transfer.signal.aborted) return
  display.attach(viewer.canvas)
  clearTimeout(timer)
  expires = undefined
}

function receive(msg) {
  if (!record(msg)) return
  const {id,method,params,result} = msg
  if (!('method' in msg)) {
    if (phase !== 'initialize') return display.reply(msg)
    if (id !== requestId) return
    if ('error' in msg || 'params' in msg || !record(result) ||
        result.protocolVersion !== protocolVersion || !record(result.hostCapabilities) ||
        !record(result.hostInfo) || typeof result.hostInfo.name !== 'string' ||
        typeof result.hostInfo.version !== 'string' ||
        !record(result.hostContext)) return stop(true)
    clearTimeout(timer)
    phase = 'waiting'
    // A host can restore a conversation long after the first result was due.
    // Only start the transfer deadline once the actual ticket arrives.
    timer = setTimeout(()=>message('Still waiting for the 3D preview…','status'),75_000)
    send({method:'ui/notifications/initialized'})
    hostContext(result.hostContext)
    return
  }
  if (typeof method !== 'string' || 'result' in msg || 'error' in msg) return
  if (phase === 'failed' && method !== 'ui/resource-teardown') return
  if ('id' in msg) {
    if (!Number.isSafeInteger(id) && !(typeof id === 'string' && id.length && id.length <= 128)) return
    if (method !== 'ui/resource-teardown' && method !== 'ping') {
      return send({id,error:{code:-32601,message:'Method not found'}})
    }
    if (params !== undefined && !record(params)) return send({id,error:{code:-32602,message:'Invalid params'}})
    if (method === 'ui/resource-teardown') stop(false)
    return send({id,result:{}})
  }
  if (method === 'ui/notifications/tool-cancelled') return stop(true)
  if (method === 'ui/notifications/host-context-changed' && phase !== 'initialize' && record(params))
    return hostContext(params)
  if (phase === 'waiting' && method === 'ui/notifications/tool-input') {
    const args = params?.arguments
    if (record(args) && 'head_id' in args) {
      const id = args.head_id
      const retry = 'expected_build_kind' in args || 'switch_to_reference_mode' in args
      if (!headId(id) || (selection && (selection.id !== id || selection.retry !== retry))) return stop(true)
      selection = {id,retry}
    }
    return
  }
  if (phase !== 'waiting' || method !== 'ui/notifications/tool-result') return
  const ticket = grant(params)
  if (!ticket) return stop(true)
  phase = 'render'
  clearTimeout(timer)
  render(ticket).catch(()=>stop(true))
}

if (window === parent || !endpoint.startsWith('https://') || !URL.canParse(endpoint) ||
    endpoint !== new URL(endpoint).origin+'/mcp/viewer') stop(true)
else {
  peer = pinned(parent,__KF_MCP_HOST__)
  peer.listen(receive,life.signal)
  window.addEventListener('pagehide',event=>{
    if (!event.persisted) stop(false)
  },{signal:life.signal})
  window.addEventListener('pageshow',()=>{
    if (expires && Date.now() >= expires) stop(true)
  },{signal:life.signal})
  timer = setTimeout(()=>stop(true),15_000)
  send({id:requestId,method:'ui/initialize',params:{
    protocolVersion,appInfo:{name:'KeenFace Viewer',version:'1.0.0'},
    appCapabilities:{availableDisplayModes:['inline','fullscreen']},
  }})
}
