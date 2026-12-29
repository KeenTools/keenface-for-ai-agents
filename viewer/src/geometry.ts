// SPDX-License-Identifier: Apache-2.0
import * as mat3 from 'gl-matrix/mat3'
import * as mat4 from 'gl-matrix/mat4'
import * as vec3 from 'gl-matrix/vec3'
import { Accessors } from './accessors'
import { check, get, integer, limits, num, type Primitive } from './gltf'

export function jointMatrices(reader: Accessors, skinIndex: number, worlds: Map<number, mat4>) {
  const skin = get(reader.file.json.skins, skinIndex)
  check(Array.isArray(skin.joints) && skin.joints.length > 0 && skin.joints.length <= 1024, 'limit')
  const bind = skin.inverseBindMatrices
  if (bind !== undefined) {
    const accessor = get(reader.file.json.accessors, bind)
    check(accessor.componentType === 5126 && accessor.count >= skin.joints.length)
  }
  const inverse = bind === undefined ? null : reader.read(bind, 16)
  return skin.joints.map((id, i) => {
    const world = worlds.get(id)
    check(world)
    return inverse ? mat4.multiply(mat4.create(), world, inverse.subarray(i * 16, i * 16 + 16)) : world
  })
}

// The initial bounds include all influence sets. The same path handles assets
// with more than the four weights supported by Three.js's GPU skinning.
export function influences(reader: Accessors, primitive: Primitive, count: number) {
  const attributes = primitive.attributes
  const sets = []
  for (let i = 0; attributes['JOINTS_' + i] !== undefined; i++) {
    check(i < 4, 'limit')
    sets.push({
      joints: reader.read(attributes['JOINTS_' + i], 4, count),
      weights: reader.read(attributes['WEIGHTS_' + i], 4, count),
    })
  }
  check(sets.length > 0)
  return sets
}

export function skinGeometry(sets: ReturnType<typeof influences>, palette: mat4[],
  positions: Float32Array, normals?: Float32Array, tangents?: Float32Array) {
  const count = positions.length / 3
  const matrix = new Float32Array(16)
  const normal = mat3.create()
  const tangent = mat3.create()
  const v = vec3.create()
  for (let i = 0; i < count; i++) {
    matrix.fill(0)
    let sum = 0
    for (const { joints, weights } of sets) {
      for (let j = 4 * i; j < 4 * i + 4; j++) {
        const weight = weights[j]
        if (weight === 0) continue
        const m = get(palette, joints[j])
        for (let k = 0; k < 16; k++) matrix[k] += weight * m[k]
        sum += weight
      }
    }
    check(sum > 0)
    for (let k = 0; k < 16; k++) matrix[k] /= sum
    const pos = positions.subarray(i * 3, i * 3 + 3)
    vec3.transformMat4(pos, pos, matrix)
    if (normals && mat3.normalFromMat4(normal, matrix)) {
      const n = normals.subarray(i * 3, i * 3 + 3)
      vec3.transformMat3(n, n, normal)
    }
    if (tangents) {
      const t = tangents.subarray(i * 4, i * 4 + 3)
      vec3.transformMat3(v, t, mat3.fromMat4(tangent, matrix))
      t.set(Array.from(v))
      if (mat3.determinant(tangent) < 0) tangents[i * 4 + 3] *= -1
    }
  }
}

export function geometry(reader: Accessors, primitive: Primitive, weights: number[], joints?: mat4[]) {
  const attrs = primitive.attributes
  const position = get(reader.file.json.accessors, attrs.POSITION)
  check(!primitive.extensions?.KHR_draco_mesh_compression || position.bufferView !== undefined, 'codec')
  const count = integer(position.count, limits.vertices)
  const points = reader.read(attrs.POSITION, 3)
  const optional = (name: string, width: number) => attrs[name] === undefined
    ? undefined : reader.read(attrs[name], width, count)
  const normals = optional('NORMAL', 3)
  const tangents = normals && optional('TANGENT', 4)
  const targets = primitive.targets ?? []
  check(Array.isArray(targets) && targets.length <= 1024, 'limit')
  check(Array.isArray(weights) && (!weights.length || weights.length === targets.length))
  for (let i = 0; i < weights.length; i++) {
    const weight = num(weights[i])
    if (!weight) continue
    const add = (name: string, out: Float32Array | undefined, stride: number) => {
      const source = targets[i][name]
      if (source === undefined || !out) return
      const delta = reader.read(source, 3, count)
      for (let j = 0; j < count; j++) {
        for (let k = 0; k < 3; k++) out[j * stride + k] += weight * delta[j * 3 + k]
      }
    }
    add('POSITION', points, 3)
    add('NORMAL', normals, 3)
    add('TANGENT', tangents, 4)
  }
  if (joints) skinGeometry(influences(reader,primitive,count), joints, points, normals, tangents)
  const colorSize = attrs.COLOR_0 !== undefined &&
    get(reader.file.json.accessors, attrs.COLOR_0).type === 'VEC3' ? 3 : 4
  const attributes = [points, normals, tangents, optional('TEXCOORD_0', 2),
    optional('TEXCOORD_1', 2), optional('COLOR_0', colorSize)]
  let indices: Uint32Array | undefined
  if (primitive.indices !== undefined) {
    const values = reader.read(primitive.indices, 1, undefined, true)
    reader.reserve(values.length)
    indices = new Uint32Array(values.length)
    for (let i = 0; i < values.length; i++) indices[i] = integer(values[i], count - 1)
  }
  const size = indices?.length ?? count
  const mode = integer(primitive.mode ?? 4, 6)
  const triangles = mode < 4 ? 0 : mode === 4 ? Math.floor(size / 3) : size - 2
  check(size >= [1,2,2,2,3,3,3][mode] && (mode !== 4 || size % 3 === 0) && (mode !== 1 || size % 2 === 0))
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity]
  for (let j = 0; j < size; j++) {
    const i = indices ? indices[j] * 3 : j * 3
    for (let k = 0; k < 3; k++) {
      const v = num(points[i + k])
      min[k] = Math.min(min[k], v)
      max[k] = Math.max(max[k], v)
    }
  }
  return { attributes, sizes: [3, 3, 4, 2, 2, colorSize], indices, size, mode, triangles, min, max, count, points }
}

export type Geometry = ReturnType<typeof geometry>

export function edges({ triangles, indices, mode }: Pick<Geometry, 'triangles' | 'indices' | 'mode'>) {
  const lines = new Uint32Array(triangles * 6)
  const vertex = (i: number) => indices ? indices[i] : i
  for (let i = 0; i < triangles; i++) {
    const j = mode === 4 ? i * 3 : i
    const a = vertex(mode === 6 ? 0 : j), b = vertex(j + 1), c = vertex(j + 2)
    lines[i * 6] = lines[i * 6 + 5] = a
    lines[i * 6 + 1] = lines[i * 6 + 2] = b
    lines[i * 6 + 3] = lines[i * 6 + 4] = c
  }
  return lines
}
