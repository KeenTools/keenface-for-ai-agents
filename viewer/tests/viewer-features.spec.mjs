// SPDX-License-Identifier: Apache-2.0
import { test, expect } from '@playwright/test'
import { sandbox, load, similar } from './browser.mjs'
import { gray, panel } from './fixture.mjs'
import { animated } from './inspector-fixture.mjs'

test('AVIF portrait and glTF specular conventions affect both source previews and maps',async ({page})=>{
  const avif = panel({edit(j,p,w) {
    const index = w.texture(Buffer.from(gray,'base64'),'image/avif')
    j.extensionsUsed.push('EXT_texture_avif')
    j.extensionsRequired=['EXT_texture_avif']
    j.textures[index] = {extensions:{EXT_texture_avif:{source:j.textures[index].source}}}
    j.materials[0].extensions.KHR_materials_specular.specularTexture = {index}
  }})
  await sandbox(page)
  const native=await page.evaluate(async sample=>{
    try {
      const bitmap=await createImageBitmap(new Blob([unpack(sample)],{type:'image/avif'}))
      bitmap.close()
      return true
    } catch { return false }
  },gray)
  if (!native) {
    expect(await page.evaluate(data=>viewer.load(unpack(data)).catch(e=>e.code),avif.toString('base64'))).toBe('avif')
    return
  }
  const data = await page.evaluate(async data=>{
    const report=[]
    for (const specularChannel of ['auto','alpha']) {
      const model=await viewer.load(unpack(data),{primitives:[{mesh:0,primitive:0,surface:'skin'}],view:{yaw:0},specularChannel})
      const {preview}=viewer.getUV(0,0,true,'specular')
      report.push([model.specularChannel,document.querySelector('[data-mode=specular]').getAttribute('aria-description'),
        preview.getContext('2d').getImageData(0,0,1,1).data[0], (await readMode('specular'))[0]])
    }
    return report
  },avif.toString('base64'))
  expect(data[0].slice(0,2)).toEqual(['red','R'])
  expect(Math.abs(data[0][2]-128)).toBeLessThan(3)
  expect(Math.abs(data[0][3]-188)).toBeLessThan(3)
  expect(data[1]).toEqual(['alpha','A',255,255])
})

test('optional AVIF selects the embedded fallback when the native decoder refuses it',async ({page})=>{
  const avif=panel({edit(j,p,w) {
    const index=w.texture(Buffer.from(gray,'base64'),'image/avif')
    j.extensionsUsed.push('EXT_texture_avif')
    j.textures[index]={source:0,extensions:{EXT_texture_avif:{source:j.textures[index].source}}}
    j.materials[0].extensions.KHR_materials_specular.specularTexture={index}
  }})
  await sandbox(page)
  await page.evaluate(()=>{
    const bitmap=window.createImageBitmap
    window.createImageBitmap=(image,...args)=>image.type==='image/avif' ?
      Promise.reject(new Error('Unavailable')) : bitmap(image,...args)
  })
  const info=await load(page,avif)
  expect(info.warnings).toContain('Using fallback images because an AVIF texture could not be decoded.')
  expect(info.specularChannel).toBe('alpha')
  similar(await page.evaluate(()=>readMode('specular')),[161,161,161,255])
})

test('coating maps use independent channels in diagnostics and UV previews',async ({page})=>{
  const material = panel({edit(j) {
    j.extensionsUsed.push('KHR_materials_clearcoat')
    j.materials[0].extensions.KHR_materials_clearcoat={
      clearcoatFactor:1, clearcoatRoughnessFactor:.7, clearcoatTexture:{index:0},
      clearcoatRoughnessTexture:{index:0}, clearcoatNormalTexture:{index:1},
    }
  }})
  await sandbox(page)
  const info=await load(page,material)
  const channels=['clearcoat','clearcoatRoughness','clearcoatNormal']
  const result=await page.evaluate(async channels=>{
    const outputs=[]
    for (const name of channels) {
      const {preview,channels}=viewer.getUV(0,0,true,name)
      outputs.push({enabled:channels.includes(name),
        pixel:await readMode(name),uv:[...preview.getContext('2d').getImageData(0,0,1,1).data]})
    }
    return outputs
  },channels)
  expect(info.modes).toEqual(expect.arrayContaining(channels))
  const expected=[[17,17,17,255],[64,64,64,255],[128,200,232,255]]
  result.forEach(({enabled,pixel,uv},i)=>{
    expect(enabled).toBe(true)
    similar(pixel,expected[i])
    similar(uv,expected[i])
  })
})

test('legacy presets, material multipliers and invalid edits round-trip atomically',async ({page})=>{
  await sandbox(page)
  await load(page,panel())
  const result=await page.evaluate(async ()=>{
    const defaults=viewer.settings.material
    const saved=JSON.parse(viewer.exportSettings())
    delete saved.material
    const original=await readMode('textured')
    const map=await readMode('roughness')
    const material={normalStrength:0,roughnessScale:1.75,metallicScale:0,specularGain:0,scatterMix:.2,scatterRadius:.12,corneaCoat:.5}
    viewer.setSettings({material})
    const after=await readMode('textured')
    const raw=await readMode('roughness')
    const json=viewer.exportSettings()
    viewer.resetSettings()
    viewer.importSettings(json)
    const errors=[]
    for (const value of [{scatterMix:1.1},{scatterRadius:0},{corneaCoat:-1},{roughnessScale:3},{metallicScale:NaN},{other:0}]) {
      try { viewer.setSettings({material:value,contrast:1.2}) } catch(e) { errors.push(e.code) }
    }
    const ok=viewer.exportSettings()===json && Object.isFrozen(viewer.settings.material)
    viewer.importSettings(JSON.stringify(saved))
    return {original,after,raw,map,defaults,current:viewer.settings.material,material,
      exported:JSON.parse(json).material,errors,ok}
  })
  expect(result.errors).toEqual(Array(6).fill('settings'))
  expect(result.ok).toBe(true)
  expect(result.material).toEqual(result.exported)
  expect(result.current).toEqual(result.defaults)
  expect(result.after).not.toEqual(result.original)
  expect(result.raw).toEqual(result.map)
})

test('fixed directions and a variable lens restore the original framing',async ({page})=>{
  await sandbox(page)
  const result=await page.evaluate(async data=>{
    await viewer.load(unpack(data),{view:{fov:36,yaw:12}})
    const initial=await readMode('baseColor')
    const poses=[]
    for (const direction of ['front','right','back','left','top','bottom']) {
      viewer.setDirection(direction)
      viewer.setFOV(direction==='top'?90:10)
      await frame()
      const {yaw,pitch}=viewer.camera
      poses.push([yaw,pitch])
    }
    const errors=[]
    for (const value of [0,91,NaN,null,'30']) {
      try { viewer.setFOV(value) } catch(e) {errors.push(e.code)}
    }
    try { viewer.setDirection('toString') } catch(e) { errors.push(e.code) }
    viewer.setFOV('auto')
    viewer.reset()
    return {poses,errors,fov:viewer.fov,camera:viewer.camera,initial,reset:await readMode('baseColor')}
  },panel().toString('base64'))
  expect(result.poses).toEqual([[0,0],[90,0],[180,0],[-90,0],[0,90],[0,-90]])
  expect(result.errors).toEqual(Array(6).fill('input'))
  expect(result.fov).toBe(36)
  expect(result.camera.yaw).toBe(12)
  expect(result.initial[3]).toBe(255)
  expect(result.reset).toEqual(result.initial)
})

test('context recovery restores exact manual pose, lens, visibility and inspection state',async ({page})=>{
  await sandbox(page)
  await load(page,animated())
  const expected=await page.evaluate(async ()=>{
    viewer.setClip(1)
    viewer.setSpeed(2)
    viewer.setLoop(false)
    viewer.seek(1.2)
    viewer.setMorph(2,.725)
    viewer.setInspection({wireOverlay:true,explode:.25})
    viewer.setMode('solid')
    viewer.setPartVisible(0,false)
    viewer.setFOV(50)
    await frame()
    window.snapshot = () => ({playback:viewer.playback,morphs:viewer.morphs,
      parts:viewer.parts,fov:viewer.fov,mode:viewer.mode,inspection:viewer.inspection})
    const before=snapshot()
    window.loss=gl.getExtension('WEBGL_lose_context')
    loss.loseContext()
    return before
  })
  await expect.poll(()=>page.evaluate(()=>viewer.error?.code)).toBe('lost')
  await page.evaluate(()=>loss.restoreContext())
  await expect.poll(()=>page.evaluate(()=>!viewer.error && !viewer.loading && !!viewer.parts.length)).toBe(true)
  expect(await page.evaluate(()=>snapshot())).toEqual(expected)
})

test('controlled frame intervals reduce motion resolution, settle once and idle',async ({page})=>{
  await sandbox(page,{adaptiveQuality:true})
  await load(page,panel({maps:false}))
  const result = await page.evaluate(async ()=>{
    const original = performance.now.bind(performance)
    let clock = original()
    performance.now = () => clock
    const width = viewer.canvas.width
    for (let i=0;i<16;i++) {
      clock += 50
      viewer.rotate(.2,0)
      await frame()
    }
    const reduced=viewer.canvas.width
    performance.now=original
    const pause=()=>new Promise(resolve=>setTimeout(resolve,300))
    await pause()
    await frame()
    const idle=viewer.frames
    await pause()
    return {width,reduced,full:viewer.canvas.width,idle,frames:viewer.frames}
  })
  expect(result.reduced).toBe(Math.round(result.width/2))
  expect(result.full).toBe(result.width)
  expect(result.frames).toBe(result.idle)
})

test('very slow playback adapts, settles after pause and restarts a finished take from zero', async ({page})=>{
  await sandbox(page,{adaptiveQuality:true})
  await load(page,animated())
  const result=await page.evaluate(async()=>{
    const original=performance.now.bind(performance)
    let clock=original()
    performance.now=()=>clock
    const width=viewer.canvas.width
    viewer.play(0)
    for (let i=0;i<16;i++) {
      clock+=375
      await frame()
    }
    const reduced=viewer.canvas.width, elapsed=viewer.playback.time
    viewer.pause()
    await frame()
    await new Promise(resolve=>setTimeout(resolve,300))
    await frame()
    const full=viewer.canvas.width
    viewer.setLoop(false)
    viewer.seek(1.95)
    viewer.play()
    await frame()
    clock+=100
    await frame()
    const end=viewer.playback
    clock+=5000
    viewer.play()
    await frame()
    const start=viewer.playback
    clock+=50
    await frame()
    const next=viewer.playback
    performance.now=original
    viewer.destroy()
    return {width,reduced,full,elapsed,end,start,next}
  })
  expect(result.reduced).toBe(Math.round(result.width/2))
  expect(result.full).toBe(result.width)
  expect(result.elapsed).toBeCloseTo((15*.375)%2,3)
  expect(result.end).toMatchObject({playing:false,time:2})
  expect(result.start).toMatchObject({playing:true,time:0})
  expect(result.next.time).toBeCloseTo(.05,3)
})
