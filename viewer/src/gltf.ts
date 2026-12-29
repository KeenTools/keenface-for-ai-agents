// SPDX-License-Identifier: Apache-2.0
import { limits, ViewerError } from './api'
export { limits, ViewerError } from './api'

// Only fields consumed by the viewer. An interface is never validation.
export interface TextureInfo {
  index: number
  texCoord?: number
  extensions?: {
    KHR_texture_transform?: {
      offset?: number[]
      scale?: number[]
      rotation?: number
      texCoord?: number
    }
  }
}

export interface MaterialDef {
  name?: string
  pbrMetallicRoughness?: {
    baseColorTexture?: TextureInfo
    baseColorFactor?: number[]
    metallicRoughnessTexture?: TextureInfo
    metallicFactor?: number
    roughnessFactor?: number
  }
  normalTexture?: TextureInfo & { scale?: number }
  emissiveTexture?: TextureInfo
  emissiveFactor?: number[]
  occlusionTexture?: TextureInfo & { strength?: number }
  alphaMode?: 'OPAQUE' | 'MASK' | 'BLEND'
  alphaCutoff?: number
  doubleSided?: boolean
  extensions?: {
    KHR_materials_unlit?: object
    KHR_materials_ior?: { ior?: number }
    KHR_materials_emissive_strength?: { emissiveStrength?: number }
    KHR_materials_specular?: {
      specularTexture?: TextureInfo
      specularColorTexture?: TextureInfo
      specularFactor?: number
      specularColorFactor?: number[]
    }
    KHR_materials_clearcoat?: {
      clearcoatTexture?: TextureInfo
      clearcoatFactor?: number
      clearcoatRoughnessTexture?: TextureInfo
      clearcoatRoughnessFactor?: number
      clearcoatNormalTexture?: TextureInfo & { scale?: number }
    }
  }
}

interface Accessor {
  bufferView?: number
  byteOffset?: number
  count: number
  componentType: number
  type: string
  normalized?: boolean
  sparse?: {
    count: number
    indices: { bufferView: number; byteOffset?: number; componentType: number }
    values: { bufferView: number; byteOffset?: number }
  }
}

export interface Primitive {
  attributes: Record<string, number>
  indices?: number
  material?: number
  mode?: number
  targets?: Record<string, number>[]
  extensions?: { KHR_draco_mesh_compression?: object }
}

export interface Document {
  asset: { version: string; minVersion?: string; extras?: {
    kfSourceTopology?: { triangles:number; quads:number; ngons:number }
    kfImportWarnings?: string[]
  } }
  extensionsRequired?: string[]
  extensionsUsed?: string[]
  scene?: number
  scenes?: { nodes?: number[] }[]
  nodes?: {
    name?: string
    mesh?: number
    skin?: number
    matrix?: number[]
    rotation?: number[]
    translation?: number[]
    scale?: number[]
    weights?: number[]
    children?: number[]
    extensions?: { EXT_mesh_gpu_instancing?: { attributes: Record<string, number> } }
  }[]
  skins?: { joints: number[]; skeleton?: number; inverseBindMatrices?: number }[]
  meshes?: { name?: string; primitives: Primitive[]; weights?: number[]; extras?: { targetNames?: string[] } }[]
  animations?: {
    name?: string
    channels: { sampler: number; target: { node?: number; path: string } }[]
    samplers: { input: number; output: number; interpolation?: string }[]
  }[]
  buffers?: { byteLength: number; uri?: string }[]
  bufferViews?: { buffer: number; byteLength: number; byteOffset?: number; byteStride?: number }[]
  accessors?: Accessor[]
  images?: { bufferView: number; mimeType: string; uri?: string }[]
  textures?: { source?: number; sampler?: number; extensions?: { EXT_texture_webp?: { source: number }; EXT_texture_avif?: { source: number } } }[]
  samplers?: { minFilter?: number; magFilter?: number; wrapS?: number; wrapT?: number }[]
  materials?: MaterialDef[]
}

export function check(ok: unknown, code: ViewerError['code'] = 'damaged'): asserts ok {
  if (!ok) throw new ViewerError(code)
}

export function integer(value: number, max = Number.MAX_SAFE_INTEGER) {
  check(Number.isSafeInteger(value) && value >= 0 && value <= max)
  return value
}

export function num(value: number) {
  check(Number.isFinite(value) && Math.abs(value) < 1e20)
  return value
}

export function vector(value: number[], size: number) {
  check(Array.isArray(value) && value.length === size)
  value.forEach(num)
  return value
}

export function get<T>(list: T[] | undefined, index: number): T {
  check(Array.isArray(list) && integer(index) < list.length && list[index] != null)
  return list[index]
}

const supported = new Set([
  'KHR_materials_unlit', 'KHR_materials_ior', 'KHR_materials_specular',
  'KHR_materials_clearcoat', 'KHR_materials_emissive_strength',
  'KHR_texture_transform', 'KHR_mesh_quantization', 'EXT_texture_webp',
  'EXT_mesh_gpu_instancing', 'EXT_texture_avif',
])

export function readGLB(bytes: ArrayBuffer) {
  check(bytes instanceof ArrayBuffer, 'input')
  check(bytes.byteLength <= limits.file, 'limit')
  const header = new DataView(bytes)
  check(bytes.byteLength >= 20 && header.getUint32(0, true) === 0x46546c67 &&
    header.getUint32(4, true) === 2, 'format')
  check(header.getUint32(8, true) === bytes.byteLength)
  let json: Document | undefined
  let bin: Uint8Array<ArrayBuffer> | undefined
  for (let p = 12; p < bytes.byteLength;) {
    check(p + 8 <= bytes.byteLength)
    const size = header.getUint32(p, true)
    const type = header.getUint32(p + 4, true)
    p += 8
    check(size % 4 === 0 && p + size <= bytes.byteLength)
    if (type === 0x4e4f534a) {
      check(p === 20)
      check(size <= limits.json, 'limit')
      const source = new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(bytes, p, size))
      json = JSON.parse(source)
    } else {
      check(json)
      if (type === 0x004e4942) {
        check(!bin)
        bin = new Uint8Array(bytes, p, size)
      }
    }
    p += size
  }

  check(json?.asset?.version === '2.0' && (json.asset.minVersion ?? '2.0') === '2.0', 'format')
  for (const key of ['nodes', 'scenes', 'skins', 'meshes', 'buffers', 'bufferViews',
    'animations', 'accessors', 'images', 'textures', 'samplers', 'materials', 'extensionsRequired',
    'extensionsUsed'] as const) {
    const list = json[key]
    if (list !== undefined) {
      check(Array.isArray(list))
      check(list.length <= 65536, 'limit')
    }
  }
  return { json, bin }
}

export function parseGLB(bytes: ArrayBuffer) {
  const { json, bin } = readGLB(bytes)
  for (const ext of json.extensionsRequired ?? []) {
    check(typeof ext === 'string')
    check(supported.has(ext), /draco|meshopt|basisu/i.test(ext) ? 'codec' : 'extension')
  }
  const buffers = json.buffers ?? []
  check(buffers.every(b => b.uri === undefined) &&
    (json.images ?? []).every(i => i.uri === undefined), 'external')
  check(buffers.length === 1 && bin, 'empty')
  const length = integer(buffers[0].byteLength)
  check(length <= bin.byteLength && bin.byteLength - length < 4)
  for (const view of json.bufferViews ?? []) {
    check(view.buffer === 0 && integer(view.byteOffset ?? 0) + integer(view.byteLength) <= length)
    if (view.byteStride !== undefined) {
      check(integer(view.byteStride, 252) >= 4 && view.byteStride % 4 === 0)
    }
  }
  check((json.nodes?.length ?? 0) <= limits.nodes && (json.images?.length ?? 0) <= limits.images, 'limit')
  const warnings = (json.extensionsUsed ?? []).some(ext => !supported.has(ext))
    ? ['Optional extensions may use their glTF fallback.'] : []
  return { json, bin, warnings }
}

export type Parsed = ReturnType<typeof parseGLB>

export function viewBytes({ json, bin }: Parsed, index: number) {
  const view = get(json.bufferViews, index)
  const start = view.byteOffset ?? 0
  return bin.subarray(start, start + view.byteLength)
}
