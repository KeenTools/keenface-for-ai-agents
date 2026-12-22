// SPDX-License-Identifier: Apache-2.0
import { test, expect } from '@playwright/test'
import { sandbox, similar } from './browser.mjs'
import { panel } from './fixture.mjs'

const portrait={profile:'portrait',primitives:[{mesh:0,primitive:0,surface:'skin'}],view:{yaw:0}}
const swatch=panel({pixel:()=>[150,117,91,255],edit(j) {
  const m=j.materials[0]
  m.pbrMetallicRoughness={baseColorTexture:{index:0},metallicFactor:0}
  delete m.normalTexture
  delete m.extensions
}}).toString('base64')

test('skin spot shadows reach the driver as explicit branches with a rear light',async ({page})=>{
  await sandbox(page,{entrance:false,renderQuality:'full'})
  const result=await page.evaluate(async ({swatch,portrait})=>{
    const source=gl.shaderSource.bind(gl)
    const lights=[]
    // Test the expanded shader passed to WebGL, including the diffusion pass.
    // A ternary texture lookup can black out the entire face on Mali-G720.
    gl.shaderSource=(shader,code)=>{
      if (gl.getShaderParameter(shader,gl.SHADER_TYPE)===gl.FRAGMENT_SHADER &&
          code.includes('spotShadowMap[') && code.includes('getSpotLightInfo')) {
        lights.push({
          skin:code.includes('uSkinPass'),
          branch:/if\s*\(\s*directLight\.visible\s*&&\s*receiveShadow\s*\)\s*\{\s*directLight\.color\s*\*=\s*getShadow\(\s*spotShadowMap/.test(code),
          ternary:/\?\s*getShadow\(\s*spotShadowMap/.test(code),
        })
      }
      source(shader,code)
    }
    viewer.setLighting({ambient:0,rim:{azimuth:180,elevation:0}})
    const info=await viewer.load(unpack(swatch),portrait)
    const pixels=[]
    for (const scatterMix of [1,0,1]) {
      viewer.setSettings({material:{scatterMix}})
      pixels.push(await readMode('textured'))
    }
    return {lights, pixels, warnings:info.warnings, error:gl.getError()}
  },{swatch,portrait})
  expect(result.error).toBe(0)
  expect(result.lights.length).toBeGreaterThan(0)
  for (const light of result.lights) {
    expect(light.ternary).toBe(false)
    expect(light.branch).toBe(true)
  }
  if (!result.warnings.some(w=>/diffusion/i.test(w))) {
    expect(result.lights.some(l=>l.skin)).toBe(true)
  }
  for (const pixel of result.pixels) expect(pixel[0]).toBeGreaterThan(60)
  similar(result.pixels[0],result.pixels[2],2)
})

test('a uniform skin swatch retains its color when diffusion is turned on and off',async ({page})=>{
  await sandbox(page,{entrance:false})
  const result=await page.evaluate(async ({swatch,portrait})=>{
    // Constant irradiance isolates albedo from normal and shadow changes.
    viewer.setLighting({ambient:1,key:{intensity:0},fill:{intensity:0},rim:{intensity:0}})
    await viewer.load(unpack(swatch),portrait)
    const raw=await readMode('baseColor')
    const pixels=[]
    for(const scatterMix of [0,.5,1,0]) {
      viewer.setSettings({material:{scatterMix}})
      pixels.push(await readMode('textured'))
    }
    const error=gl.getError()
    return {raw,pixels,error}
  },{swatch,portrait})
  expect(result.error).toBe(0)
  similar(result.raw,[150,117,91,255])
  expect(result.pixels[0][0]).toBeGreaterThan(80)
  for(const sample of result.pixels.slice(1)) similar(sample,result.pixels[0],3)
})

test('normal strength refreshes Clay without a resize or another mode change',async ({page})=>{
  await sandbox(page,{entrance:false})
  const model=panel({edit(j) {
    j.materials[0].normalTexture.scale=.85
    j.materials[0].pbrMetallicRoughness.metallicFactor=0
  }}).toString('base64')
  const result=await page.evaluate(async({model,portrait})=>{
    const supported=!!(gl.getExtension('EXT_color_buffer_half_float') || gl.getExtension('EXT_color_buffer_float'))
    const samples=[]
    for(const options of [portrait,{profile:'object'}]) {
      viewer.setSettings({material:{normalStrength:0}})
      await viewer.load(unpack(model),options)
      const row=[]
      row.push(await readMode('solid'))
      for(const normalStrength of [2,0,2]) {
        const before = viewer.frames
        viewer.setSettings({material:{normalStrength}})
        await frame()
        if (viewer.frames===before) throw Error('Clay was not redrawn')
        row.push(samplePixel())
      }
      samples.push(row)
    }
    return {samples,supported,error:gl.getError()}
  },{model,portrait})
  expect(result.error).toBe(0)
  for (const [a,b,c,d] of result.samples) {
    similar(a,c)
    similar(b,d)
    if(result.supported) expect(a).not.toEqual(b)
  }
})

test('textured portraits stay lit after black, bare and transparent replacements',async ({page})=>{
  await sandbox(page,{entrance:false})
  const sources=[
    swatch, panel({pixel:()=>[0,0,0,255]}).toString('base64'),
    panel({maps:false}).toString('base64'),
    panel({pixel:()=>[0,0,0,0],edit(j) {j.materials[0].alphaMode='BLEND'}}).toString('base64'),
    swatch,
  ]
  const result=await page.evaluate(async({sources,portrait})=>{
    const pixels=[]
    for (const model of sources) {
      await viewer.load(unpack(model),portrait)
      pixels.push(await readMode('textured'))
      await readMode('solid')
      await readMode('wireframe')
    }
    return {pixels,raw:await readMode('baseColor'),error:gl.getError()}
  },{sources,portrait})
  const [first,,bare,,last]=result.pixels
  expect(result.error).toBe(0)
  expect(first[0]).toBeGreaterThan(60)
  expect(bare[0]).toBeGreaterThan(100)
  similar(first,last,2)
  similar(result.raw,[150,117,91,255])
})
