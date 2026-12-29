// SPDX-License-Identifier: Apache-2.0
import { test, expect } from '@playwright/test'
import { sandbox, similar, withoutFloatTargets } from './browser.mjs'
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

test('Clay reuses the rest bake until a blendshape moves and restores it on reset',async ({page})=>{
  await sandbox(page,{entrance:false})
  const glb=panel({edit(j,p,w) {
    const delta=new Float32Array([0,0,0, 0,0,.6, 0,0,.6, 0,0,0])
    p.targets=[{POSITION:w.accessor(delta,'VEC3',{min:[0,0,0],max:[0,0,.6]})}]
    j.meshes[0].weights=[0]
  }}).toString('base64')
  const result=await page.evaluate(async ({glb,portrait})=>{
    let offscreen=0, neutral=false, baked=false
    const draw=gl.drawElements.bind(gl), source=gl.shaderSource.bind(gl)
    gl.drawElements=(...args)=>{
      if (gl.getParameter(gl.FRAMEBUFFER_BINDING)) offscreen++
      draw(...args)
    }
    gl.shaderSource=(shader,code)=>{
      if (code.includes('uClayOpen')) baked=true
      if (code.includes('vec4 clayLight') && /return\s+NeutralToneMapping\s*\(/.test(code)) neutral=true
      source(shader,code)
    }
    await viewer.load(unpack(glb),portrait)
    const raw=await readMode('baseColor')
    const rest=await readMode('solid')
    const frames=[]
    const sample=async ()=>{
      offscreen=0
      await frame()
      frames.push(offscreen)
      return samplePixel()
    }
    viewer.resize()
    const still=await sample()
    viewer.setMorph(0,1)
    const moved=await sample()
    viewer.resetMorphs()
    const reset=await sample()
    const color=await readMode('baseColor')
    const supported=!!gl.getExtension('EXT_color_buffer_float')
    const error=gl.getError()
    viewer.destroy()
    return {raw,rest,still,moved,reset,color,frames,baked,neutral,supported,error}
  },{glb,portrait})
  expect(result.error).toBe(0)
  expect(result.moved[3]).toBe(255)
  similar(result.raw,result.color)
  similar(result.rest,result.still)
  similar(result.rest,result.reset)
  if (result.supported) {
    expect(result.baked).toBe(true)
    expect(result.neutral).toBe(true)
    expect(result.frames).toEqual([0,1,0])
  }
})

test('entering Clay on a thin deformed pose does not classify the rest mesh as sparse',async ({page})=>{
  await sandbox(page,{entrance:false})
  const glb=panel({edit(j,p,w) {
    const delta=new Float32Array([0,0,0, 0,0,0, 0,-1.9,0, 0,-1.9,0])
    p.targets=[{POSITION:w.accessor(delta,'VEC3',{min:[0,-1.9,0],max:[0,0,0]})}]
    j.meshes[0].weights=[0]
    j.meshes[0].primitives.push({...p})
  }}).toString('base64')
  const result=await page.evaluate(async glb=>{
    await viewer.load(unpack(glb))
    viewer.setMorph(0,1)
    await readMode('solid')
    let passes=0
    const draw=gl.drawElements.bind(gl)
    gl.drawElements=(...args)=>{
      if (gl.getParameter(gl.FRAMEBUFFER_BINDING)) passes++
      draw(...args)
    }
    const frames=[]
    const sample=async ()=>{
      await frame()
      passes=0
      viewer.resize()
      await frame()
      frames.push(passes)
      samplePixel()
    }
    await sample()
    viewer.resetMorphs()
    await sample()
    viewer.setPartVisible(1,false)
    await sample()
    viewer.setPartVisible(1,true)
    viewer.setInspection({explode:1})
    await sample()
    viewer.setInspection({explode:0})
    await sample()
    const supported=!!gl.getExtension('EXT_color_buffer_float')
    viewer.destroy()
    return {supported,frames}
  },glb)
  if (result.supported) expect(result.frames).toEqual([2,0,1,2,0])
})

for (const floats of [true,false]) test('an error during the first depth pass cannot poison a replacement, float targets '+floats,async ({page})=>{
  if (!floats) await withoutFloatTargets(page)
  await sandbox(page,{entrance:false})
  const result=await page.evaluate(async encoded=>{
    await viewer.load(unpack(encoded))
    await readMode('solid')
    const get=gl.getError.bind(gl), draw=gl.drawElements.bind(gl)
    let injected=false, pending=false
    gl.drawElements=(...args)=>{
      draw(...args)
      if (!injected && gl.getParameter(gl.FRAMEBUFFER_BINDING)) injected=pending=true
    }
    gl.getError=()=>{
      if (!pending) return get()
      pending=false
      return gl.OUT_OF_MEMORY
    }
    // With no float matcap the initial frame has already used depth.
    // Force a new target in both paths before simulating the draw error.
    document.querySelector('main').style.width='83%'
    viewer.setInspection({explode:1})
    viewer.resize()
    await frame()
    const clean=!pending
    gl.drawElements=draw
    await viewer.load(unpack(encoded))
    const pixel=await readMode('textured')
    viewer.destroy()
    return {injected,clean,alpha:pixel[3]}
  },panel({maps:false}).toString('base64'))
  expect(result).toEqual({injected:true,clean:true,alpha:255})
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
