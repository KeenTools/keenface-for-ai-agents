// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 KeenTools. Adapted for the standalone Three.js viewer.
import { MeshPhysicalMaterial, type Texture } from 'three'
import { NEW_SKIN_SPECULAR_INTENSITY } from './skinScatter'
import { insertAfter } from './shaderAnchor'

interface SkinMaps {
  normal: Texture | null
  roughness: Texture | null
  specular: Texture | null
  specularRed: boolean
  roughnessFactor: number
}

// The production preset keeps the entire roughness and specular ranges,
// with a linear response. The artist's normals and the lighting pass use
// the same factors. Without a map, use the calibrated diffuse skin finish.
export function createSkinMaterial(base:Texture, maps:SkinMaps) {
  const material = new MeshPhysicalMaterial({
    map:base, normalMap:maps.normal, roughnessMap:maps.roughness,
    roughness:maps.roughness ? maps.roughnessFactor : .88, metalness:0,
    specularIntensityMap:maps.specular,
    specularIntensity:maps.specular ? NEW_SKIN_SPECULAR_INTENSITY : .5,
  })
  if (!maps.specular) return material

  // Modulate the physical specular color once, after Three.js has calculated
  // Fresnel reflectance. Keep the texture's own UV channel and transform.
  const component = maps.specularRed ? 'r' : 'a'
  material.onBeforeCompile = shader => {
    const anchor = '#include <lights_physical_fragment>'
    shader.fragmentShader = insertAfter(shader.fragmentShader,anchor,
      `material.specularColor *= texture2D( specularIntensityMap, vSpecularIntensityMapUv ).${component};`)
      .replace(anchor,'#undef USE_SPECULAR_INTENSITYMAP\n' + anchor)
  }
  material.customProgramCacheKey = () => 'pbr-skin-' + component
  return material
}
