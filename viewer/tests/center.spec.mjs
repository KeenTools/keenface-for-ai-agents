// SPDX-License-Identifier: Apache-2.0
import { test, expect } from '@playwright/test'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { panel } from './fixture.mjs'
import { file, sandbox } from './browser.mjs'
import { interactionTimeout } from './timing.mjs'

// An unlit red target on a blue board. Its center in the child's local axes
// is (.25, -.125, .25). In the parent scene the same point is (6, -2.25, 7.5).
const target = panel({maps:false,edit(j,p,w) {
  j.nodes = [{translation:[3,-4,1],children:[1]},{translation:[2.5,2,6],scale:[2,2,2],mesh:0}]
  j.extensionsUsed = ['KHR_materials_unlit']
  j.materials = [[0,0,1,1],[1,0,0,1]].map(baseColorFactor=>({
    extensions:{KHR_materials_unlit:{}},pbrMetallicRoughness:{baseColorFactor},
  }))
  p.material = 0
  const POSITION = w.accessor(new Float32Array([
    .21,-.165,.25, .29,-.165,.25, .29,-.085,.25, .21,-.085,.25,
  ]),'VEC3',{min:[.21,-.165,.25],max:[.29,-.085,.25]})
  j.meshes[0].primitives.push({...p,material:1,attributes:{...p.attributes,POSITION}})
}})

test('a world pivot stays on its rendered target during real drags, zoom, resize and reset',async({page})=>{
  await page.emulateMedia({reducedMotion:'reduce'})
  await page.goto('/frame.html')
  await page.evaluate(async data=>{
    const {createCore} = await import('./core.js')
    const canvas = document.createElement('canvas')
    canvas.tabIndex = 0
    canvas.style.cssText = 'display:block;width:100%;height:100%'
    document.querySelector('main').append(canvas)
    window.samples = []
    const v = window.viewer = createCore(canvas,{pixelRatio:.75,
      padding:()=>({left:57,right:16,top:25,bottom:63}),
      onFrame({pivot}) {
        const w=gl.drawingBufferWidth,h=gl.drawingBufferHeight
        const pixels=new Uint8Array(4*w*h)
        gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,pixels)
        let x=0,y=0,n=0
        for (let i=0;i<w*h;i++) if (pixels[4*i]>190 && pixels[4*i+2]<60) {
          x+=i%w+.5
          y+=h-Math.floor(i/w)-.5
          n++
        }
        samples.push({pivot,n,x:x*canvas.clientWidth/(n*w),y:y*canvas.clientHeight/(n*h),error:gl.getError()})
      },
    })
    const gl=canvas.getContext('webgl2')
    await v.load(Uint8Array.from(atob(data),c=>c.charCodeAt(0)).buffer,
      {center:[6,-2.25,7.5],view:{yaw:-13,pitch:9}})
    window.wait = ()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
  },target.toString('base64'))
  const canvas = page.locator('canvas')
  await page.mouse.move(260,240)
  await page.mouse.down()
  await page.mouse.move(330,278,{steps:5})
  await page.mouse.up()
  await canvas.press('ArrowLeft')
  const turned = await page.evaluate(async()=>{ await wait(); return samples.at(-1) })
  await page.mouse.wheel(0,-95)
  await expect.poll(()=>page.evaluate(()=>viewer.camera.zoom)).toBeGreaterThan(1)
  await page.evaluate(async()=>{ viewer.pan(-.03,.04); await wait() })
  await page.setViewportSize({width:413,height:507})
  await page.evaluate(()=>wait())
  await page.setViewportSize({width:640,height:560})
  await canvas.press('Home')
  const result = await page.evaluate(async()=>{
    await wait()
    const count=viewer.frames
    await wait()
    return {samples,center:viewer.center,camera:viewer.camera,idle:viewer.frames-count}
  })
  expect(result.camera).toEqual({yaw:-13,pitch:9,zoom:1,panX:0,panY:0})
  expect(result.center).toEqual([6,-2.25,7.5])
  expect(result.idle).toBe(0)
  expect(result.samples.length).toBeGreaterThan(5)
  const start = result.samples[0].pivot
  expect(turned.pivot.x).toBeCloseTo(start.x,3)
  expect(turned.pivot.y).toBeCloseTo(start.y,3)
  expect(result.samples.at(-1).pivot).toEqual(start)
  for (const {n,pivot,x,y,error} of result.samples) {
    expect(error).toBe(0)
    expect(n).toBeGreaterThan(15)
    expect(Math.hypot(pivot.x-x,pivot.y-y)).toBeLessThan(1.25)
  }
})

test('load and live changes snapshot coordinates, reject bad JS and preserve the winning model',async({page})=>{
  await sandbox(page)
  const result = await page.evaluate(async data=>{
    const bytes=unpack(data)
    const before=[viewer.center,viewer.centerPoint]
    const code = fn=>{ try { fn();return 'accepted' } catch(e) { return e.code } }
    const early=code(()=>viewer.setCenter('origin'))
    const initial=[.25,-.3,.12]
    const loading=viewer.load(bytes,{center:initial})
    initial.fill(9)
    const model=await loading
    const first=viewer.center
    viewer.setMode('roughness')
    viewer.rotate(12,4)
    viewer.zoom(1.2,.01,.02)
    await frame()
    const camera=viewer.camera, lighting=viewer.lighting, settings=viewer.exportSettings()
    const upload=gl.bufferData.bind(gl)
    let uploads=0
    gl.bufferData=(...args)=>{ uploads++; upload(...args) }
    const count=viewer.frames
    const next=[-.1,.18,0]
    for (let i=0;i<100;i++) viewer.setCenter([i*.001,0,0])
    viewer.setCenter(next)
    next.fill(4)
    const chosen=viewer.center, point=viewer.centerPoint
    await frame()
    const edits=viewer.frames-count
    const pixel=samplePixel()
    const invalid=[null,undefined,'AUTO','center',true,1,{},[0],[],[0,0],[0,0,0,0],
      [0,0,'0'],[NaN,0,0],[0,Infinity,0],[0,0,Number.MAX_VALUE],new Array(3),new Float32Array(3)]
    const rejected=invalid.map(value=>code(()=>viewer.setCenter(value)))
    viewer.setCenter([-.1,.18,0])
    await frame()
    const quiet=viewer.frames-count-edits
    const frozen=[first,chosen,point].every(Object.isFrozen)
    const intact=viewer.center===chosen && viewer.centerPoint===point && viewer.model===model &&
      viewer.mode==='roughness' && JSON.stringify(viewer.camera)===JSON.stringify(camera) &&
      viewer.lighting===lighting && viewer.exportSettings()===settings && !viewer.error
    const noUploads=uploads===0
    gl.bufferData=upload
    const codes=[]
    for (const center of invalid.filter(v=>v!==undefined)) {
      try { await viewer.load(bytes,{center}); codes.push('accepted') } catch(e) { codes.push(e.code) }
    }
    const cancel=viewer.load(new Blob([bytes]),{center:'origin'}).catch(e=>e.name)
    await viewer.load(new ArrayBuffer(8)).catch(()=>{})
    const kept=viewer.model===model && viewer.center===chosen && viewer.mode==='roughness'
    await viewer.load(bytes,{center:'origin'})
    const origin=[viewer.center,viewer.centerPoint]
    await viewer.load(bytes)
    const replaced=[viewer.center,viewer.centerPoint]
    viewer.destroy()
    return {before,early,first,chosen,point,edits,quiet,pixel,noUploads,intact,frozen,kept,
      rejected:[...new Set([...rejected,...codes])],aborted:await cancel,origin,replaced,
      after:[viewer.center,viewer.centerPoint,code(()=>viewer.setCenter('origin'))]}
  },panel().toString('base64'))
  expect(result).toMatchObject({before:['auto',null],early:'mode',first:[.25,-.3,.12],
    chosen:[-.1,.18,0],point:[-.1,.18,0],edits:1,quiet:0,noUploads:true,intact:true,frozen:true,
    kept:true,rejected:['center'],aborted:'AbortError',origin:['origin',[0,0,0]],
    replaced:['auto',[0,0,0]],after:['auto',null,'disposed']})
  expect(result.pixel[0]).toBe(64)
})

test.describe('compact center controls',()=>{
  test.use({hasTouch:true,viewport:{width:320,height:470}})
  test('touch edits retain full precision on the other axes and follow live API changes',async({page})=>{
    await page.goto('/frame.html')
    await page.addStyleTag({url:'/settings.css'})
    await page.evaluate(async data=>{
      const {createViewer}=await import('./viewer.js')
      const {mountSettings}=await import('./settings.js')
      window.edits=0
      window.viewer=createViewer(document.querySelector('main'),{
        settingsPanel:mountSettings,onSettingsChange:()=>edits++,
      })
      await viewer.load(Uint8Array.from(atob(data),c=>c.charCodeAt(0)).buffer)
    },target.toString('base64'))
    await page.locator('[data-action=settings]').tap()
    await page.getByRole('radio',{name:'Scene'}).tap()
    await page.evaluate(()=>viewer.setCenter([.09399694204330444,.3600039482116699,0]))
    await expect(page.getByRole('radio',{name:'Point'})).toBeChecked()
    const x=page.getByLabel('Center X'),z=page.getByLabel('Center Z')
    await expect(x).toBeVisible()
    expect(await x.evaluate(el=>el.clientWidth===el.scrollWidth)).toBe(true)
    await x.tap()
    await expect(x).toHaveValue('0.09399694204330444')
    await z.tap()
    await z.fill('-0.271')
    expect(await page.evaluate(()=>[viewer.center,edits])).toEqual([[.09399694204330444,.3600039482116699,-.271],0])
    await page.evaluate(()=>viewer.setCenter('origin'))
    await expect(x).toBeHidden()
    await expect(page.getByRole('radio',{name:'Origin'})).toBeChecked()
  })
})

for (const name of ['Viewer','Match']) test('offline '+name+' edits only this model’s 3D center',async({page})=>{
  const faults=[]
  page.on('pageerror',e=>faults.push(e.message))
  page.on('request',req=>{ if (/^https?:/.test(req.url())) faults.push(req.url()) })
  await page.emulateMedia({reducedMotion:'reduce'})
  await page.goto(pathToFileURL(resolve('dist/KeenFace-'+name+'.html')).href)
  await expect(page.locator('.kfv[data-ready]')).toBeVisible({timeout:Math.max(12_000,interactionTimeout)})
  if (name==='Match') await expect(page.getByRole('radio',{name:'2D photo'})).toBeChecked()
  await page.locator('[data-action=settings]').click()
  await page.getByRole('radio',{name:'Scene'}).check()
  const group=page.getByRole('radiogroup',{name:'3D orbit center'})
  const point=group.getByRole('radio',{name:'Point'})
  await expect(group.getByRole('radio',{name:'Auto center'})).toBeChecked()
  await group.getByRole('radio',{name:'Origin'}).check()
  await point.check()
  const x = page.getByLabel('Center X')
  await expect(x).toHaveValue('0')
  await x.fill('-.25')
  await x.press('Tab')
  await page.getByLabel('Center Y').fill('0.4')
  await page.getByLabel('Center Y').fill('')
  await page.getByLabel('Center Y').press('Tab')
  await expect(page.getByLabel('Center Y')).toHaveValue('0.4')
  await page.getByRole('button',{name:'Reset settings'}).click()
  await expect(point).toBeChecked()
  await expect(x).toHaveValue('-0.25')
  if (name==='Match') {
    await expect(page.locator('.kf-wipe')).toHaveAttribute('aria-valuenow','50')
    await page.getByRole('radio',{name:'3D orbit'}).click()
  }
  await page.locator('.kf-canvas').press('ArrowRight')
  await page.locator('.kf-canvas').press('Home')
  await expect(point).toBeChecked()
  await page.locator('input[type=file]').setInputFiles(file(target))
  await expect(group.getByRole('radio',{name:'Auto center'})).toBeChecked()
  await expect(x).toBeHidden()
  await expect(page.getByRole('alert')).toHaveCount(0)
  expect(faults).toEqual([])
})
