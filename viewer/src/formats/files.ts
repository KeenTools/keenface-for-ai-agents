// SPDX-License-Identifier: Apache-2.0
import { limits, ViewerError, type ModelInput } from '../api'

export function requireInput(ok: unknown, code: ViewerError['code'] = 'damaged'): asserts ok {
  if (!ok) throw new ViewerError(code)
}

export function integer(n: number) {
  requireInput(Number.isSafeInteger(n) && n >= 0)
  return n
}

export function budget(size: number, max: number = limits.file) {
  requireInput(integer(size) <= max, 'limit')
  return size
}

export async function bytes(input: ModelInput, signal: AbortSignal) {
  signal.throwIfAborted()
  const buffer = input instanceof Blob ? await input.arrayBuffer() : input
  signal.throwIfAborted()
  return new Uint8Array(buffer)
}

export const text = (value: Uint8Array) => new TextDecoder('utf-8', { fatal: true }).decode(value)
export const extension = (name: string) => /\.([a-z0-9]+)$/i.exec(name)?.[1].toLowerCase()

// Paths only identify supplied files. Never resolve a reference against the host page.
export function pathKey(name: string) {
  requireInput(typeof name === 'string' && name.length <= 2048 &&
    !/^[\\/]|[:\x00-\x1f]/.test(name), 'external')
  const parts: string[] = []
  for (const part of name.replaceAll('\\', '/').split('/')) {
    if (!part || part === '.') continue
    if (part === '..') requireInput(parts.pop(), 'external')
    else parts.push(part)
  }
  requireInput(parts.length, 'external')
  return parts.join('/').toLowerCase()
}

export function relativePath(name: string) {
  return name.slice(0, name.lastIndexOf('/') + 1)
}

export class Files {
  private readonly paths = new Map<string, File>()
  private readonly names = new Map<string, File | null>()
  private readonly flat: boolean
  readonly directory: string

  constructor(input: ModelInput, name: string, local: readonly File[], readonly signal: AbortSignal,
    fromArchive = false) {
    // A caller can override the display name without relocating the actual file.
    const main = input instanceof File ? input.webkitRelativePath || input.name || name : name
    this.directory = relativePath(pathKey(main))
    let flat = !fromArchive && !this.directory
    requireInput(Array.isArray(local), 'input')
    budget(local.length, 256)
    let total = budget(input instanceof Blob ? input.size : input.byteLength)
    for (const file of new Set(local)) {
      if (file === input) continue
      requireInput(file instanceof File, 'input')
      total = budget(total + file.size)
      const path = pathKey(file.webkitRelativePath || file.name)
      if (path.includes('/')) flat = false
      requireInput(!this.paths.has(path), 'external')
      this.paths.set(path, file)
      const base = path.split('/').pop()!
      this.names.set(base, this.names.has(base) ? null : file)
    }
    this.flat = flat
  }

  matching(pattern: RegExp) {
    return Array.from(this.paths.values()).filter(file => pattern.test(file.name))
  }

  find(url: string, directory = this.directory) {
    requireInput(typeof url === 'string' && !/[?#]/.test(url), 'external')
    let path: string
    try { path = decodeURIComponent(url) } catch { throw new ViewerError('external') }
    requireInput(!/^[\\/]/.test(path), 'external')
    const key = pathKey(directory + path)
    const exact = this.paths.get(key)
    if (exact) return exact
    // Only a flat picker loses directory names. Keep the null ambiguity marker
    // for material libraries, where an absent file can otherwise be skipped.
    const candidate = this.names.get(key.split('/').pop()!)
    return candidate && !this.flat ? undefined : candidate
  }

  resolve(url: string, directory?: string) {
    const file = this.find(url, directory)
    requireInput(file, 'external')
    return file
  }

  async resource(uri: string) {
    if (!uri.startsWith('data:')) return bytes(this.resolve(uri), this.signal)
    return dataBytes(uri)
  }
}

export function dataBytes(uri: string) {
  const comma = uri.indexOf(',')
  requireInput(comma > 0 && comma < 100 && /;base64$/i.test(uri.slice(0, comma)), 'external')
  const data = atob(uri.slice(comma + 1))
  const array = new Uint8Array(budget(data.length))
  for (let i = 0; i < array.length; i++) array[i] = data.charCodeAt(i)
  return array
}

export function imageType(data: Uint8Array) {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  requireInput(data.length >= 12, 'image')
  const tag = view.getUint32(0)
  if (tag === 0xab4b5458 && view.getUint32(4) === 0x203230bb && view.getUint32(8) === 0x0d0a1a0a) return 'image/ktx2'
  if (tag === 0x89504e47) return 'image/png'
  if ((tag >>> 16) === 0xffd8) return 'image/jpeg'
  if (tag === 0x52494646 && view.getUint32(8) === 0x57454250) return 'image/webp'
  if (view.getUint32(4) === 0x66747970 && view.getUint32(8) === 0x61766966) return 'image/avif'
  throw new ViewerError('image')
}
