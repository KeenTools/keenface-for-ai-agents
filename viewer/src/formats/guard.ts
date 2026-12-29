// SPDX-License-Identifier: Apache-2.0
import { limits } from '../api'
import { budget, requireInput, text } from './files'
import type { SourceInfo } from './polygons'

// Bound declared counts before the addons allocate typed arrays or expand
// compressed input. The scene and its exported GLB are checked again later.
export function checkSTL(data: Uint8Array<ArrayBuffer>) {
  requireInput(data.length >= 84)
  const faces = new DataView(data.buffer).getUint32(80, true)
  if (84 + 50 * faces === data.length) budget(faces * 3, limits.vertices)
  else {
    requireInput(/^[\s\S]{0,5}solid/.test(text(data.subarray(0, 10))))
    let vertices = 0
    for (const _ of text(data).matchAll(/\bvertex\s/gi)) budget(++vertices, limits.vertices)
  }
}

// Check the body before PLYLoader allocates list storage. It stops short on
// incomplete ASCII records and can otherwise silently turn a mesh into points.
function plyType(name: string) {
  const width = /^(u?char|u?int8)$/.test(name) ? 1 : /^(u?short|u?int16)$/.test(name) ? 2 :
    /^(u?int|u?int32|float|float32)$/.test(name) ? 4 : /^(double|float64)$/.test(name) ? 8 : 0
  requireInput(width)
  const bits = width * 8 - (name.startsWith('u') ? 0 : 1)
  return { width, max:/^(float|double)/.test(name) ? 0 : 2 ** bits - 1 }
}

type PlyType = ReturnType<typeof plyType>
type PlyField = { type:PlyType; list?:PlyType; corners:boolean }

export function checkPLY(data: Uint8Array, info?: SourceInfo) {
  // A single-byte decoding keeps the payload offset exact with UTF-8 comments.
  const header = /^ply(?:\r\n?|\n)[\s\S]*?[\r\n]end_header(?:\r\n?|\n)/.exec(
    new TextDecoder('latin1').decode(data.subarray(0, 65536)))?.[0]
  requireInput(header)
  const elements: { name:string; count:number; fields:PlyField[] }[] = []
  let format = '', count = 0, vertices = 0
  for (const line of header.split(/[\r\n]+/)) {
    const [field, name, value, item, label] = line.trim().split(/\s+/)
    if (field === 'format') format = name
    if (field === 'element') {
      requireInput(/^\d+$/.test(value))
      const size = Number(value)
      count = budget(count + size, limits.vertices + limits.indices / 3)
      if (name === 'vertex') vertices = budget(vertices + size, limits.vertices)
      elements.push({ name, count:size, fields:[] })
    }
    if (field === 'property') {
      const element = elements.at(-1)
      requireInput(element)
      const list = name === 'list' ? plyType(value) : undefined
      const type = plyType(list ? item : name)
      const corners = element.name === 'face' && (label === 'vertex_indices' || label === 'vertex_index')
      requireInput((!list || list.max) && (!corners || type.max))
      element.fields.push({type,list,corners})
    }
  }
  const ascii = format === 'ascii', little = format === 'binary_little_endian'
  requireInput(vertices && (ascii || little || format === 'binary_big_endian'))
  const view = new DataView(data.buffer,data.byteOffset,data.byteLength)
  let offset = header.length, indices = 0
  function whitespace() {
    while (offset < data.length && (data[offset] === 32 || (data[offset] >= 9 && data[offset] <= 13))) offset++
  }
  function token() {
    whitespace()
    const start = offset
    while (offset < data.length && data[offset] > 32) offset++
    requireInput(offset > start)
    return start
  }
  function positive(type: PlyType) {
    let n = 0
    if (ascii) {
      let start = token()
      if (data[start] === 43) start++ // optional plus sign
      requireInput(start < offset)
      for (let i=start; i<offset; i++) {
        const digit = data[i]-48
        requireInput(digit >= 0 && digit <= 9)
        n = n*10 + digit
      }
    } else {
      requireInput(offset + type.width <= data.length)
      n = type.width === 1 ? data[offset] : type.width === 2 ?
        view.getUint16(offset,little) : view.getUint32(offset,little)
      offset += type.width
    }
    requireInput(n <= type.max)
    return n
  }
  for (const { name, count, fields } of elements) {
    if (!count) continue
    requireInput(fields.length && (name !== 'face' || fields.filter(f => f.corners).length === 1))
    for (let row=0; row<count; row++) {
      for (const {type,list,corners} of fields) {
        const length = list ? budget(positive(list),65_535) : 1
        if (corners) {
          requireInput(length === 3 || length === 4, 'format')
          indices = budget(indices + (length-2)*3, limits.indices)
          info?.face(length)
          for (let i=0; i<length; i++) requireInput(positive(type) < vertices)
        } else if (ascii) {
          for (let i=0; i<length; i++) token()
        } else {
          offset += type.width * length
          requireInput(offset <= data.length)
        }
      }
    }
  }
  if (ascii) whitespace()
  requireInput(offset === data.length)
  return { vertices, indices }
}

export function checkVOX(data: Uint8Array<ArrayBuffer>) {
  const view = new DataView(data.buffer)
  const uint = (offset: number) => view.getUint32(offset, true)
  requireInput(uint(0) === 0x20584f56 && [150, 200].includes(uint(4)), 'format')
  let cells = 0, voxels = 0, chunks = 0
  for (let p = 8; p < data.length;) {
    budget(++chunks, limits.nodes)
    const tag = text(data.subarray(p, p + 4))
    const length = uint(p + 4)
    p += 12
    requireInput(p + length <= data.length)
    if (tag === 'SIZE') {
      requireInput(length >= 12)
      const dims = [uint(p), uint(p + 4), uint(p + 8)]
      for (const value of dims) requireInput(budget(value, 256) > 0)
      cells = budget(cells + dims[0] * dims[1] * dims[2], 64 * 1024 ** 2)
    } else if (tag === 'XYZI') {
      requireInput(length === 4 + uint(p) * 4)
      voxels = budget(voxels + uint(p), 1_000_000)
    } else if (tag === 'RGBA') requireInput(length === 1024)
    p += length
  }
  requireInput(cells && voxels, 'empty')
}

export function prepareFBX(data: Uint8Array<ArrayBuffer>, image: (data: Uint8Array<ArrayBuffer>) => string,
  info: SourceInfo) {
  let total = 0
  if (text(data.subarray(0, 18)) !== 'Kaydara FBX Binary') {
    const source = text(data)
    requireInput(/\bFBXVersion:\s*\d+/.test(source), 'format')
    requireInput(!/blob:/i.test(source), 'external')
    for (const match of source.matchAll(/:\s*\*(\d+)\s*\{/g)) {
      total = budget(total + 8 * Number(match[1]), limits.decodedBytes)
    }
    info.asciiFBX(source)
    return data.buffer
  }
  const view = new DataView(data.buffer)
  const uint = (p: number) => view.getUint32(p, true)
  const version = uint(23)
  requireInput(version >= 6400 && version < 8000, 'format')
  const width = version >= 7500 ? 8 : 4
  const read = (p: number) => width === 4 ? uint(p) : Number(view.getBigUint64(p, true))
  const header = 3 * width + 1
  let records = 0, prepared = data

  function recordsUntil(start: number, stop: number, depth: number, parent?: string) {
    budget(depth, limits.depth)
    let p = start
    while (p < stop) {
      budget(++records, 1_000_000)
      const end = read(p)
      if (!end) {
        requireInput(depth === 0 || p + header === stop)
        return
      }
      requireInput(end >= p + header && end <= stop)
      const count = read(p + width)
      const length = read(p + width * 2)
      const nameSize = data[p + header - 1]
      p += header
      const name = text(data.subarray(p, p + nameSize))
      p += nameSize
      const next = p + length
      requireInput(next <= end && count <= length)
      const polygons = name === 'PolygonVertexIndex'
      if (polygons && (parent !== 'Geometry' || count !== 1 || String.fromCharCode(data[p]) !== 'i')) info.unknown()
      for (let i = 0; i < count; i++) {
        const type = String.fromCharCode(data[p++])
        if (type === 'S' || type === 'R') {
          const n = uint(p)
          p += 4
          requireInput(p + n <= next)
          const value = data.subarray(p, p + n)
          if (type === 'R' && parent === 'Video' && name === 'Content' && n) {
            // r188 creates object URLs even for unused binary FBX images. Route
            // them through the string path using a loader-local marker. Keeping
            // the field's length unchanged preserves all absolute node offsets.
            const marker = new TextEncoder().encode(image(value) + '\0')
            requireInput(marker.length <= n)
            if (prepared === data) prepared = data.slice()
            prepared[p - 5] = 83 // S, the FBX string property tag
            prepared.set(marker, p)
          }
          if (type === 'S') requireInput(!/blob:/i.test(new TextDecoder().decode(value)), 'external')
          p += n
        } else if ('bcdfil'.includes(type)) {
          const n = uint(p)
          const encoding = uint(p + 4)
          const compressed = uint(p + 8)
          const size = n * ('bc'.includes(type) ? 1 : 'fi'.includes(type) ? 4 : 8)
          total = budget(total + 8 * n, limits.decodedBytes)
          requireInput(encoding === 0 || encoding === 1)
          const begin = p + 12
          p = begin + (encoding === 0 ? size : compressed)
          requireInput(p <= next)
          if (polygons && type === 'i') info.binaryFBX(data.subarray(begin, p), n, encoding === 1)
        } else {
          const index = 'CYIFLD'.indexOf(type)
          requireInput(index !== -1)
          p += [1, 2, 4, 4, 8, 8][index]
        }
        requireInput(p <= next)
      }
      requireInput(p === next)
      if (next < end) recordsUntil(next, end, depth + 1, name)
      p = end
    }
  }
  recordsUntil(27, data.length, 0)
  return prepared.buffer
}
