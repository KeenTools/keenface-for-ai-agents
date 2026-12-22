// SPDX-License-Identifier: Apache-2.0
import {
  Group, Mesh, MeshStandardMaterial, Points, PointsMaterial,
  type LoadingManager, type Object3D,
} from 'three'
import { motion } from './bvh'
import { ColladaLoader } from 'three/addons/loaders/ColladaLoader.js'
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js'
import { MTLLoader } from 'three/addons/loaders/MTLLoader.js'
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js'
import { PLYLoader } from 'three/addons/loaders/PLYLoader.js'
import { STLLoader } from 'three/addons/loaders/STLLoader.js'
import { ThreeMFLoader } from 'three/addons/loaders/3MFLoader.js'
import { USDLoader } from 'three/addons/loaders/USDLoader.js'
import { buildMesh, VOXLoader } from 'three/addons/loaders/VOXLoader.js'
import { limits, ViewerError } from '../api'
import { checkPackage, checkXML } from './archive'
import { budget, bytes, Files, relativePath, requireInput, text } from './files'
import { checkPLY, checkSTL, checkVOX, prepareFBX } from './guard'
import type { SourceInfo } from './polygons'
import type { Resources } from './resources'

async function wavefront(source: string, files: Files, manager: LoadingManager, info: SourceInfo) {
  const loader = new OBJLoader(manager)
  const libraries = new Map<File, string>()
  // Count and load the same logical records, including continued face lines.
  source = source.replace(/\\\r?\n/g, '').replace(/[ \t]#[^\r\n]*/g, '')
  let vertices = 0, expanded = 0
  for (const match of source.matchAll(/^[ \t]*(v|f|mtllib)[ \t]+(.+)$/gm)) {
    if (match[1] === 'v') budget(++vertices, limits.vertices)
    else if (match[1] === 'f') {
      const corners = match[2].trim().split(/\s+/)
      expanded = budget(expanded + Math.max(0, corners.length - 2) * 3, limits.vertices)
      info.face(corners.length)
    } else {
      const names = match[2].trim()
      const whole = files.find(names)
      requireInput(whole !== null, 'external')
      for (const name of whole ? [names] : names.split(/\s+/)) {
        const library = whole ?? files.find(name)
        requireInput(library !== null, 'external')
        if (library) libraries.set(library, relativePath(name.replaceAll('\\', '/')))
        else info.missingMTL = true
      }
    }
  }
  if (!libraries.size && !info.missingMTL) {
    const mtl = files.matching(/\.mtl$/i)
    if (mtl.length === 1) libraries.set(mtl[0], '')
  }
  if (libraries.size) {
    const parser = new MTLLoader(manager)
    const creators = new Map<string, MTLLoader.MaterialCreator>()
    for (const [file, path] of libraries) {
      // MTLLoader splits the directive at the first literal space. Normalize
      // that delimiter only so spaces inside material and image names survive.
      const mtl = text(await bytes(file, files.signal))
        .replace(/[ \t]#[^\r\n]*/g, '').replace(/^[ \t]*(\S+)[ \t]+/gm, '$1 ')
      const owner = parser.parse(mtl, path)
      for (const name of Object.keys(owner.materialsInfo)) creators.set(name, owner)
    }
    // A material library's texture paths are relative to that library.
    const all = parser.parse('', '')
    all.create = name => creators.get(name)?.create(name) ?? new MeshStandardMaterial({ name })
    loader.setMaterials(all)
  }
  return loader.parse(source)
}

export async function scene(format: string, data: Uint8Array<ArrayBuffer>,
  files: Files, resources: Resources, info: SourceInfo, worldTravel = false): Promise<Object3D> {
  const { manager, embeddedImage } = resources
  switch (format) {
    case 'obj': return wavefront(text(data), files, manager, info)
    case 'bvh': return motion(text(data), manager, worldTravel)
    case 'fbx': {
      requireInput(resources.fbx)
      const buffer = prepareFBX(data, resources.fbx.embedded, info)
      try {
        return new FBXLoader(manager).parse(buffer, '')
      } finally {
        // r188 retains its last FBX tree, connections and scene in module
        // scope and exposes no reset API. Drop those references immediately.
        const empty = '; FBX 7.4.0 project file\nFBXHeaderExtension:  {\n\tFBXVersion: 7400\n}\nObjects:  {\n}\n'
        new FBXLoader(manager).parse(new TextEncoder().encode(empty).buffer, '')
      }
    }
    case 'stl':
    case 'ply': {
      const ply = format === 'ply'
      const layout = ply ? checkPLY(data,info) : undefined
      if (!ply) checkSTL(data)
      const geometry = (ply ? new PLYLoader(manager) : new STLLoader(manager)).parse(data.buffer)
      const vertexColors = geometry.hasAttribute('color')
      if (layout) {
        // Per-face colors and texture coordinates expand the mesh into a
        // non-indexed triangle list. Only a file without faces is a point cloud.
        const count = geometry.getAttribute('position').count
        if (geometry.index) requireInput(count === layout.vertices && geometry.index.count === layout.indices)
        else requireInput(count === (layout.indices || layout.vertices))
        if (!layout.indices) return new Points(geometry, new PointsMaterial({ vertexColors }))
      }
      if (!geometry.hasAttribute('normal')) geometry.computeVertexNormals()
      return new Mesh(geometry, new MeshStandardMaterial({ vertexColors }))
    }
    case 'vox': {
      checkVOX(data)
      const { chunks, scene } = new VOXLoader(manager).parse(data.buffer)
      if (scene) return scene
      const group = new Group()
      for (const chunk of chunks) group.add(buildMesh(chunk))
      return group
    }
    case 'dae': {
      const source = checkXML(text(data))
      requireInput(!/\.tga\b/i.test(source), 'image')
      const result = new ColladaLoader(manager).parse(source, '')
      requireInput(result)
      return result.scene
    }
    case '3mf':
      checkPackage(data, true, embeddedImage)
      return new ThreeMFLoader(manager).parse(data.buffer)
    case 'usd': case 'usda': case 'usdc': case 'usdz':
      checkPackage(data, false, embeddedImage)
      return new USDLoader(manager).parse(data.buffer)
    default: throw new ViewerError('format')
  }
}
