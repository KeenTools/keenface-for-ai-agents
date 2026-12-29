// SPDX-License-Identifier: Apache-2.0
import type { MediaError, MediaFile, MediaInput, MediaMap, MediaMaps } from '../media'
import { inspect } from '../photo-decode'
import { size } from '../images'

const messages = {
  input: 'Select a local image, a set of named material maps or a Gaussian splat file.',
  format: 'Use JPEG, PNG, WebP, AVIF, RGBE HDR, scanline OpenEXR, SPLAT, KSPLAT, SOG, SPZ or Gaussian PLY.',
  decode: 'The media file is incomplete or could not be decoded.',
  avif: 'This browser could not decode the AVIF image. Try JPEG, PNG or WebP.',
  limit: 'The file exceeds the media limits. Reduce the image size or number of splats.',
  settings: 'Check the media appearance names, colors and numeric ranges.',
  camera: 'Check the splat camera position, direction, up axis, field of view, horizon lock and pivot.',
  gpu: 'The graphics device could not display this media. Check WebGL 2 and available memory.',
  lost: 'Graphics connection lost. Waiting for the browser to restore it.',
  disposed: 'This media viewer has been destroyed.',
}

export function failure(code: MediaError['code']): MediaError {
  return Object.assign(new Error(messages[code]), {name:'MediaError', code})
}

export function check(value: unknown, code: MediaError['code'] = 'decode'): asserts value {
  if (!value) throw failure(code)
}

export const fileLimit = 192 * 1024 ** 2
export const imageLimit = 64 * 1024 ** 2
export const splatLimit = 1_000_000
export const captureLimit = 3_000_000
export const previewCount = 500_000
export const stills = ['jpg','jpeg','png','webp','avif']
export const mapNames: readonly MediaMap[] = ['baseColor','normal','roughness','metallic','occlusion',
  'orm','emissive','height','opacity','environment']

export function isFile(value: unknown): value is MediaFile {
  return value instanceof ArrayBuffer || value instanceof Blob
}

export function fileSize(value: MediaFile) {
  check(isFile(value), 'input')
  const size = value instanceof Blob ? value.size : value.byteLength
  check(size > 0, 'input')
  check(size <= fileLimit, 'limit')
  return size
}

export async function read(value: MediaFile, signal: AbortSignal) {
  signal.throwIfAborted()
  const size = fileSize(value)
  const bytes = value instanceof Blob ? await value.arrayBuffer() : value
  signal.throwIfAborted()
  check(bytes.byteLength === size)
  return bytes
}

export const extension = (name:string) => name.match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase() ?? ''
export const filename = (file:MediaFile) => file instanceof File ? file.name : ''

// The raw fixed-width SPLAT format has no signature. Never infer it from size.
export function detect(input: ArrayBuffer, hint = '') {
  check(input.byteLength >= 4)
  const view = new DataView(input)
  const magic = view.getUint32(0)
  if (['splat','ksplat','sog'].includes(hint)) return hint
  if (magic === 0x4e475350 || magic >>> 16 === 0x1f8b) return 'spz'
  if (magic >>> 8 === 0x706c79) return 'ply'
  if (magic === 0x762f3101) return 'exr'
  if (magic >>> 16 === 0x233f) return 'hdr'
  if (magic === 0x89504e47) return 'png'
  if (magic >>> 16 === 0xffd8) return 'jpeg'
  if (magic === 0x52494646) return 'webp'
  if (input.byteLength>=12 && view.getUint32(4)===0x66747970 && view.getUint32(8)===0x61766966) return 'avif'
  throw failure('format')
}

// Reuse the model texture reader's AVIF limits and still-image checks.
// The photo matcher keeps its own JPEG, PNG and WebP contract.
export function inspectStill(input:ArrayBuffer, format=detect(input)) {
  if (format!=='avif') return inspect(input)
  const type='image/avif'
  const [width,height]=size(new Uint8Array(input),type)
  return {type,width,height,turn:1,source:()=>new Blob([input],{type})}
}

const aliases: [MediaMap,RegExp][] = [
  ['orm', /(occlusionroughnessmetallic|aoroughnessmetallic)$/],
  ['occlusion', /occlusion$/],
  ['roughness', /(roughness|rough)$/],
  ['metallic', /(metallic|metalness|metal)$/],
  ['normal', /(normal|normalgl|normalmap)$/],
  ['emissive', /(emission|emissive)$/],
  ['height', /(height|bump|disp|displacement)$/],
  ['opacity', /(opacity|alpha|mask)$/],
  ['environment', /(environment|skybox|panorama|equirectangular|hdri)$/],
  ['baseColor', /(basecolor|basecolour|diffuse|albedo|color|colour)$/],
]

function slot(name:string) {
  if (['hdr','exr'].includes(extension(name))) return 'environment'
  const stem = name.replace(/\.[^.]+$/, '').replace(/[^a-z0-9]*\d+k$/i, '')
  // Match short aliases only at a word boundary. "storm" is a common sky
  // name, while "sky_ORM" and "skyORM" explicitly identify packed maps.
  const token = stem.replace(/([a-z0-9])([A-Z])/g,'$1_$2').split(/[^a-zA-Z0-9]+/).pop()!.toLowerCase()
  if (token==='orm' || token==='arm') return 'orm'
  if (token==='ao') return 'occlusion'
  if (token==='nor' || token==='nrm') return 'normal'
  const key = stem.toLowerCase().replace(/[^a-z0-9]/g, '')
  return aliases.find(([,pattern]) => pattern.test(key))?.[0]
}

export async function identify(files: readonly File[]): Promise<MediaInput | undefined> {
  if (!files.length || files.length > mapNames.length || files.some(file => !(file instanceof File))) return
  const [file] = files
  if (files.length === 1) {
    const ext = extension(file.name)
    if (['hdr','exr','splat','ksplat','sog','spz'].includes(ext)) return file
    if (ext === 'ply') {
      const header = (await file.slice(0,65536).text()).split('end_header',1)[0]
      if (/^property\s+\S+\s+f_dc_0\s*$/m.test(header) && /^property\s+\S+\s+scale_0\s*$/m.test(header)) return file
      return
    }
    if (!stills.includes(ext)) return
    const name = slot(file.name)
    if (name === 'environment') return file
    if (name) return {[name]: file}
    if (file.size <= imageLimit) {
      try {
        const {width,height,turn} = inspectStill(await file.arrayBuffer())
        const ratio = turn >= 5 ? height / width : width / height
        if (Math.abs(ratio - 2) <= .04) return file
      } catch { /* Let load() return a stable error for malformed images. */ }
    }
    return {baseColor:file}
  }
  const maps: MediaMaps = {}
  const unknown: File[] = []
  for (const item of files) {
    if (![...stills,'hdr','exr'].includes(extension(item.name))) return
    const name = slot(item.name)
    if (!name) unknown.push(item)
    else if (maps[name]) return
    else maps[name] = item
  }
  if (unknown.length > 1 || (unknown.length && maps.baseColor)) return
  if (unknown.length) maps.baseColor = unknown[0]
  return maps
}
