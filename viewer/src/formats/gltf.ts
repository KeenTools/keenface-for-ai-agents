// SPDX-License-Identifier: Apache-2.0
import { limits, ViewerError } from '../api'
import type { FormatCodecs } from '../formats'
import { get, readGLB, type Document } from '../gltf'
import { decodeDraco, embedImages } from './codecs'
import { budget, Files, integer, requireInput, text } from './files'

type Range = { buffer: number; byteLength: number; byteOffset?: number }
interface Compressed extends Range {
  byteStride: number
  count: number
  mode: string
  filter?: string
}
type View = Range & { byteStride?: number; extensions?: Record<string, Compressed> }
const meshopt = ['KHR_meshopt_compression', 'EXT_meshopt_compression']
const converted = [...meshopt, 'KHR_draco_mesh_compression', 'KHR_texture_basisu']
const align = (n: number) => Math.ceil(n / 4) * 4

async function decompress(input: Uint8Array, view: View, info: Compressed) {
  const { count, byteStride: stride, mode, filter = 'NONE' } = info
  requireInput(integer(count) && integer(stride) && count * stride === view.byteLength)
  requireInput(!view.byteStride || view.byteStride === stride)
  if (mode === 'ATTRIBUTES') {
    requireInput(stride <= 256 && stride % 4 === 0)
    requireInput(filter === 'NONE' || filter === 'EXPONENTIAL' ||
      (filter === 'QUATERNION' && stride === 8) ||
      (['OCTAHEDRAL', 'COLOR'].includes(filter) && (stride === 4 || stride === 8)))
  } else {
    requireInput((mode === 'INDICES' || (mode === 'TRIANGLES' && count % 3 === 0)) &&
      (stride === 2 || stride === 4) && filter === 'NONE')
  }
  try {
    // Defer WASM initialization until a view actually needs it.
    const { MeshoptDecoder } = await import('three/addons/libs/meshopt_decoder.module.js')
    await MeshoptDecoder.ready
    const output = new Uint8Array(view.byteLength)
    MeshoptDecoder.decodeGltfBuffer(output, count, stride, input, mode, filter)
    return output
  } catch {
    throw new ViewerError('codec')
  }
}

// Repack the original document directly. Passing it through a scene exporter
// would discard extension data, extras, names and unselected scenes.
export async function packGltf(data: Uint8Array<ArrayBuffer>, files: Files, binary: boolean, codecs: FormatCodecs) {
  const { json, bin } = binary ? readGLB(data.buffer)
    : { json: JSON.parse(text(data)) as Document, bin: undefined }
  requireInput(json?.asset?.version === '2.0', 'format')
  for (const list of [json.buffers, json.bufferViews, json.images, json.meshes, json.textures,
    json.accessors, json.extensionsUsed, json.extensionsRequired]) {
    if (list === undefined) continue
    requireInput(Array.isArray(list))
    budget(list.length, 65_536)
  }
  budget(json.images?.length ?? 0, limits.images)
  const sources = new Map<number, Uint8Array<ArrayBuffer>>()
  let loaded = 0
  async function range({ buffer, byteOffset = 0, byteLength }: Range) {
    const source = get(json.buffers, buffer)
    const end = integer(byteOffset) + integer(byteLength)
    requireInput(end <= integer(source.byteLength))
    let bytes = sources.get(buffer)
    if (!bytes) {
      // A Meshopt fallback buffer can be a placeholder with no backing bytes.
      // Only resolve buffers a view actually uses.
      bytes = source.uri === undefined ? (buffer === 0 ? bin : undefined) : await files.resource(source.uri)
      requireInput(bytes && source.byteLength <= bytes.length && bytes.length - source.byteLength < 4)
      loaded = budget(loaded + bytes.length)
      sources.set(buffer, bytes)
    }
    return bytes.subarray(byteOffset, end)
  }

  const parts: Uint8Array<ArrayBuffer>[] = []
  const views: View[] = json.bufferViews ??= []
  let length = 0
  for (const view of views) {
    files.signal.throwIfAborted()
    const offset = length
    length = budget(offset + align(integer(view.byteLength)))
    const key = meshopt.find(name => view.extensions?.[name] !== undefined)
    if (key) {
      const info = view.extensions![key]
      parts.push(await decompress(await range(info), view, info))
      delete view.extensions![key]
      if (!Object.keys(view.extensions!).length) delete view.extensions
    } else {
      parts.push(await range(view))
    }
    view.buffer = 0
    view.byteOffset = offset
  }
  const append = (bytes: Uint8Array<ArrayBuffer>, byteStride?: number) => {
    budget(views.length + 1, 65_536)
    views.push({ buffer: 0, byteOffset: length, byteLength: bytes.length, byteStride })
    parts.push(bytes)
    length = budget(length + align(bytes.length))
    return views.length - 1
  }
  await decodeDraco(json, parts, append, codecs.decodeDraco, files.signal)
  await embedImages(json, parts, append, codecs.transcodeKTX2, files)
  for (const key of ['extensionsRequired', 'extensionsUsed'] as const) {
    if (!json[key]) continue
    json[key] = json[key].filter(name => !converted.includes(name))
    if (!json[key].length) delete json[key]
  }
  files.signal.throwIfAborted()
  json.buffers = [{ byteLength: length }]
  const metadata = new TextEncoder().encode(JSON.stringify(json))
  const size = budget(align(metadata.length), limits.json)
  const output = new Uint8Array(budget(28 + size + length))
  const header = new DataView(output.buffer)
  header.setUint32(0, 0x46546c67, true)
  header.setUint32(4, 2, true)
  header.setUint32(8, output.length, true)
  header.setUint32(12, size, true)
  header.setUint32(16, 0x4e4f534a, true)
  output.set(metadata, 20)
  output.fill(0x20, 20 + metadata.length, 20 + size)
  header.setUint32(20 + size, length, true)
  header.setUint32(24 + size, 0x004e4942, true)
  for (let i = 0; i < parts.length; i++) output.set(parts[i], 28 + size + views[i].byteOffset!)
  return output.buffer
}
