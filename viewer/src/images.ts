// SPDX-License-Identifier: Apache-2.0
import { check, get, limits, viewBytes, type Parsed } from './gltf'
import { losesRGB, straightPNG } from './png'

// Read dimensions before asking the browser to allocate pixel storage.
// This is a budget guard, not a replacement for a sandboxed image decoder.
export function size(bytes: Uint8Array<ArrayBuffer>, type: string) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  check(bytes.length >= 24, 'image')
  if (type === 'image/avif') {
    // ISO BMFF. Inspect all image spatial extents, including grid tiles.
    // Use the largest dimensions as a conservative allocation bound.
    check(v.getUint32(4) === 0x66747970 && v.getUint32(8) === 0x61766966, 'image')
    let width = 0, height = 0, count = 0
    const boxes = (p: number, end: number, depth: number) => {
      while (p < end) {
        check(p + 8 <= end && ++count < 8192, 'image')
        const size = v.getUint32(p), type = v.getUint32(p + 4)
        const offset = size === 1 ? 16 : 8
        check(p + offset <= end, 'image')
        const next = size === 1 ? p + Number(v.getBigUint64(p + 8)) : size ? p + size : end
        p += offset
        check(next >= p && next <= end && type !== 0x6d6f6f76, 'image')
        if (type === [0x6d657461,0x69707270,0x6970636f][depth]) {
          boxes(p + (depth === 0 ? 4 : 0), next, depth + 1)
        } else if (depth === 3 && type === 0x69737065) {
          check(p + 12 <= next, 'image')
          width = Math.max(width, v.getUint32(p + 4))
          height = Math.max(height, v.getUint32(p + 8))
        }
        p = next
      }
    }
    boxes(0, v.byteLength, 0)
    check(width && height, 'image')
    return [width, height]
  }
  if (type === 'image/png') {
    check(v.getUint32(0) === 0x89504e47 && v.getUint32(4) === 0x0d0a1a0a &&
      v.getUint32(8) === 13 && v.getUint32(12) === 0x49484452, 'image')
    return [v.getUint32(16), v.getUint32(20)]
  }
  if (type === 'image/jpeg') {
    check(v.getUint16(0) === 0xffd8, 'image')
    let p = 2
    while (p + 9 < bytes.length) {
      check(bytes[p++] === 0xff, 'image')
      while (bytes[p] === 0xff) p++
      const marker = bytes[p++]
      check(marker !== 0xda && marker !== 0xd9 && p + 7 <= bytes.length, 'image')
      const length = v.getUint16(p)
      check(length >= 2 && p + length <= bytes.length, 'image')
      if (marker >= 0xc0 && marker <= 0xc3) return [v.getUint16(p + 5), v.getUint16(p + 3)]
      p += length
    }
  }
  if (type === 'image/webp') {
    check(v.getUint32(0) === 0x52494646 && v.getUint32(8) === 0x57454250 &&
      bytes.length >= 30, 'image')
    const tag = v.getUint32(12)
    if (tag === 0x56503858) {
      check(!(bytes[20] & 2), 'image')
      return [1 + (v.getUint32(24, true) & 0xffffff), 1 + (v.getUint32(26, true) >>> 8)]
    }
    if (tag === 0x5650384c) {
      const dims = v.getUint32(21, true)
      return [1 + (dims & 0x3fff), 1 + ((dims >>> 14) & 0x3fff)]
    }
    if (tag === 0x56503820) return [v.getUint16(26, true) & 0x3fff, v.getUint16(28, true) & 0x3fff]
  }
  check(false, type === 'image/ktx2' ? 'codec' : 'image')
}

export function imageSource(file: Parsed, index: number, maxEdge: number) {
  const image = get(file.json.images, index)
  const bytes = viewBytes(file, image.bufferView)
  const [width, height] = size(bytes, image.mimeType)
  const straight = image.mimeType === 'image/png' && bytes[24] === 8 &&
    (bytes[25] === 4 || bytes[25] === 6) && bytes[28] === 0
  check(width && height, 'image')
  check(Math.max(width, height) <= limits.dimension, 'limit')
  const ratio = Math.min(1, maxEdge / Math.max(width, height))
  const resizeWidth = Math.max(1, Math.round(width * ratio))
  const resizeHeight = Math.max(1, Math.round(height * ratio))
  return {
    width, height, bytes: bytes.byteLength, straight,
    async decode(fallback: boolean, signal: AbortSignal) {
      try {
        if (straight && fallback) {
          const image = await straightPNG(bytes, width, height, signal)
          if (ratio === 1) return image
          // Sample straight RGBA, including RGB under zero alpha.
          const pixels = new Uint8Array(resizeWidth * resizeHeight * 4)
          for (let y = 0; y < resizeHeight; y++) for (let x = 0; x < resizeWidth; x++) {
            const index = (Math.floor(y / ratio) * width + Math.floor(x / ratio)) * 4
            pixels.set(image.pixels.subarray(index, index + 4), (y * resizeWidth + x) * 4)
          }
          return { width: resizeWidth, height: resizeHeight, pixels }
        }
        const bitmap = await createImageBitmap(new Blob([bytes], { type: image.mimeType }), {
          colorSpaceConversion: 'none', premultiplyAlpha: 'none',
          ...(ratio < 1 ? { resizeWidth, resizeHeight, resizeQuality: 'high' } as const : {}),
        })
        if (bitmap.width === resizeWidth && bitmap.height === resizeHeight) return bitmap
        bitmap.close()
      } catch { /* Image decoders can include untrusted data in their errors. */ }
      check(false, image.mimeType === 'image/avif' ? 'avif' : 'image')
    },
  }
}

// createImageBitmap can't be cancelled. Share slots across replacements, and
// never start two decodes if their combined RGBA8 output would exceed 128 MiB.
export class Decoder {
  readonly parallel: number
  private active = 0
  private pixels = 0
  private waiting = new Set<() => void>()
  private probe?: Promise<boolean>

  constructor(concurrency?: 1 | 2) {
    const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 0
    const desktop = navigator.hardwareConcurrency >= 6 && memory >= 8 && matchMedia('(pointer:fine)').matches
    this.parallel = (concurrency ?? (desktop ? 2 : 1)) === 2 ? 2 : 1
  }

  fallback(gl: WebGL2RenderingContext) {
    return this.probe ??= losesRGB(gl)
  }

  async use(image: ReturnType<typeof imageSource>, signal: AbortSignal, fallback: boolean,
    upload: (b: ImageBitmap | Awaited<ReturnType<typeof straightPNG>>) => void) {
    const pixels = image.width * image.height
    while (this.active >= this.parallel || (this.active && this.pixels + pixels > 32 * 1024 ** 2)) {
      signal.throwIfAborted()
      await new Promise<void>(resolve => {
        const ready = () => {
          signal.removeEventListener('abort', ready)
          this.waiting.delete(ready)
          resolve()
        }
        this.waiting.add(ready)
        signal.addEventListener('abort', ready, { once: true })
      })
    }
    signal.throwIfAborted()
    this.active++
    this.pixels += pixels
    let bitmap
    try {
      bitmap = await image.decode(fallback, signal)
      signal.throwIfAborted()
      upload(bitmap)
    } finally {
      if (bitmap && 'close' in bitmap) bitmap.close()
      this.active--
      this.pixels -= pixels
      this.waiting.forEach(ready => ready())
    }
  }
}
