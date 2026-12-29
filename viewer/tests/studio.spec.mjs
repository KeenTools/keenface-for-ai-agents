// SPDX-License-Identifier: Apache-2.0
import { test, expect } from '@playwright/test'
import { load, sandbox } from './browser.mjs'
import { panel, rigged, shell } from './fixture.mjs'

test('distributed lighting presets round-trip on the existing model without moving it',async ({page,request})=>{
  await sandbox(page)
  await load(page,panel())
  const seen = new Set()
  for (const name of ['portrait-soft.json','portrait-fast.json','product-dark.json']) {
    const response = await request.get('/'+name)
    expect(response.ok()).toBe(true)
    expect(response.headers()['content-type']).toContain('application/json')
    const preset = await response.text()
    const result = await page.evaluate(async text=>{
      const {model,camera} = viewer
      const saved = viewer.exportSettings()
      viewer.importSettings(text)
      const exported = viewer.exportSettings()
      const pixel = await readMode('textured')
      viewer.resetSettings()
      viewer.importSettings(exported)
      const repeated = await readMode('textured')
      viewer.importSettings(saved)
      return {sameModel:viewer.model===model, camera, next:viewer.camera, pixel, repeated,
        appearance:JSON.parse(exported), restored:viewer.exportSettings()===saved}
    },preset)
    expect(result.sameModel && result.restored).toBe(true)
    expect(result.next).toEqual(result.camera)
    expect(result.appearance).toEqual(JSON.parse(preset))
    if (name==='portrait-fast.json') {
      expect(result.appearance.material.scatterMix).toBe(0)
      const {key,fill,rim} = result.appearance.lighting
      expect([key.shadow,fill.shadow,rim.shadow]).toEqual([1,0,0])
    }
    expect(result.pixel).toEqual(result.repeated)
    expect(result.pixel[3]).toBeGreaterThan(0)
    seen.add(result.appearance.studio.environment)
  }
  expect([...seen]).toEqual(['off','dark'])
})

test('studio lighting is optional, local, portable and independent of diagnostic channels',async ({page})=>{
  const issues = []
  page.on('pageerror',error=>issues.push(error.message))
  page.on('console',message=>{if (message.type()==='error') issues.push(message.text())})
  await sandbox(page)
  const requests = []
  page.on('request',req=>requests.push(req.url()))
  await load(page,panel({edit(j) {
    const m = j.materials[0]
    m.pbrMetallicRoughness.baseColorFactor = [1,1,1,1]
    m.pbrMetallicRoughness.metallicFactor = 1
    delete m.normalTexture
  }}))
  const result = await page.evaluate(async () => {
    const defaults = viewer.settings.studio
    const saved = JSON.parse(viewer.exportSettings())
    delete saved.studio
    const map = await readMode('baseColor')
    const original = await readMode('textured')
    viewer.setSettings({studio:{environment:'light',power:.75,reflections:.9,floor:true}})
    const light = await readMode('textured')
    const floor = samplePixel(.5,.038)
    const backdrop = viewer.canvas.parentElement.style.getPropertyValue('--kf-backdrop')
    const json = viewer.exportSettings()
    viewer.setSettings({studio:{floor:false}})
    const noFloor = await readMode('textured',.5,.038)
    viewer.setSettings({studio:{environment:'dark'}})
    const dark = await readMode('textured')
    viewer.setSettings({studio:{power:0}})
    const off = await readMode('textured')
    const raw = await readMode('baseColor')
    viewer.importSettings(json)
    const applied = viewer.settings.studio
    const repeated = await readMode('textured')
    const invalid = []
    for (const bad of [{environment:'outdoor'},{power:-1},{power:3},{reflections:1.1},{floor:1},{url:'x'},null]) {
      try {viewer.setSettings({studio:bad})} catch (e) {invalid.push(e.code)}
    }
    const atomic = json === viewer.exportSettings()
    viewer.importSettings(JSON.stringify(saved))
    const restored = await readMode('textured')
    return {map,raw,original,light,dark,off,repeated,floor,noFloor,backdrop,invalid,atomic,applied,defaults,
      current:viewer.settings.studio,restored,glError:gl.getError()}
  })
  expect(issues).toEqual([])
  expect(requests).toEqual([])
  expect(result.glError).toBe(0)
  expect(result.map).toEqual(result.raw)
  expect(result.original).toEqual(result.restored)
  expect(result.light).toEqual(result.repeated)
  expect(result.dark).not.toEqual(result.light)
  expect(result.off).toEqual([0,0,0,255])
  expect(result.floor[3]).toBeGreaterThan(0)
  expect(result.noFloor[3]).toBe(0)
  expect(result.backdrop).toBe('#e5e6e9')
  expect(result.invalid).toEqual(Array(7).fill('settings'))
  expect(result.atomic).toBe(true)
  expect(result.applied).toEqual({environment:'light',power:.75,reflections:.9,floor:true})
  expect(result.current).toEqual(result.defaults)
})

test('studio controls and high contrast survive a JSON copy',async ({page})=>{
  await page.goto('/')
  await expect(page.locator('[data-ready]')).toBeVisible()
  await page.getByRole('button',{name:'Settings',exact:true}).click()
  const ui = page.getByRole('region',{name:'Settings'})
  await ui.getByRole('radio',{name:'Light',exact:true}).check()
  await ui.getByRole('spinbutton',{name:'Reflections value'}).fill('0.4')
  await ui.getByRole('spinbutton',{name:/Studio power/}).fill('1.5')
  await ui.getByRole('radio',{name:'Floor',exact:true}).check()
  await ui.getByRole('radio',{name:'Color',exact:true}).check()
  await ui.getByRole('spinbutton',{name:'Contrast value'}).fill('3')
  const download = page.waitForEvent('download')
  await ui.getByRole('button',{name:'Export',exact:true}).click()
  const stream = await (await download).createReadStream()
  let text = ''
  for await (const part of stream) text += part
  expect(JSON.parse(text)).toMatchObject({contrast:3,studio:{environment:'light',floor:true,power:1.5,reflections:.4}})
})

test('rigid node animation gets a moving hierarchy without artificial weight data',async ({page})=>{
  await sandbox(page)
  const model = panel({maps:false,edit(j,_p,w){
    const sample = (value,type,args={})=>{
      const id=w.accessor(new Float32Array(value),type,args)
      delete j.bufferViews[j.accessors[id].bufferView].target
      return id
    }
    const input=sample([0,1],'SCALAR',{min:[0],max:[1]})
    const output=sample([.6,.1,0,.6,-.5,0],'VEC3')
    j.nodes[0].children=[1]
    j.nodes.push({name:'Tip',translation:[.6,.1,0]})
    j.animations=[{samplers:[{input,output}],channels:[{sampler:0,target:{node:1,path:'translation'}}]}]
  }})
  await load(page,model)
  const result = await page.evaluate(async ()=>{
    const inspect = viewer.inspection
    const collect = async () => {
      await frame()
      const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight
      const pixels = new Uint8Array(w*h*4)
      gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,pixels)
      const points = []
      for (let i=0;i<pixels.length;i+=4) {
        if (pixels[i]>225 && pixels[i+1]>140 && pixels[i+1]<230 && pixels[i+2]<135)
          points.push(Math.floor(i/4/w))
      }
      return [points.length,Math.min(...points)]
    }
    viewer.setInspection({skeleton:true})
    const first = await collect()
    viewer.seek(1)
    const last = await collect()
    return {inspect,first,last,error:gl.getError()}
  })
  expect(result.inspect).toMatchObject({hasSkeleton:true,hasWeights:false})
  expect(result.first[0]).toBeGreaterThan(4)
  expect(result.last[0]).toBeGreaterThan(4)
  expect(result.first[1]-result.last[1]).toBeGreaterThan(50)
  expect(result.error).toBe(0)
})

test('glass, studio maps and animated helpers release all GPU objects across replacements',async ({page})=>{
  await page.goto('/frame.html')
  const report=await page.evaluate(async input=>{
    const {createViewer} = await import('./viewer.js')
    const api = WebGL2RenderingContext.prototype
    const records = new Map()
    const double = []
    for (const key of ['Texture','Framebuffer','Renderbuffer','Buffer','VertexArray','Program','Shader']) {
      const create=api['create'+key], drop=api['delete'+key]
      api['create'+key]=function(...args){
        const value=create.apply(this,args)
        if (value) records.set(value,key)
        return value
      }
      api['delete'+key]=function(value) {
        if (value && !records.delete(value)) double.push(key)
        return drop.call(this,value)
      }
    }
    const v=createViewer(document.querySelector('main'),{releaseContextOnDestroy:false})
    const gl=v.canvas.getContext('webgl2')
    const counts=[],errors=[]
    for(let i=0;i<3;i++) {
      for (const [data,primitives] of input) {
        await v.load(Uint8Array.from(atob(data),c=>c.charCodeAt(0)).buffer,{primitives})
        if(v.inspection.hasSkeleton) v.setInspection({skeleton:true})
        for(const environment of ['light','dark','off']) {
          v.setSettings({studio:{environment,floor:environment!=='off'}})
          await new Promise(requestAnimationFrame)
          errors.push(gl.getError())
        }
      }
      counts.push(records.size)
    }
    v.destroy()
    return {leaks:[...records.values()],double,counts,errors}
  },[
    [shell().toString('base64'),[{mesh:0,primitive:0,surface:'skin'},{mesh:0,primitive:1,surface:'cornea'}]],
    [rigged().toString('base64'),[]],
  ])
  expect(report.errors.every(e=>!e)).toBe(true)
  expect(report.double).toEqual([])
  expect(report.leaks).toEqual([])
  expect(new Set(report.counts).size).toBe(1)
})
