// SPDX-License-Identifier: Apache-2.0
import { chunks, decode, identifier } from './preview.js'

// A single-preview subset of MCP Apps 2026-01-26. The UI handshake is
// separate from the MCP connection between the host and its server.
const protocolVersion = '2026-01-26'
const record = value => value !== null && typeof value === 'object' &&
  Object.getPrototypeOf(value) === Object.prototype
const success = value => record(value) && Array.isArray(value.content) && record(value._meta) &&
  (value.isError === undefined || value.isError === false)

export function connectPreview(peer, show, clear, progress) {
  const life = new AbortController()
  let phase = 'initialize'
  let pending, timer, transfer, stream
  const send = body => peer.send({ jsonrpc:'2.0', ...body })

  function stop(failed) {
    if (life.signal.aborted || (failed && phase === 'failed')) return
    clearTimeout(timer)
    clearTimeout(transfer)
    stream = pending = undefined
    // After a failure, stay available only to acknowledge teardown.
    if (!failed) life.abort()
    phase = 'failed'
    clear(failed)
  }

  function deadline(ms = 10_000) {
    clearTimeout(timer)
    timer = setTimeout(() => stop(true), ms)
  }

  function request(method, params) {
    pending = crypto.randomUUID()
    deadline()
    send({ id:pending, method, params })
  }

  function response(message) {
    if (pending === undefined || message.id !== pending) return
    pending = undefined
    const result = message.result
    if ('error' in message || 'params' in message || !record(result)) return stop(true)
    if (phase === 'initialize') {
      const { hostCapabilities, hostInfo, hostContext } = result
      if (result.protocolVersion !== protocolVersion || !record(hostCapabilities) || !record(hostInfo) ||
          typeof hostInfo.name !== 'string' || typeof hostInfo.version !== 'string' ||
          (hostContext !== undefined && !record(hostContext))) return stop(true)
      phase = 'selection'
      send({ method:'ui/notifications/initialized' })
      if (!record(hostCapabilities.serverTools)) return stop(true)
      deadline()
    } else if (phase === 'read') {
      if (!success(result)) return stop(true)
      try {
        let model
        if (__KF_MCP_CHUNKS__) {
          if (result.content.length) return stop(true)
          model = stream.accept(result._meta)
          if (!model) {
            const next = stream.request()
            progress(next.arguments.offset,next.arguments.total)
            return request('tools/call',next)
          }
          clearTimeout(transfer)
          stream = undefined
        } else {
          model = decode(result._meta.glbBase64).buffer
        }
        phase = 'render'
        deadline(__KF_MCP_CHUNKS__ ? 30_000 : 10_000)
        show(model).then(() => clearTimeout(timer), () => stop(true))
      } catch { stop(true) }
    }
  }

  function receive(message) {
    if (!record(message)) return
    if (!('method' in message)) return response(message)
    if (typeof message.method !== 'string' || 'result' in message || 'error' in message) return
    const { id, method, params } = message
    if (phase === 'initialize' && method !== 'ui/resource-teardown' &&
        method !== 'ui/notifications/tool-cancelled') return
    if (phase === 'failed' && method !== 'ui/resource-teardown') return
    if ('id' in message) {
      if (!Number.isSafeInteger(id) && !(typeof id === 'string' && id.length > 0 && id.length <= 128)) return
      if (method !== 'ui/resource-teardown') {
        return send({ id, error:{ code:-32601, message:'Method not found' } })
      }
      if (params !== undefined && !record(params)) {
        return send({ id, error:{ code:-32602, message:'Invalid params' } })
      }
      stop(false)
      return send({ id, result:{} })
    }
    if (method === 'ui/notifications/tool-cancelled') return stop(true)
    if (phase !== 'selection' || method !== 'ui/notifications/tool-result') return
    if (!success(params)) return stop(true)
    phase = 'read'
    if (__KF_MCP_CHUNKS__) {
      try {
        stream = chunks(params._meta)
        transfer = setTimeout(() => stop(true), 90_000)
        request('tools/call',stream.request())
      } catch { stop(true) }
    } else {
      const { selection } = params._meta
      if (!identifier(selection)) return stop(true)
      request('tools/call', { name:'read_glb_preview', arguments:{ selection } })
    }
  }

  peer.listen(receive, life.signal)
  window.addEventListener('pagehide', event => {
    if (!event.persisted) stop(false)
  }, { signal:life.signal })
  request('ui/initialize', {
    protocolVersion, appInfo:{ name:'GLB preview', version:'0.0.0' }, appCapabilities:{},
  })
}
