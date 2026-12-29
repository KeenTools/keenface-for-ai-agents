// SPDX-License-Identifier: Apache-2.0
const messages = {
  'photo-input': 'Provide a valid, still JPEG, PNG or WebP photo.',
  'photo-limit': 'The photo exceeds the file size or resolution limit.',
  'photo-aspect': 'The oriented photo does not match the camera aspect ratio.',
  'photo-decode': 'The browser could not decode this photo.',
}

export type PhotoErrorCode = keyof typeof messages

export class PhotoError extends Error {
  constructor(readonly code: PhotoErrorCode) {
    super(messages[code])
    this.name = 'PhotoError'
  }
}

function check(ok: unknown, code: PhotoErrorCode = 'photo-input'): asserts ok {
  if (!ok) throw new PhotoError(code)
}

// Only the primary TIFF directory describes this image. Never follow thumbnail
// or maker-note pointers, and keep all offsets inside the metadata segment.
function orientation(tiff: DataView) {
  const le = tiff.getUint16(0) === 0x4949
  check((le || tiff.getUint16(0) === 0x4d4d) && tiff.getUint16(2, le) === 42)
  const ifd = tiff.getUint32(4, le)
  const end = ifd + 2 + tiff.getUint16(ifd, le) * 12
  check(ifd >= 8 && !(ifd & 1) && end + 4 <= tiff.byteLength)
  let value = 0
  for (let p = ifd + 2; p < end; p += 12) {
    if (tiff.getUint16(p, le) !== 0x112) continue
    check(!value && tiff.getUint16(p + 2, le) === 3 && tiff.getUint32(p + 4, le) === 1)
    value = tiff.getUint16(p + 8, le)
    check(value >= 1 && value <= 8)
  }
  return value || 1
}

// The browser never sees a removed eXIf chunk. Verify its checksum here so
// that a damaged orientation byte cannot silently flip the photo.
function pngCRC(bytes: Uint8Array, from: number, to: number) {
  const lookup = new Uint32Array(256)
  for (let i = 0; i < lookup.length; i++) {
    let value = i
    for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0)
    lookup[i] = value
  }
  let crc = -1
  for (let i = from; i < to; i++) crc = (crc >>> 8) ^ lookup[(crc ^ bytes[i]) & 255]
  return ~crc >>> 0
}

// Check both container and coded dimensions before native decoding. Strip the
// orientation block so that exactly one transform is applied on all engines.
export function inspect(buffer: ArrayBuffer) {
  const v = new DataView(buffer)
  const bytes = new Uint8Array(buffer)
  const tag = (p: number) => String.fromCharCode(bytes[p], bytes[p+1], bytes[p+2], bytes[p+3])
  let width = 0, height = 0, turn = 1, chunks = 0
  let cut = 0, resume = 0
  let type: string

  function exif(start: number, p: number, end: number, next: number) {
    check(!cut)
    if (tag(p) === 'Exif') {
      check(v.getUint16(p + 4) === 0)
      p += 6
    }
    turn = orientation(new DataView(buffer, p, end - p))
    cut = start
    resume = next
  }

  if (v.getUint16(0) === 0xffd8) {
    type = 'image/jpeg'
    let p = 2
    for (;;) {
      const start = p
      check(++chunks <= 65536 && bytes[p++] === 0xff)
      while (bytes[p] === 0xff) p++
      const marker = bytes[p++]
      const length = v.getUint16(p)
      check(length >= 2 && p + length <= bytes.length)
      if (marker === 0xda) {
        check(length >= 8 && length === 6 + 2 * bytes[p + 2])
        break
      }
      check(marker !== 0xd9 && marker !== 0xd8)
      if (marker === 0xe1 && tag(p + 2) === 'Exif') exif(start, p + 2, p + length, p + length)
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xcc) {
        check(marker <= 0xc3 && !width && length >= 11 && length === 8 + 3 * bytes[p + 7])
        width = v.getUint16(p + 5)
        height = v.getUint16(p + 3)
        check(width && height)
      }
      p += length
    }
  } else if (v.getUint32(0) === 0x89504e47 && v.getUint32(4) === 0x0d0a1a0a) {
    type = 'image/png'
    check(v.getUint32(8) === 13 && tag(12) === 'IHDR')
    check(pngCRC(bytes, 12, 29) === v.getUint32(29))
    width = v.getUint32(16)
    height = v.getUint32(20)
    let p = 33, pixels = false
    for (;;) {
      const name = tag(p + 4)
      const end = p + 8 + v.getUint32(p)
      check(++chunks <= 65536 && end + 4 <= bytes.length)
      check(name !== 'IHDR' && name !== 'acTL' && name !== 'fcTL' && name !== 'fdAT')
      if (name === 'eXIf') {
        check(pngCRC(bytes, p + 4, end) === v.getUint32(end))
        exif(p, p + 8, end, end + 4)
      }
      if (name === 'IDAT') pixels = true
      if (name === 'IEND') {
        check(pixels && end === p + 8)
        break
      }
      p = end + 4
    }
  } else {
    type = 'image/webp'
    check(tag(0) === 'RIFF' && tag(8) === 'WEBP' && v.getUint32(4, true) + 8 === bytes.length)
    let canvasW = 0, canvasH = 0
    for (let p = 12; p < bytes.length;) {
      const name = tag(p)
      const size = v.getUint32(p + 4, true)
      const data = p + 8, end = data + size, next = end + (size & 1)
      check(++chunks <= 65536 && next <= bytes.length && name !== 'ANIM' && name !== 'ANMF')
      if (name === 'VP8X') {
        check(p === 12 && size === 10 && !(bytes[data] & 2))
        canvasW = 1 + (v.getUint32(data + 4, true) & 0xffffff)
        canvasH = 1 + (v.getUint32(data + 6, true) >>> 8)
      }
      if (name === 'VP8 ') {
        check(!width && size >= 10 && (v.getUint32(data + 2) & 0xffffff) === 0x9d012a)
        width = v.getUint16(data + 6, true) & 0x3fff
        height = v.getUint16(data + 8, true) & 0x3fff
        check(width && height)
      }
      if (name === 'VP8L') {
        check(!width && size >= 5 && bytes[data] === 0x2f)
        const dimensions = v.getUint32(data + 1, true)
        width = 1 + (dimensions & 0x3fff)
        height = 1 + ((dimensions >>> 14) & 0x3fff)
      }
      if (name === 'EXIF') {
        check(canvasW)
        exif(p, data, end, next)
      }
      p = next
    }
    check(!canvasW || (width === canvasW && height === canvasH && (!(bytes[20] & 8) || cut)))
  }
  check(width && height)
  check(width * height <= 100_000_000 &&
    Math.max(width, height) <= (type === 'image/webp' ? 16384 : 12000), 'photo-limit')

  function source(privateCopy: boolean) {
    if (!cut) return new Blob([bytes], { type })
    // Firefox may reject JPEGs in which the first Blob part is just the SOI.
    const length = bytes.length - (resume - cut)
    const clean = privateCopy ? bytes.subarray(0, length) : new Uint8Array(length)
    if (!privateCopy) clean.set(bytes.subarray(0, cut))
    clean.set(bytes.subarray(resume), cut)
    if (type === 'image/webp') {
      new DataView(clean.buffer).setUint32(4, length - 8, true)
      clean[20] &= ~8 // clear VP8X EXIF flag
    }
    return new Blob([clean], { type })
  }
  return { width, height, turn, source, type }
}

export async function decodePhoto(input: Blob | ArrayBuffer, size: readonly [number, number],
  signal: AbortSignal, maximum = 4096): Promise<ImageBitmap> {
  let failure: PhotoErrorCode = 'photo-input'
  try {
    signal.throwIfAborted()
    check(input instanceof Blob || input instanceof ArrayBuffer)
    check(Number.isInteger(maximum) && maximum >= 1 && maximum <= 4096)
    const length = input instanceof Blob ? input.size : input.byteLength
    check(length > 0)
    check(length <= 64 * 1024 ** 2, 'photo-limit')
    check(Array.isArray(size) && size.length === 2)
    const [w, h] = size
    check(Number.isInteger(w) && Number.isInteger(h) && w > 0 && h > 0 && Math.max(w, h) <= 16384)
    const buffer = input instanceof Blob ? await input.arrayBuffer() : input
    signal.throwIfAborted()
    check(buffer instanceof ArrayBuffer && buffer.byteLength === length)
    const image = inspect(buffer)
    const turn = image.turn, swap = turn >= 5
    const iw = swap ? image.height : image.width, ih = swap ? image.width : image.height
    // Two resampling steps can round the short edge twice. Also cap the
    // relative error so a tiny thumbnail cannot slip through with a bad crop.
    const target = Math.max(w, h), original = Math.max(iw, ih)
    const delta = Math.abs(w * ih - h * iw)
    check(delta <= Math.max(target, original) * (target === original ? 1 : 2) &&
      100 * delta <= Math.max(w * ih, h * iw), 'photo-aspect')
    const long = Math.min(maximum, original, target)
    const width = Math.min(iw, Math.max(1, Math.round(w * long / target)))
    const height = Math.min(ih, Math.max(1, Math.round(h * long / target)))
    // Blob snapshots ArrayBuffer data synchronously before the first await.
    const source = image.source(input instanceof Blob)
    failure = 'photo-decode'
    return await orientedBitmap(source,turn,width,height,signal)
  } catch (error) {
    if (signal.aborted) throw new DOMException('Photo loading was canceled.', 'AbortError')
    throw new PhotoError(failure === 'photo-input' && error instanceof PhotoError ? error.code : failure)
  }
}

// Both calibrated photos and independent references use the same EXIF transform.
export async function orientedBitmap(source:Blob, turn:number, width:number, height:number, signal:AbortSignal) {
  let bitmap: ImageBitmap | undefined
  let canvas: OffscreenCanvas | HTMLCanvasElement | undefined
  const swap = turn >= 5, failure = 'photo-decode'
  const resizeWidth = swap ? height : width, resizeHeight = swap ? width : height
  try {
    bitmap = await createImageBitmap(source, { resizeWidth, resizeHeight, resizeQuality: 'high' })
    signal.throwIfAborted()
    check(bitmap.width === resizeWidth && bitmap.height === resizeHeight, failure)
    if (turn !== 1) {
      if (typeof OffscreenCanvas !== 'undefined') canvas = new OffscreenCanvas(width, height)
      else {
        canvas = document.createElement('canvas')
        canvas.width = width
        canvas.height = height
      }
      const ctx = canvas.getContext('2d')
      check(ctx && 'drawImage' in ctx, failure)
      const x = [2, 3, 6, 7].includes(turn) ? -1 : 1
      const y = [3, 4, 7, 8].includes(turn) ? -1 : 1
      ctx.setTransform(swap ? 0 : x, swap ? y : 0, swap ? x : 0, swap ? 0 : y,
        x < 0 ? width : 0, y < 0 ? height : 0)
      ctx.drawImage(bitmap, 0, 0)
      bitmap.close()
      bitmap = undefined
      bitmap = 'transferToImageBitmap' in canvas ? canvas.transferToImageBitmap() : await createImageBitmap(canvas)
      signal.throwIfAborted()
      check(bitmap.width === width && bitmap.height === height, failure)
    }
    const result = bitmap
    bitmap = undefined
    return result
  } finally {
    bitmap?.close()
    if (canvas) canvas.width = canvas.height = 0
  }
}
