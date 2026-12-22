// SPDX-License-Identifier: Apache-2.0
import {
  Color, DoubleSide, FrontSide, LineBasicMaterial, MeshBasicMaterial, MeshLambertMaterial, MeshPhysicalMaterial,
  PointsMaterial, RedFormat, ShaderChunk, Vector2, type Data3DTexture, type Material, type Mesh, type Texture,
} from 'three'
import { createNewCorneaMaterial, createNewEyeballMaterial, restRadius, type SpotTanUniform } from './pbr/eyes'
import { createSkinMaterial } from './pbr/skinMaterial'
import { createNewTeethMaterial } from './pbr/teeth'
import { spotShadowBranch } from './pbr/spotSize'
import type { MaterialSettings } from './api'
import type { Draw, Scene } from './scene'
import type { Resources } from './resources'
import type { LoadedTexture } from './textures'
import grade from './grade.glsl'

export function grading() {
  const materials:Material[] = []
  const values = {
    tableRGB:{ value:null as Data3DTexture | null },
    domainMin:{ value:[0,0,0] as readonly number[] },
    domainMax:{ value:[1,1,1] as readonly number[] },
    kfExposure:{ value:1 },
    grade:{ value:[0,0,0,0] },
  }
  // Apply the host's display transform only on the final pass. Refraction
  // and the skin light buffer must be sampled in linear space.
  function apply(material:Material, unlit:boolean, red:boolean) {
    materials.push(material)
    const compile = material.onBeforeCompile
    const key = material.customProgramCacheKey()
    const packed = material instanceof MeshPhysicalMaterial && material.roughnessMap?.format === RedFormat
    material.customProgramCacheKey = () => [key, 'kf', unlit, red, packed, !!values.tableRGB.value].join('-')
    material.onBeforeCompile = function(shader,renderer) {
      compile.call(material,shader,renderer)
      shader.fragmentShader = spotShadowBranch(shader.fragmentShader)
      if (packed) {
        shader.fragmentShader = shader.fragmentShader.replace('#include <roughnessmap_fragment>',
          ShaderChunk.roughnessmap_fragment.replace('texelRoughness.g','texelRoughness.r'))
      }
      if (red) {
        shader.fragmentShader = shader.fragmentShader.replace('#include <lights_physical_fragment>',
          ShaderChunk.lights_physical_fragment.replace('vSpecularIntensityMapUv ).a','vSpecularIntensityMapUv ).r'))
      }
      if (renderer.getRenderTarget()) return
      Object.assign(shader.uniforms, values)
      if (values.tableRGB.value) shader.fragmentShader = '#define KF_LUT\n' + shader.fragmentShader
      const op = unlit ? 'srgb' : 'display'
      shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\n' + grade + '\n')
        .replace('#include <colorspace_fragment>', 'gl_FragColor.rgb = correct(' + op + '(gl_FragColor.rgb));')
    }
  }
  function setTable(table?:Data3DTexture) {
    if (!!table !== !!values.tableRGB.value) for (const material of materials) material.needsUpdate = true
    values.tableRGB.value = table ?? null
  }
  return {values, apply, setTable}
}

export type Slots = (LoadedTexture | null)[]
export function normalScale(draw:Draw, scene:Scene, scale:number) {
  const invert = scene.normalY < 0 || !scene.normalY && draw.surface !== 'surface' && !draw.mesh.attributes[2]
  return new Vector2(scale, invert ? -scale : scale)
}

export function original(scene: Scene, draw: Draw, slots: Slots, pool: Resources, compatibility:boolean) {
  const { material:m, mesh } = draw
  const [base, normal, packed, specular, specularColor, ao, emissive, coat, coatRoughness, coatNormal] =
    slots.map(s => s?.[1] ?? null)
  const common = {
    map:base, color:new Color().fromArray(m.base), vertexColors:!!mesh.attributes[5],
    side:m.doubleSided ? DoubleSide : FrontSide, transparent:m.alpha === 'BLEND',
    alphaTest:m.alpha === 'MASK' ? m.cutoff : 0, depthWrite:m.alpha !== 'BLEND',
    opacity:m.alpha === 'OPAQUE' ? 1 : m.base[3],
  }
  if (mesh.mode === 0) return pool.own(new PointsMaterial({...common, size:2, sizeAttenuation:false}))
  if (mesh.mode < 4) return pool.own(new LineBasicMaterial(common))
  if (m.unlit) return pool.own(new MeshBasicMaterial(common))
  if (compatibility) return pool.own(new MeshLambertMaterial({
    ...common, emissiveMap:emissive, emissive:new Color().fromArray(m.emissive),
    normalMap:normal, normalScale:normalScale(draw,scene,m.surface[2]),
  }))
  return pool.own(new MeshPhysicalMaterial({
    ...common,
    normalMap:normal, normalScale:normalScale(draw,scene,m.surface[2]),
    roughnessMap:packed, metalnessMap:packed?.format === RedFormat ? null : packed, metalness:m.surface[0], roughness:m.surface[1],
    specularIntensityMap:specular, specularColorMap:specularColor, specularIntensity:m.specular[3],
    specularColor:new Color().fromArray(m.specular), ior:m.ior || 1e5,
    aoMap:ao, aoMapIntensity:m.surface[3], emissiveMap:emissive, emissive:new Color().fromArray(m.emissive),
    clearcoat:m.coat[0], clearcoatRoughness:m.coat[1], clearcoatMap:coat, clearcoatRoughnessMap:coatRoughness,
    clearcoatNormalMap:coatNormal, clearcoatNormalScale:normalScale(draw,scene,m.coat[2]),
  }))
}

// Only classified parts opt into the portrait material stack. Ordinary
// assets retain the metallic/roughness workflow and authored alpha mode.
export function portrait(draw: Draw, source: Material, mesh: Mesh, spot: SpotTanUniform, pool: Resources) {
  if (!(source instanceof MeshPhysicalMaterial)) return source
  if (draw.surface === 'cornea')
    return pool.own(createNewCorneaMaterial(source,spot,restRadius(mesh.geometry)))
  if (draw.surface === 'eye') return pool.own(createNewEyeballMaterial(source,spot))
  if (draw.surface === 'mouth') return pool.own(createNewTeethMaterial(source,null,spot))
  if (draw.surface !== 'skin') return source
  let material = source
  if (source.map) {
    material = pool.own(createSkinMaterial(source.map,{
      specular:source.specularIntensityMap, specularRed:draw.specularRed || source.specularIntensityMap?.format === RedFormat,
      roughness:source.roughnessMap, roughnessFactor:source.roughness,
      normal:source.normalMap,
    }))
    material.color.copy(source.color)
    material.side = source.side
    material.vertexColors = source.vertexColors
    material.opacity = source.opacity
    material.transparent = source.transparent
    material.alphaTest = source.alphaTest
    material.depthWrite = source.depthWrite
    material.normalScale.copy(source.normalScale)
    material.aoMap = source.aoMap
    material.aoMapIntensity = source.aoMapIntensity
    material.emissive.copy(source.emissive)
    material.emissiveMap = source.emissiveMap
    material.specularColor.copy(source.specularColor)
    material.specularColorMap = source.specularColorMap
    material.specularIntensity *= source.specularIntensity
  }
  material.shadowSide = DoubleSide
  return material
}

export function tuning(material:Material, role:Draw['surface']) {
  if (!(material instanceof MeshPhysicalMaterial)) return
  const normal = material.normalScale.clone()
  const {roughness,metalness,specularIntensity} = material
  return (settings:MaterialSettings) => {
    material.normalScale.copy(normal).multiplyScalar(settings.normalStrength)
    material.roughness = Math.min(1,roughness*settings.roughnessScale)
    material.metalness = Math.min(1,metalness*settings.metallicScale)
    material.specularIntensity = specularIntensity*settings.specularGain
    if (role === 'cornea') material.clearcoat = settings.corneaCoat
  }
}

export function solid(source:Material, matcap:Material, map: Texture | null) {
  matcap.transparent = source.transparent
  matcap.depthWrite = source.depthWrite
  matcap.alphaTest = source.alphaTest
  matcap.opacity = source.opacity
  if ((source.alphaTest || source.transparent) && map && 'map' in matcap) {
    matcap.map = map
    const compile = matcap.onBeforeCompile, key = matcap.customProgramCacheKey()
    matcap.customProgramCacheKey = () => key + '-cutout'
    matcap.onBeforeCompile = function(shader,renderer) {
      compile.call(matcap,shader,renderer)
      shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>',
        'diffuseColor.a *= texture2D(map, vMapUv).a;')
    }
  }
  return matcap
}
