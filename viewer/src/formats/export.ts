// SPDX-License-Identifier: Apache-2.0
import {
  Material, Mesh, MeshBasicMaterial, MeshPhongMaterial, MeshPhysicalMaterial,
  PointsMaterial, PropertyBinding, SkinnedMesh, Texture, type Object3D,
} from 'three'
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js'
import { limits } from '../api'
import { budget, Files, requireInput } from './files'
import { SourceInfo } from './polygons'
import { Resources } from './resources'
import { scene } from './scene'

// Keep legacy diffuse and normal textures and approximate the Phong lobe.
// glTF's specular color extension can carry Ks and map_Ks from OBJ materials.
function standard(source: Material) {
  if (source instanceof MeshPhongMaterial) {
    return new MeshPhysicalMaterial({
      name: source.name, color: source.color, map: source.map, vertexColors: source.vertexColors,
      emissive: source.emissive, emissiveMap: source.emissiveMap, emissiveIntensity: source.emissiveIntensity,
      normalMap: source.normalMap, normalScale: source.normalScale, aoMap: source.aoMap,
      specularColor: source.specular, specularColorMap: source.specularMap,
      roughness: Math.sqrt(2 / (Math.max(0, source.shininess) + 2)),
      transparent: source.transparent, opacity: source.opacity, alphaTest: source.alphaTest, side: source.side,
    })
  }
  if (source instanceof PointsMaterial) {
    return new MeshBasicMaterial({ color: source.color, vertexColors: source.vertexColors })
  }
  return source
}

export async function exportScene(format: string, data: Uint8Array<ArrayBuffer>, files: Files, worldTravel = false) {
  const resources = new Resources(files, format)
  const release = new Set<{ dispose(): void }>()
  const mapped = new Map<Material, Material>()
  function mapMaterial(material: Material) {
    let result = mapped.get(material)
    if (!result) {
      release.add(material)
      for (const value of Object.values(material)) if (value instanceof Texture) release.add(value)
      result = standard(material)
      mapped.set(material, result)
      release.add(result)
    }
    return result
  }

  let nodes = 0, draws = 0, vertices = 0, indices = 0, memory = 0
  function visit(node: Object3D, depth: number) {
    budget(depth, limits.depth)
    budget(++nodes, limits.nodes)
    const mesh = node as Mesh
    if (mesh.geometry) {
      const geometry = mesh.geometry
      release.add(geometry)
      if (mesh instanceof SkinnedMesh && mesh.skeleton) release.add(mesh.skeleton)
      draws = budget(draws + Math.max(1, geometry.groups.length), limits.draws)
      vertices = budget(vertices + (geometry.getAttribute('position')?.count ?? 0), limits.vertices)
      indices = budget(indices + (geometry.index?.count ?? 0), limits.indices)
      const attributes = [...Object.values(geometry.attributes), ...Object.values(geometry.morphAttributes).flat()]
      for (const attribute of attributes) {
        if (attribute) memory = budget(memory + attribute.array.byteLength, limits.decodedBytes)
      }
      mesh.material = Array.isArray(mesh.material) ? mesh.material.map(mapMaterial) : mapMaterial(mesh.material)
    }
    for (const child of node.children) visit(child, depth + 1)
  }

  try {
    await resources.prepare()
    const info = new SourceInfo()
    const root = await scene(format, data, files, resources, info, worldTravel)
    visit(root, 1)
    requireInput(vertices, 'empty')
    for (const clip of root.animations) {
      for (const track of clip.tracks) {
        memory = budget(memory + track.times.byteLength + track.values.byteLength, limits.decodedBytes)
        // FBXLoader uses numeric influence indices. GLTFExporter merges tracks
        // by dictionary key instead. Keep aliases out of exported targetNames.
        const morph = /^(.*)\.morphTargetInfluences\[(\d+)\]$/.exec(track.name)
        if (morph) {
          const mesh = PropertyBinding.findNode(root, morph[1])
          const index = Number(morph[2])
          requireInput(mesh instanceof Mesh && mesh.morphTargetDictionary &&
            mesh.morphTargetInfluences && index < mesh.morphTargetInfluences.length)
          const key = mesh.uuid + '_' + index
          Object.defineProperty(mesh.morphTargetDictionary, key, { value: index })
          track.name = morph[1] + '.morphTargetInfluences[' + key + ']'
          memory = budget(memory + track.times.length * mesh.morphTargetInfluences.length * 4, limits.decodedBytes)
        }
      }
    }
    await resources.finish()
    if (resources.fbx) info.texturesResized = await resources.fbx.decode(mapped.values())
    const exporter = new GLTFExporter()
    const extras = info.extras()
    if (extras) exporter.register(writer => ({
      afterParse() {
        // The addon exposes its document to plugins, but r187's types omit it.
        const { json } = writer as typeof writer & { json: { asset: { extras?: object } } }
        json.asset.extras = extras
      },
    }))
    const result = await exporter.parseAsync(root, {
      binary: true, animations: root.animations, maxTextureSize: limits.dimension, onlyVisible: false,
    })
    files.signal.throwIfAborted()
    requireInput(result instanceof ArrayBuffer)
    budget(result.byteLength)
    return result
  } finally {
    resources.dispose()
    for (const resource of release) resource.dispose()
  }
}
