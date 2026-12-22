// SPDX-License-Identifier: Apache-2.0
// Original reader for the bundled PlayCanvas SOG v2 and v3 specifications.
import type { BufferGeometry } from 'three'
import {
  createGaussianSplatGeometry, createPackedSphericalHarmonicsBand, SH_BAND_WORDS,
  writeColorBytesFromSH0, writeCovariance, type GaussianSplatSphericalHarmonics,
} from 'three/addons/utils/GaussianSplatUtils.js'
import { unpack } from '../formats/archive'
import { inspect } from '../photo-decode'
import { straightPNG } from '../png'
import { check, failure, fileLimit, imageLimit, splatLimit } from './files'

interface Property { files: string[] }
interface Palette extends Property { codebook: number[] }
interface Metadata {
  version: 2 | 3
  count: number
  model?: '2dgs' | 'antialiased'
  means: Property & { mins: number[]; maxs: number[] }
  quats: Property
  scales: Palette
  sh0: Palette
  shN?: Palette & { bands: number; count: number }
}

function values(array: number[], length = 256) {
  check(Array.isArray(array) && array.length === length && array.every(Number.isFinite))
  return array
}

// These images are byte tables. A 2D canvas round trip can premultiply the
// RGB indices by opacity. Read straight PNG scanlines or upload a native
// bitmap to a temporary WebGL 2 framebuffer without filtering or color shifts.
class Tables {
  private gl?: WebGL2RenderingContext
  private pixels = 0
  private width = 0
  private height = 0

  constructor(private readonly zip: Record<string, Uint8Array>, private readonly count: number,
    private readonly signal: AbortSignal) {}

  async read(property: Property, index = 0, paletteWidth = 0, paletteHeight = 0) {
    this.signal.throwIfAborted()
    const name = property?.files?.[index]
    check(Array.isArray(property?.files) && typeof name === 'string' && Object.hasOwn(this.zip, name))
    const entry = this.zip[name]
    check(entry.length <= imageLimit, 'limit')
    const bytes = entry.slice()
    const image = inspect(bytes.buffer)
    const { width, height, type } = image
    check((type === 'image/png' || type === 'image/webp') && image.turn === 1, 'format')
    this.pixels += width * height
    check(Math.max(width, height) <= 8192 && this.pixels <= 32 * 1024 ** 2, 'limit')
    if (paletteWidth) check(width === paletteWidth && height === paletteHeight)
    else {
      this.width ||= width
      this.height ||= height
      check(width === this.width && height === this.height && width * height >= this.count)
    }
    if (type === 'image/png' && bytes[24] === 8 && bytes[25] === 6 && bytes[28] === 0) {
      return (await straightPNG(bytes, width, height, this.signal)).pixels
    }
    const bitmap = await createImageBitmap(image.source(false), {
      colorSpaceConversion:'none', premultiplyAlpha:'none',
    })
    try {
      this.signal.throwIfAborted()
      check(bitmap.width === width && bitmap.height === height)
      const gl = this.gl ??= document.createElement('canvas').getContext('webgl2', { antialias:false }) ?? undefined
      check(gl && width <= gl.getParameter(gl.MAX_TEXTURE_SIZE) && height <= gl.getParameter(gl.MAX_TEXTURE_SIZE), 'gpu')
      const tex = gl.createTexture(), fb = gl.createFramebuffer()
      try {
        check(tex && fb, 'gpu')
        gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE)
        gl.bindTexture(gl.TEXTURE_2D, tex)
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, bitmap)
        gl.bindFramebuffer(gl.FRAMEBUFFER, fb)
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0)
        check(gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE, 'gpu')
        const result = new Uint8Array(width * height * 4)
        gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, result)
        check(gl.getError() === gl.NO_ERROR && !gl.isContextLost(), 'gpu')
        return result
      } finally {
        gl.deleteFramebuffer(fb)
        gl.deleteTexture(tex)
      }
    } finally { bitmap.close() }
  }

  dispose() {
    this.gl?.getExtension('WEBGL_lose_context')?.loseContext()
  }
}

async function harmonics(meta: Metadata, images: Tables) {
  const sh = meta.shN
  const bands: GaussianSplatSphericalHarmonics = {}
  if (!sh) return bands
  check(Number.isInteger(sh.bands) && sh.bands >= 1 && sh.bands <= (meta.version === 2 ? 3 : 4))
  check(Number.isInteger(sh.count) && sh.count > 0 && sh.count <= (meta.version === 2 ? 65536 : 16777216))
  const terms = sh.bands * (sh.bands + 2)
  const colors = Uint8ClampedArray.from(values(sh.codebook), n => 128 + 128 * n)
  const palette = await images.read(sh, 0, 64 * terms, Math.ceil(sh.count / 64))
  const labels = await images.read(sh, 1)
  // The viewer's shader evaluates through degree three. Still use the full
  // row stride for a degree-four v3 palette so later entries stay aligned.
  for (let band = 1; band <= Math.min(sh.bands, 3); band++) {
    const { packed, bytes } = createPackedSphericalHarmonicsBand(meta.count, band)
    bands[band === 1 ? 'sh1' : band === 2 ? 'sh2' : 'sh3'] = packed
    const first = band * band - 1
    for (let i = 0; i < meta.count; i++) {
      const p = i * 4
      const label = labels[p] + labels[p + 1] * 256 + (meta.version === 3 ? labels[p + 2] * 65536 : 0)
      check(label < sh.count)
      let dst = p * SH_BAND_WORDS[band]
      let src = (label * terms + first) * 4
      for (let k = 0; k < 2 * band + 1; k++, src += 4) {
        bytes[dst++] = colors[palette[src]]
        bytes[dst++] = colors[palette[src + 1]]
        bytes[dst++] = colors[palette[src + 2]]
      }
    }
  }
  return bands
}

async function convert(meta: Metadata, images: Tables, signal: AbortSignal) {
  const { count, means, version } = meta
  const low = values(means.mins, 3), high = values(means.maxs, 3)
  check(low.every((n, k) => n <= high[k] && Math.expm1(Math.max(Math.abs(n), Math.abs(high[k]))) <= 1e12))
  const scales = values(meta.scales.codebook).map(Math.exp)
  check(scales.every(n => n <= 1e12))
  const dc = values(meta.sh0.codebook)
  const a = await images.read(means), b = await images.read(means, 1)
  const s = await images.read(meta.scales)
  const r = await images.read(meta.quats)
  const c = await images.read(meta.sh0)
  const sh = await harmonics(meta, images)
  signal.throwIfAborted()
  const positions = new Float32Array(3 * count)
  const covariance = new Float32Array(6 * count)
  const rgba = new Uint8ClampedArray(4 * count)
  const q = new Float64Array(4)
  for (let i = 0; i < count; i++) {
    const p = i * 4
    for (let axis = 0; axis < 3; axis++) {
      const fraction = (a[p + axis] + 256 * b[p + axis]) / 65535
      const log = low[axis] + fraction * (high[axis] - low[axis])
      positions[i * 3 + axis] = Math.sign(log) * Math.expm1(Math.abs(log))
    }
    if (version === 2) {
      // The alpha byte identifies the omitted, nonnegative quaternion component.
      const missing = r[p + 3] - 252
      check(missing >= 0)
      let remaining = 1
      for (let k = 0, j = p; k < 4; k++) {
        if (k === missing) continue
        q[k] = (r[j++] - 127.5) * Math.SQRT2 / 255
        remaining -= q[k] * q[k]
      }
      q[missing] = Math.sqrt(Math.max(0, remaining))
    } else {
      // v3 uses a rotation vector whose length 127 represents a half-turn.
      const x = r[p] - 128, y = r[p + 1] - 128, z = r[p + 2] - 128
      const length = Math.sqrt(x*x + y*y + z*z)
      const half = length * Math.PI / 254
      const multiplier = length ? Math.sin(half) / length : 0
      q[0] = Math.cos(half)
      q[1] = x * multiplier
      q[2] = y * multiplier
      q[3] = z * multiplier
    }
    writeCovariance(covariance, i * 6, scales[s[p]], scales[s[p + 1]],
      meta.model === '2dgs' ? 0 : scales[s[p + 2]], q[1], q[2], q[3], q[0])
    const alpha = version === 2 ? c[p + 3] / 255 : Math.min(1, (c[p + 3] / 204) ** 2)
    writeColorBytesFromSH0(rgba, p, dc[c[p]], dc[c[p + 1]], dc[c[p + 2]], alpha)
  }
  const geometry = createGaussianSplatGeometry(positions, covariance, rgba, sh)
  geometry.userData.antialiased = meta.model === 'antialiased'
  return geometry
}

export async function sog(buffer: ArrayBuffer, signal: AbortSignal): Promise<BufferGeometry> {
  signal.throwIfAborted()
  check(buffer.byteLength <= fileLimit, 'limit')
  let images: Tables | undefined
  try {
    const zip = unpack(new Uint8Array(buffer))
    const source = zip['meta.json']
    check(source, 'format')
    check(source.length <= 1024 ** 2, 'limit')
    const meta = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(source)) as Metadata
    check(meta?.version === 2 || meta?.version === 3, 'format')
    check(Number.isInteger(meta.count) && meta.count > 0)
    check(meta.count <= splatLimit, 'limit')
    images = new Tables(zip, meta.count, signal)
    return await convert(meta, images, signal)
  } catch (error) {
    signal.throwIfAborted()
    if (error instanceof Error && error.name === 'MediaError') throw error
    const code = (error as {code?: unknown})?.code
    throw failure(code === 'limit' || code === 'photo-limit' ? 'limit' : 'decode')
  } finally { images?.dispose() }
}
