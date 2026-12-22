// SPDX-License-Identifier: Apache-2.0
// Optional Node.js example. Keep this file and the API key on the server.
// The calling application must authorize the user for this particular head.
import { setTimeout as sleep } from 'node:timers/promises'

const api = 'https://api.keenface.ai/v2/heads/'
const maxFile = 192 * 1024 ** 2

// Enforce a limit even for a missing Content-Length or a compressed response.
async function bytes(response, limit) {
  if (!response.body || Number(response.headers.get('content-length')) > limit) {
    await response.body?.cancel()
    throw Error('Missing or oversized response')
  }
  const parts = []
  let length = 0
  for await (const part of response.body) {
    length += part.byteLength
    if (length > limit) throw Error('Oversized response')
    parts.push(part)
  }
  return Buffer.concat(parts,length)
}

function seconds(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 900) {
    throw Error('Retry later with the same head ID')
  }
  return Math.max(6,value)
}

// The optional transport is for deterministic offline tests. Never accept it
// or the download origins from a browser request.
export async function readHead(id, {apiKey, assetOrigins, signal}, {get=fetch, wait=sleep}={}) {
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,256}$/.test(id) ||
      typeof apiKey !== 'string' || !apiKey || !Array.isArray(assetOrigins) || !assetOrigins.length) {
    throw Error('Configure a head ID, API key and trusted download origins')
  }
  const timeout = AbortSignal.timeout(15*60*1000)
  const stop = signal ? AbortSignal.any([signal,timeout]) : timeout
  const options = {signal:stop, credentials:'omit', redirect:'error', cache:'no-store'}
  const pause = n => wait(1000*seconds(n), undefined, {signal:stop})
  async function request(url, authenticated=false) {
    stop.throwIfAborted()
    try {
      return await get(url, authenticated ?
        {...options, headers:{Authorization:'Bearer '+apiKey}} : options)
    } catch {
      stop.throwIfAborted()
      throw Error('Request failed. Resume from the saved head ID.')
    }
  }
  async function json(path) {
    for (;;) {
      const r = await request(api+id+path,true)
      if (r.status === 429 || r.status === 503) {
        await r.body?.cancel()
        await pause(Number(r.headers.get('retry-after') ?? 10))
        continue
      }
      if (!r.ok) {
        await r.body?.cancel()
        throw Error('KeenFace API request failed (HTTP '+r.status+')')
      }
      const payload = await bytes(r,1024**2)
      try { return JSON.parse(payload.toString('utf8')) }
      catch { throw Error('Unexpected API response') }
    }
  }

  let head
  do {
    head = await json('?wait=600')
    if (head?.id !== id) throw Error('Unexpected head')
  } while (head.status === 'queued' || head.status === 'running')
  if (head.status !== 'completed') throw Error('The head did not complete')

  for (;;) {
    const file = await json('/model?mesh_format=glb&blendshapes=arkit&texture=jpg')
    if (file?.event === 'retry-after') {
      await pause(file.data?.time_sec)
      continue
    }
    const href = file?.data?.url
    if (file?.event !== 'redirect' || typeof href !== 'string' || !URL.canParse(href)) {
      throw Error('Unexpected model response')
    }
    const url = new URL(href)
    if (url.protocol !== 'https:' || url.username || url.password || !assetOrigins.includes(url.origin)) {
      throw Error('Untrusted download origin')
    }
    // A fresh request, without authorization, immediately after getting the link.
    const response = await request(url)
    if (!response.ok) {
      await response.body?.cancel()
      throw Error('Request a fresh download using the same head ID')
    }
    const glb = await bytes(response,maxFile)
    if (glb.length < 28 || glb.readUInt32LE(0) !== 0x46546c67 || glb.readUInt32LE(4) !== 2 ||
        glb.readUInt32LE(8) !== glb.length) throw Error('Expected a complete GLB')
    return {glb, cameras:head.cameras ?? null, raw:head.settings?.texture === 'raw'}
  }
}
