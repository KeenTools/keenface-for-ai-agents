// SPDX-License-Identifier: Apache-2.0
import { check, get, integer, limits, viewBytes, type Parsed } from './gltf'

const components = [Int8Array, Uint8Array, Int16Array, Uint16Array, Uint32Array, Float32Array]
const componentTypes = [5120, 5121, 5122, 5123, 5125, 5126]
const widths = new Map([['SCALAR', 1], ['VEC2', 2], ['VEC3', 3], ['VEC4', 4], ['MAT4', 16]])

export class Accessors {
  private budget = limits.decodedBytes

  constructor(readonly file: Parsed) {}

  reserve(elements: number) {
    this.budget -= integer(elements) * 4
    check(this.budget >= 0, 'limit')
  }

  // Repacking also handles interleaved, integer-normalized and sparse accessors.
  // No allocation depends on an unchecked count/stride from the file.
  private data(viewIndex: number, offset: number, type: number, count: number, width: number) {
    const ctor = components[componentTypes.indexOf(type)]
    check(ctor)
    const size = ctor.BYTES_PER_ELEMENT
    const view = get(this.file.json.bufferViews, viewIndex)
    const stride = (view.byteStride ?? width * size) / size
    const buffer = viewBytes(this.file, viewIndex)
    const start = buffer.byteOffset + integer(offset)
    const length = (count - 1) * stride + width
    check(Number.isInteger(stride) && stride >= width && start % size === 0 &&
      offset + length * size <= buffer.byteLength)
    return { values: new ctor(buffer.buffer, start, length), stride }
  }

  read(index: number, width: number, expected?: number, indices = false) {
    const a = get(this.file.json.accessors, index)
    const count = integer(a.count)
    check(count > 0 && widths.get(a.type) === width && (!expected || count === expected))
    check(count <= (indices ? limits.indices : limits.vertices), 'limit')
    const type = a.componentType
    check(componentTypes.includes(type))
    if (indices) check(!a.normalized && [5121, 5123, 5125].includes(type))
    if (a.normalized) check(type >= 5120 && type <= 5123)
    const divisor = a.normalized ? [127, 255, 32767, 65535][type - 5120] : 1
    this.reserve(count * width)
    const out = new Float32Array(count * width)
    const copy = (view: number, offset: number, n: number, sparse?: ArrayLike<number>) => {
      const { values, stride } = this.data(view, offset, type, n, width)
      let last = -1
      for (let i = 0; i < n; i++) {
        const dst = sparse ? sparse[i] : i
        check(dst > last && dst < count)
        last = dst
        for (let j = 0; j < width; j++) {
          const v = values[i * stride + j]
          check(Number.isFinite(v) && Math.abs(v) < 1e20)
          out[dst * width + j] = a.normalized ? Math.max(v / divisor, -1) : v
        }
      }
    }
    if (a.bufferView !== undefined) copy(a.bufferView, a.byteOffset ?? 0, count)
    const s = a.sparse
    if (s) {
      const n = integer(s.count, count)
      const ids = s.indices
      check(n > 0 && [5121, 5123, 5125].includes(ids.componentType))
      const data = this.data(ids.bufferView, ids.byteOffset ?? 0, ids.componentType, n, 1)
      check(data.stride === 1)
      copy(s.values.bufferView, s.values.byteOffset ?? 0, n, data.values)
    }
    return out
  }
}
