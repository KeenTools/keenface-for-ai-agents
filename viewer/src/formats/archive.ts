// SPDX-License-Identifier: Apache-2.0
import { unzipSync } from 'three/addons/libs/fflate.module.js'
import { limits } from '../api'
import { budget, pathKey, requireInput, text } from './files'

// fflate runs the filter before allocating each entry's output buffer. Apply
// the same checks to archives an addon will subsequently open internally.
export function unpack(data: Uint8Array<ArrayBuffer>) {
  const names = new Set<string>()
  let total = 0
  return unzipSync(data, {
    filter({ name, size, originalSize, compression }) {
      budget(names.size + 1, 256)
      total = budget(total + originalSize)
      requireInput((compression === 0 && size === originalSize) || compression === 8)
      const key = pathKey(name)
      requireInput(!names.has(key) && !/(^|[\\/])\.\.([\\/]|$)/.test(name) &&
        !Object.hasOwn(Object.prototype, key), 'external')
      names.add(key)
      return !name.endsWith('/')
    },
  })
}

export function checkXML(source: string) {
  requireInput(!/<!\s*(?:DOCTYPE|ENTITY)\b|blob:/i.test(source), 'external')
  return source
}

function layer(data: Uint8Array) {
  if (text(data.subarray(0, 8)) !== 'PXR-USDC') {
    const source = text(data)
    requireInput(/^\s*#usda\s/.test(source), 'format')
    requireInput(!/blob:/i.test(source), 'external')
    return
  }
  // Crate files store compressed token and index tables. Limit each declared
  // count even when the file is a small member of a USDZ archive.
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const uint = (offset: number) => Number(view.getBigUint64(offset, true))
  const toc = budget(uint(16), data.length)
  const count = budget(uint(toc), 64)
  requireInput(toc + 8 + count * 32 <= data.length)
  for (let i = 0; i < count; i++) {
    const p = toc + 8 + i * 32
    const name = text(data.subarray(p, p + 16)).split('\0')[0]
    const start = uint(p + 16), size = uint(p + 24)
    requireInput(start + size <= data.length)
    if (name === 'TOKENS') budget(uint(start + 8), limits.json)
    if (name === 'TOKENS' || name === 'PATHS' ||
      (data[9] >= 4 && ['FIELDS', 'FIELDSETS', 'SPECS'].includes(name))) {
      budget(uint(start), 1_000_000)
    }
  }
}

export function checkPackage(data: Uint8Array<ArrayBuffer>, threeMF: boolean,
  image: (data: Uint8Array<ArrayBuffer>) => void) {
  if (!threeMF && !(data[0] === 0x50 && data[1] === 0x4b)) {
    layer(data)
    return
  }
  for (const [name, entry] of Object.entries(unpack(data))) {
    if (threeMF && /\.(model|rels|xml)$/i.test(name)) checkXML(text(entry))
    else if (!threeMF && /\.usd[ac]?$/i.test(name)) layer(entry)
    else if (/\.(png|jpe?g|avif|webp)$/i.test(name) || (threeMF && /^3D\/Textures?\//i.test(name))) {
      image(new Uint8Array(entry.buffer as ArrayBuffer, entry.byteOffset, entry.byteLength))
    }
  }
}
