// SPDX-License-Identifier: Apache-2.0
// Tiny writer shared by our procedural sample and tests. Runs only in Node.
import { crc32, deflateSync } from 'node:zlib'

export function glb(json, binary) {
  const text = Buffer.from(JSON.stringify(json))
  const padded = n => Math.ceil(n / 4) * 4
  const out = Buffer.alloc(28 + padded(text.length) + padded(binary.length))
  out.write('glTF')
  out.writeUInt32LE(2, 4)
  out.writeUInt32LE(out.length, 8)
  out.writeUInt32LE(padded(text.length), 12)
  out.write('JSON', 16)
  out.fill(32, 20, 20 + padded(text.length))
  text.copy(out, 20)
  const head = 20 + padded(text.length)
  out.writeUInt32LE(padded(binary.length), head)
  out.write('BIN', head + 4)
  out.set(binary, head + 8)
  return out
}

export class Writer {
  json = {
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [] }], accessors: [], bufferViews: [], buffers: [{ byteLength: 0 }],
  }
  blocks = []

  view(bytes, target) {
    const buffer = this.json.buffers[0]
    const view = { buffer: 0, byteOffset: buffer.byteLength, byteLength: bytes.byteLength, target }
    const block = Buffer.alloc(Math.ceil(bytes.byteLength / 4) * 4)
    block.set(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength))
    buffer.byteLength += block.length
    this.blocks.push(block)
    return this.json.bufferViews.push(view) - 1
  }

  accessor(data, type, options = {}, index = false) {
    const componentType = data instanceof Float32Array ? 5126 : data instanceof Uint32Array ? 5125 :
      data instanceof Uint16Array ? 5123 : data instanceof Int16Array ? 5122 :
        data instanceof Int8Array ? 5120 : 5121
    const count = data.length / ({ SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 })[type]
    return this.json.accessors.push({
      bufferView: this.view(data, index ? 34963 : 34962), componentType, count, type, ...options,
    }) - 1
  }

  texture(data, type = 'image/png') {
    const source = (this.json.images ??= []).push({ bufferView: this.view(data), mimeType: type }) - 1
    return (this.json.textures ??= []).push({ source }) - 1
  }

  finish() { return glb(this.json, Buffer.concat(this.blocks)) }
}

export function pngChunk(type, data) {
  const block = Buffer.alloc(data.length + 12)
  block.writeUInt32BE(data.length)
  block.write(type, 4)
  block.set(data, 8)
  block.writeUInt32BE(crc32(block.subarray(4, -4)), block.length - 4)
  return block
}

export function png(width, height, pixel, components = 4) {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  header[9] = ({2:4,3:2,4:6})[components]
  const rows = Buffer.alloc((width * components + 1) * height)
  for (let y = 0; y < height; y++) {
    let p = (width * components + 1) * y + 1
    for (let x = 0; x < width; x++, p += components) rows.set(pixel(x, y), p)
  }
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(rows, { level: 9 })), pngChunk('IEND', Buffer.alloc(0))])
}
