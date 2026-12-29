// SPDX-License-Identifier: Apache-2.0
import { test, expect } from '@playwright/test'
import { panel } from './fixture.mjs'
import { load, sandbox, similar } from './browser.mjs'
import { png } from '../model/pack.mjs'

const maps=(size,metallicFactor=0)=>panel({maps:false,edit(j,p,w) {
  j.extensionsUsed=['KHR_materials_specular']
  p.material=0
  j.materials=[{
    pbrMetallicRoughness:{
      baseColorTexture:{index:w.texture(png(4,4,()=>[170,80,40],3))}, metallicFactor,
      metallicRoughnessTexture:{index:w.texture(png(size,size,()=>[11,66,99,0]))},
    },
    extensions:{KHR_materials_specular:{
      specularTexture:{index:w.texture(png(size,size,()=>[33,88,44,171]))},
    }},
  }]
}})
const mip=256*256+128*128+64*64+32*32+16*16+8*8+4*4+2*2+1

test('single-channel maps preserve glTF shading, raw diagnostics, UV swatches and alpha',async ({page})=>{
  await sandbox(page)
  const check=async (size,metallic=0)=>{
    const info=await load(page,maps(size,metallic))
    const result=await page.evaluate(async ()=>{
      const channel=name=>{
        const {preview}=viewer.getUV(0,0,true,name)
        return [...preview.getContext('2d').getImageData(1,1,1,1).data]
      }
      return {color:await readMode('textured'),rough:await readMode('roughness'),spec:await readMode('specular'),
        roughTile:channel('roughness'),specTile:channel('specular'),error:gl.getError()}
    })
    expect(result.error).toBe(0)
    for (const p of [result.rough,result.roughTile]) similar(p,[66,66,66,255])
    for (const p of [result.spec,result.specTile]) similar(p,[171,171,171,255])
    return {info,color:result.color}
  }
  const compact=await check(256)
  expect(compact.info.textureBytes).toBe(2*mip+84)
  expect(compact.info.uploadedPixels).toBe(2*256**2+16)
  const full=await check(128)
  similar(compact.color,full.color,2)
  const packed=await check(256,1)
  expect(packed.info.textureBytes).toBe(5*mip+84)
  similar(await page.evaluate(()=>readMode('metallic')),[99,99,99,255])
})

test('byte-identical images share storage while sampler and color-space variants stay distinct',async ({page})=>{
  await sandbox(page)
  const make=(sampler,color)=>panel({maps:false,edit(j,p,w) {
    const bytes=png(32,32,()=>[120,80,210],3)
    const base=()=>({index:w.texture(bytes)})
    p.material=0
    j.materials=[{pbrMetallicRoughness:{baseColorTexture:base()}},
      color?{pbrMetallicRoughness:{baseColorTexture:base()}}:{normalTexture:base()}]
    if (sampler) {
      j.samplers=[{wrapT:33071}]
      j.textures[1].sampler=0
    }
    j.meshes[0].primitives.push({...p,material:1})
  }})
  for (const [sampler,color,expected] of [[false,true,1],[true,true,2],[false,false,2]]) {
    const m=await load(page,make(sampler,color))
    expect(m.textures).toBe(2)
    expect(m.pixels).toBe(2048)
    expect(m.uploadedTextures).toBe(expected)
    expect(m.uploadedPixels).toBe(1024*expected)
    expect(m.textureBytes).toBe(5460*expected)
    // The second coplanar primitive can intentionally have only a normal map.
    await page.evaluate(()=>viewer.setPartVisible(1,false))
    similar(await page.evaluate(()=>readMode('baseColor')),[120,80,210,255])
  }
})

test('anisotropy follows each sampler independently of upload order and scalar packing',async ({page})=>{
  await sandbox(page)
  const limit = await page.evaluate(()=>{
    const ext = gl.getExtension('EXT_texture_filter_anisotropic')
    if (!ext) return 0
    const samples = new Map()
    // At allocation time Three has applied the sampler to the bound texture.
    for (const key of ['texStorage2D','texImage2D']) {
      const allocate = gl[key].bind(gl)
      gl[key] = (...args)=>{
        allocate(...args)
        if (args[0]!==gl.TEXTURE_2D || ![gl.SRGB8_ALPHA8,gl.R8].includes(args[2])) return
        const filter = gl.getTexParameter(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER)
        const amount = gl.getTexParameter(gl.TEXTURE_2D,ext.TEXTURE_MAX_ANISOTROPY_EXT)
        samples.set(gl.getParameter(gl.TEXTURE_BINDING_2D),[args[2]===gl.R8?'scalar':'color',filter,amount])
      }
    }
    window.readSamples = ()=>{
      const result = [...samples.values()].sort()
      samples.clear()
      return result
    }
    return Math.min(8,gl.getParameter(ext.MAX_TEXTURE_MAX_ANISOTROPY_EXT))
  })
  test.skip(!limit,'The device does not expose anisotropic texture filtering.')
  const shared = reverse=>panel({edit(j,p) {
    j.textures = [{source:0},{source:0,sampler:0}]
    j.samplers = [{minFilter:9986,magFilter:9729}]
    j.materials = [0,1].map(index=>({pbrMetallicRoughness:{baseColorTexture:{index}}}))
    p.material = Number(reverse)
    j.meshes[0].primitives.push({...p,material:1-p.material})
  }})
  for (const reverse of [false,true]) {
    await load(page,shared(reverse))
    expect(await page.evaluate(()=>readSamples())).toEqual([['color',9986,1],['color',9987,limit]])
  }
  await load(page,maps(256))
  expect(await page.evaluate(()=>readSamples())).toEqual([
    ['color',9987,limit],['scalar',9987,limit],['scalar',9987,limit],
  ])
})

test('a failed optional scalar upload falls back to full-size RGBA',async ({page})=>{
  await sandbox(page)
  await page.evaluate(()=>{
    const image=gl.texImage2D.bind(gl), storage=gl.texStorage2D.bind(gl)
    const error=gl.getError.bind(gl)
    let reject=false
    window.attempts=0
    for (const [key,method] of [['texImage2D',image],['texStorage2D',storage]]) gl[key]=(...args)=>{
      method(...args)
      if (args[2]===gl.R8) { reject=true; attempts++ }
    }
    gl.getError=()=>{
      if (!reject) return error()
      reject=false
      return gl.OUT_OF_MEMORY
    }
  })
  const info=await load(page,maps(256))
  expect(await page.evaluate(()=>attempts)).toBeGreaterThan(0)
  expect(info.textureBytes).toBe(8*mip+84)
  similar(await page.evaluate(()=>readMode('specular')),[171,171,171,255])
  similar(await page.evaluate(()=>readMode('roughness')),[66,66,66,255])
})
