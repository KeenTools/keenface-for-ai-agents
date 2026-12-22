// SPDX-License-Identifier: Apache-2.0
// All demo maps are generated here. There are no photos, fonts or asset downloads.
import { png } from './pack.mjs'

const clamp = x => Math.min(255, Math.max(0, Math.round(x)))
const fract = n => n - Math.floor(n)
const sq = n => n*n
const smooth = t => t*t*(3-2*t)

function hide() {
  const size = 192, cells = 28
  const field = new Float32Array(size * size)
  function seed(i, j) {
    return fract(Math.sin(12.9898 * ((i+cells)%cells) + 78.233 * ((j+cells)%cells)) * 43758.5453)
  }
  const sample = (x,y) => field[(x+size)%size + size*((y+size)%size)]
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = x/size*cells, v = y/size*cells
    let a = 99, b = 99
    for (let i = Math.floor(u)-1; i <= Math.floor(u)+1; i++) {
      for (let j = Math.floor(v)-1; j <= Math.floor(v)+1; j++) {
        const d = sq(u-i-0.12-0.76*seed(i,j)) + sq(v-j-0.12-0.76*seed(j, i+3))
        if (d < a) { b = a; a = d } else if (d < b) b = d
      }
    }
    field[x + size*y] = 0.15*seed(x,y) + 0.65*smooth(Math.min(1, (b-a)*3.8)) + 0.2*(1-a)
  }
  const texture = fn => png(size, size, (x,y) => fn(sample(x,y), x, y).map(clamp))
  return [
    texture(h => [220+24*h, 77+19*h, 24+11*h, 255]),
    texture(h => [255, 193-52*h, 0, 75+110*h]),
    texture((_,x,y) => {
      const dx = (sample(x-1,y) - sample(x+1,y)) * 0.43
      const dy = (sample(x,y-1) - sample(x,y+1)) * 0.43
      const k = 127.5 / Math.hypot(dx,dy,1)
      return [127.5+k*dx, 127.5+k*dy, 127.5+k, 255]
    }),
  ]
}

function optics() {
  // Pigmented coating behind a separate dielectric cap and mechanical iris.
  return png(192, 192, (i,j) => {
    const x = i/95.5-1, y = j/95.5-1, r = Math.hypot(x,y)
    const band = (center, width) => Math.exp(-sq((r-center)/width))
    const spot = (u,v,w,h) => Math.exp(-sq((x-u)/w)-sq((y-v)/h))
    const cyan = band(0.77,0.17)*spot(-0.56,-0.58,0.8,0.57)
    const blue = band(0.83,0.11)*spot(0.48,0.61,0.68,0.56)
    const violet = band(0.56,0.14)*spot(0.32,0.54,0.89,0.65)
    const glint = spot(-0.36,-0.42,0.14,0.072) + 0.36*spot(0.31,0.27,0.055,0.063)
    const edge = 0.5 * (band(0.39,0.016) + band(0.64,0.013) + band(0.92,0.01))
    return [5+9*cyan+18*blue+75*violet+148*glint+22*edge,
      8+96*cyan+57*blue+9*violet+225*glint+52*edge,
      16+101*cyan+143*blue+89*violet+238*glint+96*edge,255].map(clamp)
  })
}

// RGB swatch, perceptual roughness, metallic and dielectric specular weight.
const paints = {
  silver: [229,225,215, 113,142,220],
  bright: [245,242,228, 52,220,255],
  gun: [83,82,78, 92,168,196],
  black: [27,29,33, 101,117,182],
  rubber: [33,34,36, 176,0,121],
  enamel: [10,13,18, 63,88,188],
  recess: [7,9,13, 201,0,78],
  ink: [21,22,24, 150,0,105],
  paper: [247,243,227, 166,0,153],
  hot: [249,77,24, 80,13,211],
  amber: [255,177,55, 97,62,200],
  flash: [255,243,210, 113,62,198],
  finder: [20,52,69, 49,197,255],
  blue: [66,119,146, 64,186,216],
}

export function materials(writer) {
  const gltf = writer.json
  gltf.materials = []
  gltf.extensionsUsed = ['KHR_materials_specular','KHR_materials_clearcoat','KHR_materials_ior',
    'KHR_materials_unlit','KHR_mesh_quantization']
  gltf.extensionsRequired = ['KHR_mesh_quantization']
  gltf.samplers = [{ minFilter: 9728, magFilter: 9728, wrapS: 33071, wrapT: 33071 }]
  const list = Object.values(paints)
  const palette = fn => {
    const index = writer.texture(png(list.length,1,x => fn(list[x])))
    gltf.textures[index].sampler = 0
    return { index }
  }
  const colors = palette(([r,g,b]) => [r,g,b,255])
  const packed = palette(([, , ,r,m,s]) => [255,r,m,s])
  const [leather, grain, normal] = hide().map(bytes => ({ index: writer.texture(bytes) }))
  const finish = { index: writer.texture(optics()) }
  const map = {}
  const add = (name, mat, uv) => {
    map[name] = { index: gltf.materials.push({ name, ...mat })-1, uv }
  }
  const pbr = (baseColorTexture, metallicRoughnessTexture) => ({
    pbrMetallicRoughness: { baseColorTexture, metallicRoughnessTexture },
    extensions: { KHR_materials_specular: { specularTexture: metallicRoughnessTexture } },
  })
  add('Finish', pbr(colors, packed))
  Object.keys(paints).forEach((name, i) => {
    map[name] = { index: map.Finish.index, uv: [(i+0.5)/list.length, 0.5] }
  })
  add('leather', { ...pbr(leather, grain), normalTexture: { ...normal, scale: 0.68 } })
  add('optic', { pbrMetallicRoughness: { baseColorTexture: finish }, extensions: { KHR_materials_unlit: {} } })
  add('glass', {
    alphaMode: 'BLEND',
    pbrMetallicRoughness: { baseColorFactor: [0.018,0.051,0.089,0.28], metallicFactor: 0.25, roughnessFactor: 0.095 },
    extensions: { KHR_materials_ior: { ior: 1.62 },
      KHR_materials_clearcoat: { clearcoatFactor: 1, clearcoatRoughnessFactor: 0.05 } },
  })
  return map
}
