// SPDX-License-Identifier: Apache-2.0
import { limits, ViewerError } from '../api'
import type { DracoAccessor, DracoResult, FormatCodecs } from '../formats'
import { get, type Document } from '../gltf'
import { size } from '../images'
import { budget, Files, imageType, integer, requireInput } from './files'

type Bytes = Uint8Array<ArrayBuffer>
type Append = (data: Bytes, byteStride?: number) => number
type Draco = { bufferView: number; attributes: Record<string, number> }
type Basis = { KHR_texture_basisu?: { source: number } }
const arrays = [Int8Array, Uint8Array, Int16Array, Uint16Array, undefined, Uint32Array, Float32Array]
const width = (type: string) => ['', 'SCALAR', 'VEC2', 'VEC3', 'VEC4'].indexOf(type)

function description(json: Document, id: number, indices = false): DracoAccessor {
  const { count, type, componentType, normalized } = get(json.accessors, id)
  requireInput(budget(count, indices ? limits.indices : limits.vertices))
  requireInput(width(type) > 0 && arrays[integer(componentType) - 5120])
  if (indices) requireInput(type === 'SCALAR' && [5121,5123,5125].includes(componentType))
  return { count, type, componentType, normalized: normalized === true }
}

// A glTF vertex attribute must start on a four-byte boundary, including the
// next vertex of a three-component quantized color or normal.
function store(json: Document, append: Append, id: number, values: ArrayBufferView, indices = false) {
  const accessor = get(json.accessors, id)
  const Type = arrays[accessor.componentType - 5120]!
  const row = width(accessor.type) * Type.BYTES_PER_ELEMENT
  requireInput(values instanceof Type && values.byteLength === accessor.count * row, 'codec')
  const bytes = new Uint8Array(values.buffer, values.byteOffset, values.byteLength)
  if (indices || row % 4 === 0) accessor.bufferView = append(bytes.slice())
  else {
    const stride = Math.ceil(row / 4) * 4
    const padded = new Uint8Array(budget(stride * accessor.count))
    for (let i = 0; i < accessor.count; i++) padded.set(bytes.subarray(i * row, (i + 1) * row), i * stride)
    accessor.bufferView = append(padded, stride)
  }
  delete accessor.byteOffset
}

export async function decodeDraco(json: Document, parts: Bytes[], append: Append,
  decode: FormatCodecs['decodeDraco'], signal: AbortSignal) {
  const required = json.extensionsRequired?.includes('KHR_draco_mesh_compression')
  let decoded = 0, draws = 0
  for (const mesh of json.meshes ?? []) {
    for (const primitive of mesh.primitives) {
      const ext = primitive.extensions?.KHR_draco_mesh_compression as Draco | undefined
      if (!ext) continue
      budget(++draws, limits.draws)
      const mode = primitive.mode ?? 4
      requireInput((mode === 4 || mode === 5) && ext.attributes?.POSITION !== undefined)
      const names = Object.keys(ext.attributes)
      budget(names.length, 64)
      const attrs = primitive.attributes
      const index = primitive.indices
      const ids = names.map(name => attrs[name])
      if (index !== undefined) ids.push(index)
      delete primitive.extensions!.KHR_draco_mesh_compression
      if (!Object.keys(primitive.extensions!).length) delete primitive.extensions
      if (!required && ids.every(id => get(json.accessors, id).bufferView !== undefined)) continue
      requireInput(decode, 'codec')
      const attributes = Object.fromEntries(names.map(name => [
        name, { ...description(json, attrs[name]), id: integer(ext.attributes[name]) },
      ]))
      const indices = index === undefined ? undefined : description(json, index, true)
      for (const attr of Object.values(attributes)) {
        requireInput(attr.count === attributes.POSITION.count)
        decoded = budget(decoded + attr.count * width(attr.type) * 4, limits.decodedBytes)
      }
      if (indices) decoded = budget(decoded + indices.count * 4, limits.decodedBytes)
      const bytes = get(parts, ext.bufferView).slice()
      signal.throwIfAborted()
      let result: DracoResult
      try {
        result = await decode({ bytes, attributes, indices, mode, signal })
      } catch {
        signal.throwIfAborted()
        throw new ViewerError('codec')
      }
      signal.throwIfAborted()
      requireInput(result?.attributes, 'codec')
      for (const name of names) store(json, append, attrs[name], result.attributes[name])
      if (index !== undefined) {
        requireInput(result.indices, 'codec')
        store(json, append, index, result.indices, true)
        for (const value of result.indices) requireInput(value < attributes.POSITION.count, 'codec')
      }
    }
  }
}

function ktxHeader(bytes: Bytes) {
  requireInput(bytes.length >= 80 && imageType(bytes) === 'image/ktx2', 'codec')
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
  const u32 = (n: number) => view.getUint32(n, true)
  const u64 = (n: number) => Number(view.getBigUint64(n, true))
  const width = budget(u32(20), limits.dimension), height = budget(u32(24), limits.dimension)
  requireInput(width && height && !u32(28) && !u32(32) && u32(36) === 1, 'codec')
  const levels = Math.max(1, u32(40))
  requireInput(levels <= 1 + Math.floor(Math.log2(Math.max(width, height))) && 80 + levels * 24 <= bytes.length)
  let expanded = 0
  for (let p = 80; p < 80 + levels * 24; p += 24) {
    requireInput(u64(p) >= 80 + levels * 24 && u64(p + 8) && u64(p) + u64(p + 8) <= bytes.length)
    expanded = budget(expanded + u64(p + 16), limits.decodedBytes)
  }
  return { width, height }
}

export async function embedImages(json: Document, parts: Bytes[], append: Append,
  transcode: FormatCodecs['transcodeKTX2'], files: Files) {
  const { signal } = files
  const required = json.extensionsRequired?.includes('KHR_texture_basisu')
  const images = json.images ?? []
  const fallback = new Map<number, number>()
  const basis = new Set<number>()
  for (const texture of json.textures ?? []) {
    const ext = texture.extensions as Basis | undefined
    if (!ext?.KHR_texture_basisu) continue
    const { source } = ext.KHR_texture_basisu
    get(images, source)
    if (!required && texture.source !== undefined) fallback.set(source, texture.source)
    else {
      basis.add(source)
      texture.source = source
    }
    delete ext.KHR_texture_basisu
    if (!Object.keys(ext).length) delete texture.extensions
  }
  let pixels = 0
  for (const [index, image] of images.entries()) {
    signal.throwIfAborted()
    if (fallback.has(index) && !basis.has(index)) continue
    const local = image.uri !== undefined
    if (local) requireInput(image.bufferView === undefined)
    let bytes = local ? await files.resource(image.uri!) : get(parts, image.bufferView)
    if (local) image.mimeType = imageType(bytes)
    if (basis.has(index) || image.mimeType === 'image/ktx2') {
      requireInput(transcode, 'codec')
      const { width, height } = ktxHeader(bytes)
      pixels = budget(pixels + width * height, limits.pixels)
      try {
        bytes = await transcode({ bytes: bytes.slice(), width, height, signal })
      } catch {
        signal.throwIfAborted()
        throw new ViewerError('codec')
      }
      signal.throwIfAborted()
      requireInput(bytes instanceof Uint8Array, 'codec')
      budget(bytes.length)
      image.mimeType = imageType(bytes)
      requireInput(['image/png', 'image/webp'].includes(image.mimeType), 'codec')
      const [w, h] = size(bytes, image.mimeType)
      requireInput(w === width && h === height, 'codec')
      if (image.mimeType === 'image/webp') {
        for (const texture of json.textures ?? []) {
          if (texture.source !== index) continue
          ;(texture.extensions ??= {}).EXT_texture_webp = { source: index }
          delete texture.source
          for (const key of ['extensionsRequired', 'extensionsUsed'] as const) {
            if (!(json[key] ??= []).includes('EXT_texture_webp')) json[key].push('EXT_texture_webp')
          }
        }
      }
    } else if (!local) continue
    image.bufferView = append(bytes)
    delete image.uri
  }
  // An optional Basis texture may have a regular PNG or JPEG fallback. Preserve
  // image indices without retrieving the unused compressed sidecar.
  for (const [index, source] of fallback) {
    if (basis.has(index)) continue
    const ordinary = get(images, source)
    requireInput(ordinary.bufferView !== undefined && !ordinary.uri)
    images[index] = { ...ordinary }
  }
}
