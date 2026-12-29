// SPDX-License-Identifier: Apache-2.0
import { AppBridge } from '@modelcontextprotocol/ext-apps/app-bridge'
import { parseJSONRPCMessage } from '@modelcontextprotocol/client'
import { pinned } from './transport.js'

// A local File lets the fixture exercise large models without constructing
// one base64 string for the entire file. Each range is encoded separately.
async function encode(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  if (bytes.toBase64) return bytes.toBase64()
  let raw = ''
  for (let i=0; i<bytes.length; i+=16384) {
    raw += String.fromCharCode(...bytes.subarray(i,i+16384))
  }
  return btoa(raw)
}

// Local Playwright fixture only. The distributed HTML has no host or SDK.
// A real server must authorize every range against the current user.
window.startExample = async (model, options = {}) => {
  const selection = crypto.randomUUID()
  const snapshot = crypto.randomUUID()
  const size = 3 * 1024 ** 2
  const total = model instanceof Blob ? model.size :
    3 * model.length / 4 - (model.endsWith('==') ? 2 : model.endsWith('=') ? 1 : 0)
  let offset = 0, authorized = false
  const child = new URL('https://viewer.example/widget')
  const frame = document.querySelector('iframe')
  const wire = pinned(frame.contentWindow, child.origin)
  const life = new AbortController()
  const state = { methods:[], reads:0, initialized:0 }
  const bridge = new AppBridge(null, { name:'Local test', version:'0.0.0' },
    options.unsupported ? {} : { serverTools:{} })

  // Intercept only selected replies for fault and race tests. Record method
  // names and request IDs, never the selection, GLB or host error text.
  let held
  const transport = {
    async start() {
      wire.listen(data => {
        let message
        try { message = parseJSONRPCMessage(data) } catch { return }
        if (message.method) state.methods.push(message.method)
        if (message.method === 'ui/initialize') {
          state.initialize = message.id
          state.protocol = message.params.protocolVersion
          state.capabilities = message.params.appCapabilities
        }
        if (message.method === 'tools/call') state.read = message.id
        if (message.id === 'probe') {
          state.rejected = message.error?.code
          return
        }
        transport.onmessage?.(message)
      }, life.signal)
    },
    async send(message) {
      const step = message.id !== undefined &&
        (message.id === state.initialize ? 'initialize' : message.id === state.read ? 'read' : null)
      if (step && options.error === step) {
        message = { jsonrpc:'2.0', id:message.id, error:{ code:-32000, message:'Private host error' } }
      }
      if (step === 'initialize' && options.protocol) message.result.protocolVersion = options.protocol
      if (step === 'read' && options.conflict) message.error = { code:-32000, message:'Conflicting result' }
      if (step && options.hold === step && (step !== 'read' || state.reads === (options.atRead ?? 1))) {
        held = message
        state.waiting = step
        return
      }
      wire.send(message)
    },
    async close() {
      life.abort()
      transport.onclose?.()
    },
  }

  bridge.oninitialized = () => { state.initialized++ }
  bridge.oncalltool = async ({ name, arguments:args }) => {
    state.reads++
    const denied = {isError:true,content:[]}
    const fault = state.reads === (options.atRead ?? 1)
    if (!authorized || args?.selection !== selection || (fault && options.denied)) return denied
    if (options.chunks) {
      const length = Math.min(total-offset,size)
      if (name !== 'read_glb_preview_chunk' || Object.keys(args).length !== 5 ||
          args.snapshot !== snapshot || args.total !== total || args.offset !== offset ||
          args.length !== length || length <= 0 || total > 96 * 1024 ** 2) return denied
      // Only this fixture accepts pre-encoded test strings. All nonterminal
      // ranges are multiples of three bytes, hence of four base64 characters.
      const glbBase64 = model instanceof Blob
        ? await encode(model.slice(offset,offset+length))
        : model.slice(offset/3*4,offset/3*4+4*Math.ceil(length/3))
      if (!authorized) return denied
      const meta = {selection,snapshot,total,offset,length,glbBase64}
      offset += length
      if (fault) Object.assign(meta,options.replyPatch)
      return {content:fault && options.extraContent ? [{type:'text',text:'Unexpected'}] : [],_meta:meta}
    }
    // Test strings include malformed and oversized replies for the compact
    // widget. Do not start encoding an oversized local file.
    if (state.reads !== 1 || name !== 'read_glb_preview' || Object.keys(args).length !== 1 ||
        (model instanceof Blob && total > size)) return denied
    const glbBase64 = model instanceof Blob ? await encode(model) : model
    if (!authorized) return denied
    return { content:[], _meta:{ glbBase64 } }
  }

  window.example = {
    state,
    release() {
      wire.send(held)
      held = state.waiting = undefined
    },
    async grant() {
      await bridge.sendToolInput({ arguments:{} })
      authorized = !options.failed
      const meta = { selection:options.invalid ? '!' : selection }
      if (options.chunks) Object.assign(meta,{snapshot,total})
      Object.assign(meta,options.grantPatch)
      await bridge.sendToolResult({ content:[{ type:'text', text:'A preview is available.' }],
        isError:options.failed === true, _meta:meta })
    },
    cancel() { authorized = false; return bridge.sendToolCancelled({ reason:'Cancelled' }) },
    teardown() { authorized = false; return bridge.teardownResource({}, { timeout:3000 }) },
    close() { authorized = false; return bridge.close() },
  }
  await bridge.connect(transport)
  frame.src = child.href
}
