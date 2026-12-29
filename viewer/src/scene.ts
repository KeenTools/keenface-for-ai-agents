// SPDX-License-Identifier: Apache-2.0
import * as mat3 from 'gl-matrix/mat3'
import * as mat4 from 'gl-matrix/mat4'
import * as vec3 from 'gl-matrix/vec3'
import type { LoadOptions, PrimitiveHint, Surface } from './api'
import { classify, hints } from './profile'
import { Accessors } from './accessors'
import { geometry, jointMatrices, type Geometry } from './geometry'
import { check, get, integer, limits, num, vector, type Parsed, type Primitive } from './gltf'
import { channels, readMaterial, type Material, type Mode } from './material'

function trs(translation?: number[], rotation?: number[], scale?: number[]) {
  const q = vector(rotation ?? [0, 0, 0, 1], 4)
  check(Math.abs(Math.hypot(...q) - 1) < 0.01)
  return mat4.fromRotationTranslationScale(mat4.create(), q,
    vector(translation ?? [0, 0, 0], 3), vector(scale ?? [1, 1, 1], 3))
}

function nodeTransforms({ json }: Parsed) {
  const worlds = new Map<number, mat4>()
  const parents = new Map<number, number>()
  const visit = (id: number, parent: mat4, depth: number) => {
    check(depth <= limits.depth, 'limit')
    check(!worlds.has(id))
    const node = get(json.nodes, id)
    const local = node.matrix ? vector(node.matrix, 16) : trs(node.translation, node.rotation, node.scale)
    const world = mat4.multiply(mat4.create(), parent, local)
    check(world[3] === 0 && world[7] === 0 && world[11] === 0 && world[15] === 1)
    worlds.set(id, world)
    check(!node.children || Array.isArray(node.children))
    for (const child of node.children ?? []) {
      parents.set(child, id)
      visit(child, world, depth + 1)
    }
  }
  const roots = get(json.scenes, json.scene ?? 0).nodes ?? []
  check(Array.isArray(roots))
  for (const root of roots) visit(root, mat4.create(), 0)
  return { worlds, parents }
}

// A baked skin doesn't inherit the mesh node's transform. Its front face
// comes from skeleton, or from the lowest common ancestor of all joints.
function rootJoint(joints: number[], parents: Map<number, number>) {
  let common: number[] = []
  for (const id of joints) {
    const chain = [id]
    while (parents.has(chain[0])) chain.unshift(parents.get(chain[0])!)
    if (!common.length) common = chain
    let i = 0
    while (i < common.length && common[i] === chain[i]) i++
    check(i)
    common.length = i
  }
  return common[common.length - 1]
}

function instances(reader: Accessors, world: mat4, attrs?: Record<string, number>) {
  if (!attrs) return [world]
  const index = attrs.TRANSLATION ?? attrs.ROTATION ?? attrs.SCALE ?? Object.values(attrs)[0]
  const count = integer(get(reader.file.json.accessors, index).count)
  check(count > 0 && count <= limits.draws, 'limit')
  const stream = (name: string, width: number) => {
    if (attrs[name] === undefined) return () => undefined
    const data = reader.read(attrs[name], width, count)
    return (i: number) => Array.from(data.subarray(i * width, (i + 1) * width))
  }
  const t = stream('TRANSLATION', 3), q = stream('ROTATION', 4), s = stream('SCALE', 3)
  return Array.from({ length: count }, (_, i) => mat4.multiply(mat4.create(), world, trs(t(i), q(i), s(i))))
}

export interface Draw {
  node: number
  definition: Primitive
  specularRed: boolean
  surface: Surface
  hint?: PrimitiveHint
  span: number[]
  mesh: Geometry
  material: Material
  model: mat4
  normal: mat3
  mirrored: boolean
  handedness: number
  center: vec3
}

export function scene(file: Parsed, options: LoadOptions = {}) {
  const json = file.json
  const labels = hints(json, options)
  const reader = new Accessors(file)
  const { worlds, parents } = nodeTransforms(file)
  const materials = new Map<number, Material>()
  const skins = new Map<number, { matrices: mat4[]; mirrored: boolean }>()
  const shared = new Map<Primitive, Geometry>()
  const wireMeshes = new Set<Geometry>()
  const draws: Draw[] = []
  let vertices = 0, elements = 0, triangles = 0, attempted = 0, wireBytes = 0
  const low = vec3.fromValues(Infinity, Infinity, Infinity)
  const high = vec3.fromValues(-Infinity, -Infinity, -Infinity)
  const point = vec3.create()
  for (const [id, world] of worlds) {
    const node = get(json.nodes, id)
    if (node.mesh === undefined) continue
    const mesh = get(json.meshes, node.mesh)
    check(Array.isArray(mesh.primitives) && mesh.primitives.length > 0)
    if (node.skin !== undefined && !skins.has(node.skin)) {
      const def = get(json.skins, node.skin)
      const matrices = jointMatrices(reader, node.skin, worlds)
      const root = worlds.get(def.skeleton ?? rootJoint(def.joints, parents))
      check(root)
      skins.set(node.skin, { matrices, mirrored: mat4.determinant(root) < 0 })
    }
    const skin = node.skin === undefined ? undefined : skins.get(node.skin)
    const joints = skin?.matrices
    const transforms = instances(reader, joints ? mat4.create() : world,
      node.extensions?.EXT_mesh_gpu_instancing?.attributes)
    attempted += transforms.length * mesh.primitives.length
    check(attempted <= limits.draws, 'limit')
    const visible = transforms.filter(m => mat4.determinant(m) !== 0)
    if (!visible.length) continue
    for (const p of mesh.primitives) {
      const index = p.material ?? -1
      if (p.material !== undefined) integer(index)
      if (!materials.has(index)) {
        materials.set(index, readMaterial(json, index === -1 ? {} : get(json.materials, index)))
      }
      const material = materials.get(index)!
      const reusable = !node.weights && !joints && !p.targets?.length
      const data = (reusable && shared.get(p)) || geometry(reader, p, node.weights ?? mesh.weights ?? [], joints)
      if (reusable) shared.set(p, data)
      if (!wireMeshes.has(data)) {
        wireBytes += data.triangles * 6 * Uint32Array.BYTES_PER_ELEMENT
        wireMeshes.add(data)
      }
      for (const slot of material.slots) if (slot) check(data.attributes[3 + slot.uv], 'uv')
      for (const model of visible) {
        const normal = mat3.normalFromMat4(mat3.create(), model)
        if (!normal) continue
        vertices += data.count
        elements += data.size
        triangles += data.triangles
        check(draws.length < limits.draws && vertices <= limits.vertices && elements <= limits.indices, 'limit')
        const lower = vec3.fromValues(Infinity,Infinity,Infinity)
        const upper = vec3.fromValues(-Infinity,-Infinity,-Infinity)
        for (let j = 0; j < data.size; j++) {
          const i = (data.indices ? data.indices[j] : j) * 3
          vec3.set(point, data.points[i], data.points[i + 1], data.points[i + 2])
          vec3.transformMat4(point, point, model)
          vec3.min(lower, lower, point)
          vec3.max(upper, upper, point)
        }
        vec3.min(low,low,lower)
        vec3.max(high,high,upper)
        const center = vec3.lerp(vec3.create(), lower, upper, 0.5)
        const span = [0,1,2].map(axis => upper[axis]-lower[axis])
        const hint = labels.get(p)
        const negative = mat4.determinant(model) < 0
        draws.push({ node:id, definition:p, specularRed:false, mesh: data, material, model, normal, center, span, hint, surface:hint?.surface ?? 'surface',
          mirrored: negative !== !!skin?.mirrored, handedness: negative ? -1 : 1 })
      }
    }
  }
  check(draws.length > 0, 'empty')
  const surfaces = draws.filter(d => d.mesh.triangles > 0)
  const profile = classify(surfaces.length ? surfaces : draws, options.profile)
  if (surfaces.length && (options.auxiliaryLines === 'hide' ||
      (profile === 'portrait' && options.auxiliaryLines !== 'show'))) {
    // Auxiliary line lists are common in portrait exports. A points-only
    // scene or an explicit request to display the lines still works.
    for (let i = draws.length - 1; i >= 0; i--) {
      const { mode, count } = draws[i].mesh
      if (mode > 0 && mode < 4) {
        vertices -= count
        draws.splice(i, 1)
      }
    }
    for (let axis = 0; axis < 3; axis++) {
      low[axis] = Math.min(...draws.map(d => d.center[axis] - d.span[axis] / 2))
      high[axis] = Math.max(...draws.map(d => d.center[axis] + d.span[axis] / 2))
    }
  }
  for (const draw of draws) {
    // A material-less portrait is bare geometry. Do not treat skin or
    // teeth as polished metal just because glTF defaults metallicFactor to 1.
    // Other parts can share the original material, so keep it untouched.
    if (draw.definition.material===undefined && draw.surface!=='surface')
      draw.material = {...draw.material,surface:[0,...draw.material.surface.slice(1)]}
    const spec = draw.material.slots[3]
    draw.specularRed = options.specularChannel === 'red' ||
      (options.specularChannel !== 'alpha' && profile === 'portrait' && draw.surface === 'skin' &&
        !!spec && get(json.images, spec.source).mimeType === 'image/avif')
  }
  const center = vec3.lerp(vec3.create(), low, high, 0.5)
  const worldCenter = Object.freeze([center[0],center[1],center[2]] as const)
  const size = vec3.subtract(vec3.create(), high, low)
  const scale = 2 / (num(Math.max(...size)) || 1)
  const fit = mat4.fromScaling(mat4.create(), [scale, scale, scale])
  mat4.translate(fit, fit, vec3.negate(center, center))
  for (const draw of draws) {
    draw.model = mat4.multiply(mat4.create(), fit, draw.model)
    vec3.transformMat4(draw.center, draw.center, fit)
    draw.span = draw.span.map(s => s*scale)
    // A positive uniform fit scale doesn't affect the original normal matrix's direction.
  }
  const { kfSourceTopology:topology, kfImportWarnings:warnings } = json.asset.extras ?? {}
  let sourceTopology
  if (topology) {
    const {triangles,quads,ngons} = topology
    if ([triangles,quads,ngons].every(n => Number.isSafeInteger(n) && n >= 0 && n <= limits.indices))
      sourceTopology = Object.freeze({triangles,quads,ngons})
  }
  if (Array.isArray(warnings) && warnings.includes('missing-mtl'))
    file.warnings.push('The OBJ material library was unavailable. Showing geometry without its materials.')
  if (Array.isArray(warnings) && warnings.includes('fbx-textures-resized'))
    file.warnings.push('Large FBX textures were downscaled to fit the preview memory budget.')
  const modes: Mode[] = ['textured', 'solid']
  if (wireBytes > limits.wireBytes) file.warnings.push('Wireframe exceeds the line buffer limit.')
  else if (triangles) modes.push('wireframe')
  if (triangles) modes.push('unlit','normals')
  for (const [key, , slot] of channels) {
    if (draws.some(({ material }) => material.slots[slot] &&
        (key !== 'metallic' || material.surface[0] > 0))) modes.push(key)
  }
  const origin = vec3.fromValues(fit[12],fit[13],fit[14])
  const normalY = options.normalY === 'up' ? 1 : options.normalY === 'down' ? -1 : 0
  return { draws, modes, sourceTopology, triangles, vertices, size, profile, origin, scale, worldCenter, reader, worlds, parents, fit,
    normalY, wireframe: options.wireframe, warnings: file.warnings }
}

export type Scene = ReturnType<typeof scene>
