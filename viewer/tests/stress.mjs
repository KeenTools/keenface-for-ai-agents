// SPDX-License-Identifier: Apache-2.0
import { panel } from './fixture.mjs'
import { png } from '../model/pack.mjs'

// A pixel-budget test, not a timing proxy for a photographed subject. Highly
// compressible maps keep this fixture local and small. No external assets.
export function largePanel() {
  return panel({ maps:false, edit(j, base, w) {
    j.extensionsUsed = ['KHR_materials_specular']
    j.materials = []
    const sizes = [4096,4096,4096,4096,2048,1024,1024,1024,1024,1024,1024]
    function map(rgba) {
      const n = sizes.shift()
      return { index:w.texture(png(n,n,()=>rgba)) }
    }
    const POSITION = w.accessor(new Float32Array(12).fill(25), 'VEC3', { min:[25,25,25],max:[25,25,25] })
    const mesh = j.meshes[0]
    mesh.weights = Array(51).fill(0)
    mesh.primitives = [-2,0,2].map((x,material) => {
      j.materials.push({
        pbrMetallicRoughness: {
          baseColorTexture:map([210,95+material*35,38,255]),
          metallicRoughnessTexture:map([0,99,0,255]), metallicFactor:0,
        },
        normalTexture:map([128,125,255,255]),
        extensions:material<2 ? { KHR_materials_specular:{ specularTexture:map([0,0,0,176]) } } : {},
      })
      const points = [x-1,-1,0, x+1,-1,0, x+1,1,0, x-1,1,0]
      const position = w.accessor(new Float32Array(points),'VEC3',{ min:[x-1,-1,0],max:[x+1,1,0] })
      return { ...base, material, attributes:{ ...base.attributes, POSITION:position },
        targets:mesh.weights.map(()=>({ POSITION })) }
    })
  } })
}
