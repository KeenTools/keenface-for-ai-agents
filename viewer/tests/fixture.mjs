// SPDX-License-Identifier: Apache-2.0
import { Writer, png } from '../model/pack.mjs'

// A 4 x 4 solid RGB(128,128,128) generated with sharp 0.35.6, lossless AVIF.
export const gray = 'AAAAHGZ0eXBhdmlmAAAAAG1pZjFhdmlmbWlhZgAAAOptZXRhAAAAAAAAACFoZGxyAAAAAAAAAABwaWN0AAAAAAAAAAAAAAAAAAAAACJpbG9jAAAAAERAAAEAAQAAAAABDgABAAAAAAAAABMAAAAjaWluZgAAAAAAAQAAABVpbmZlAgAAAAABAABhdjAxAAAAAA5waXRtAAAAAAABAAAAamlwcnAAAABLaXBjbwAAAAxhdjFDgSACAAAAABNjb2xybmNseAABAA0AAIAAAAAUaXNwZQAAAAAAAAAEAAAABAAAABBwaXhpAAAAAAMICAgAAAAXaXBtYQAAAAAAAAABAAEEgQIDBAAAABttZGF0EgAKCDgEfYQENACAMgUQAAALQA=='

export function panel(options = {}) {
  const w = new Writer()
  const j = w.json
  const attributes = {
    POSITION: w.accessor(new Float32Array([-1,-1,0, 1,-1,0, 1,1,0, -1,1,0]), 'VEC3',
      { min: [-1,-1,0], max: [1,1,0] }),
    NORMAL: w.accessor(new Float32Array([0,0,1, 0,0,1, 0,0,1, 0,0,1]), 'VEC3'),
    TEXCOORD_0: w.accessor(new Float32Array([0,1, 1,1, 1,0, 0,0]), 'VEC2'),
  }
  const indices = w.accessor(new Uint16Array([0,1,2,0,2,3]), 'SCALAR', {}, true)
  const primitive = { attributes, indices }
  j.meshes[0].primitives.push(primitive)
  if (options.maps !== false) {
    const index = w.texture(options.rgb ? png(4,4,()=>[17,64,224],3) :
      png(4, 4, options.pixel ?? (() => [17,64,224,161])))
    const normal = w.texture(options.rgb ? png(4,4,()=>[128,200,232],3) :
      png(4, 4, () => [128, 200, 232, 255]))
    primitive.material = 0
    j.extensionsUsed = ['KHR_materials_specular']
    j.materials = [{
      pbrMetallicRoughness: {
        baseColorTexture: { index }, baseColorFactor: [0.1,0.1,0.1,1],
        metallicRoughnessTexture: { index }, roughnessFactor: 0.5, metallicFactor: 0.25,
      },
      normalTexture: { index: normal },
      extensions: { KHR_materials_specular: { specularTexture: { index }, specularFactor: 0.25,
        specularColorTexture: { index }, specularColorFactor: [0.1,0.5,0.25] } },
    }]
  }
  options.edit?.(j, primitive, w)
  return w.finish()
}

export function rigged({ explicit = true, mirrored = true } = {}) {
  return panel({ maps: false, edit(j, p, w) {
    const identity = [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]
    const m = w.accessor(new Float32Array([...identity, ...identity]), 'MAT4')
    delete j.bufferViews[j.accessors[m].bufferView].target
    j.skins = [{ joints: [1], inverseBindMatrices: m }]
    if (explicit) j.skins[0].skeleton = 1
    j.nodes.push({ scale: [mirrored ? -1 : 1,1,1] })
    j.scenes[0].nodes.push(1)
    j.nodes[0].skin = 0
    p.attributes.JOINTS_0 = w.accessor(new Uint8Array(16), 'VEC4')
    p.attributes.WEIGHTS_0 = w.accessor(new Float32Array([1,0,0,0, 1,0,0,0, 1,0,0,0, 1,0,0,0]), 'VEC4')
  } })
}

export function shell() {
  return panel({ edit(j, p, w) {
    j.extensionsUsed.push('KHR_materials_clearcoat', 'KHR_materials_ior')
    const material = j.materials.push({
      alphaMode: 'BLEND',
      pbrMetallicRoughness: { baseColorFactor: [.5,.5,.5,.07], metallicFactor: 0 },
      extensions: { KHR_materials_ior: { ior: 1.38 }, KHR_materials_clearcoat: { clearcoatFactor: 1 } },
    }) - 1
    const POSITION = w.accessor(new Float32Array([-.8,-.8,.1, .8,-.8,.1, .8,.8,.1, -.8,.8,.1]),
      'VEC3', { min: [-.8,-.8,.1], max: [.8,.8,.1] })
    j.meshes[0].primitives.push({ ...p, material, attributes: { ...p.attributes, POSITION } })
  } })
}

export function outlier() {
  return panel({ maps: false, edit(j, p, w) {
    p.attributes.POSITION = w.accessor(new Float32Array([-1,-1,0, 1,-1,0, 1,1,0, 1100,1300,0]),
      'VEC3', { min: [-1,-1,0], max: [1100,1300,0] })
    p.indices = w.accessor(new Uint16Array([0,1,2]), 'SCALAR', {}, true)
  } })
}

export function split() {
  return panel({ edit(j,p,w) {
    const coordinates = x => new Float32Array([x-.5,-1,0, x+.5,-1,0, x+.5,1,0, x-.5,1,0])
    p.attributes.POSITION = w.accessor(coordinates(-.5), 'VEC3', { min: [-1,-1,0], max: [0,1,0] })
    const right = w.accessor(coordinates(.5), 'VEC3', { min: [0,-1,0], max: [1,1,0] })
    const index = w.texture(png(2,2,()=>[244,98,9,255]))
    j.materials.push({ pbrMetallicRoughness: { baseColorTexture: { index } } })
    j.meshes[0].primitives.push({ ...p, material: 1, attributes: { ...p.attributes, POSITION:right } })
  } })
}

export function inactiveTargets() {
  return panel({ maps: false, edit(j,p,w) {
    const POSITION = w.accessor(new Float32Array(12).fill(100), 'VEC3',
      { min:[100,100,100], max:[100,100,100] })
    p.targets = Array.from({ length:51 }, () => ({ POSITION }))
    j.meshes[0].weights = new Array(51).fill(0)
  } })
}

// Three independent calibration cards. The two smaller cards let the
// portrait crop and depth passes run without storing a portrait in tests.
export function cards() {
  return panel({rgb:true,edit(j,p,w) {
    for (const x of [-.35,.35]) {
      const positions = new Float32Array([x-.1,.1,.1, x+.1,.1,.1, x+.1,.3,.1, x-.1,.3,.1])
      const POSITION = w.accessor(positions,'VEC3',{min:[x-.1,.1,.1],max:[x+.1,.3,.1]})
      j.meshes[0].primitives.push({...p,attributes:{...p.attributes,POSITION}})
    }
  }})
}
