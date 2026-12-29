// SPDX-License-Identifier: Apache-2.0
import { check, get, num, vector, type Document, type MaterialDef, type TextureInfo } from './gltf'

import { channels, type Mode } from './api'
export { channels } from './api'
export type { Mode, Channel } from './api'

export function diagnostic(mode: Mode) {
  if (mode === 'textured') return 0
  if (mode === 'solid' || mode === 'wireframe') return -1
  return 1 + channels.findIndex(([name]) => name === mode)
}

function texture(json: Document, info: TextureInfo, color: boolean) {
  const tex = get(json.textures, info.index)
  const source = tex.extensions?.EXT_texture_avif?.source ?? tex.extensions?.EXT_texture_webp?.source ?? tex.source
  check(source !== undefined, 'codec')
  get(json.images, source)
  const sampler = tex.sampler === undefined ? {} : get(json.samplers, tex.sampler)
  const { minFilter = 9987, magFilter = 9729, wrapS = 10497, wrapT = 10497 } = sampler
  check([9728, 9729, 9984, 9985, 9986, 9987].includes(minFilter) &&
    [9728, 9729].includes(magFilter) && [wrapS, wrapT].every(w => [33071, 33648, 10497].includes(w)))
  const transform = info.extensions?.KHR_texture_transform
  const uv = transform?.texCoord ?? info.texCoord ?? 0
  check(uv === 0 || uv === 1, 'uv')
  const angle = num(transform?.rotation ?? 0)
  const [x, y] = vector(transform?.offset ?? [0, 0], 2)
  const [u, v] = vector(transform?.scale ?? [1, 1], 2)
  const c = Math.cos(angle), s = Math.sin(angle)
  return {
    source, color, uv, minFilter, magFilter, wrapS, wrapT,
    matrix: [u * c, u * s, 0, -v * s, v * c, 0, x, y, 1],
    textureKey: source * 2 + Number(color),
    samplerKey: tex.sampler ?? -1,
  }
}

export function readMaterial(json: Document, m: MaterialDef) {
  const pbr = m.pbrMetallicRoughness
  const spec = m.extensions?.KHR_materials_specular
  const coat = m.extensions?.KHR_materials_clearcoat
  const slots = [
    pbr?.baseColorTexture, m.normalTexture, pbr?.metallicRoughnessTexture,
    spec?.specularTexture, spec?.specularColorTexture, m.occlusionTexture,
    m.emissiveTexture, coat?.clearcoatTexture, coat?.clearcoatRoughnessTexture, coat?.clearcoatNormalTexture,
  ].map((info, i) => info ? texture(json, info, i === 0 || i === 4 || i === 6) : null)
  const alpha = m.alphaMode ?? 'OPAQUE'
  check(['OPAQUE', 'MASK', 'BLEND'].includes(alpha))
  const ior = num(m.extensions?.KHR_materials_ior?.ior ?? 1.5)
  check(ior >= 1 || ior === 0)
  const emission = num(m.extensions?.KHR_materials_emissive_strength?.emissiveStrength ?? 1)
  return {
    slots, alpha, ior,
    doubleSided: !!m.doubleSided,
    unlit: !!m.extensions?.KHR_materials_unlit,
    cutoff: num(m.alphaCutoff ?? 0.5),
    base: vector(pbr?.baseColorFactor ?? [1, 1, 1, 1], 4),
    surface: [num(pbr?.metallicFactor ?? 1), num(pbr?.roughnessFactor ?? 1),
      num(m.normalTexture?.scale ?? 1), num(m.occlusionTexture?.strength ?? 1)],
    specular: [...vector(spec?.specularColorFactor ?? [1, 1, 1], 3), num(spec?.specularFactor ?? 1)],
    coat: [num(coat?.clearcoatFactor ?? 0), num(coat?.clearcoatRoughnessFactor ?? 0),
      num(coat?.clearcoatNormalTexture?.scale ?? 1), ((ior - 1) / (ior + 1)) ** 2],
    emissive: vector(m.emissiveFactor ?? [0, 0, 0], 3).map(v => v * emission),
    uvSets: new Int32Array(slots.map(slot => slot?.uv ?? -1)),
    transforms: new Float32Array(slots.flatMap(slot => slot?.matrix ?? [1, 0, 0, 0, 1, 0, 0, 0, 1])),
  }
}

export type Material = ReturnType<typeof readMaterial>
export type Texture = NonNullable<Material['slots'][number]>
