// SPDX-License-Identifier: Apache-2.0
import { test, expect } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { sandbox } from './browser.mjs'
import { interactionTimeout } from './timing.mjs'

const readyTimeout = Math.max(15_000,interactionTimeout)

test('the offline portrait includes only local resources and exposes its pose controls',async ({page})=>{
  const url = pathToFileURL(resolve('dist/KeenFace-Expressions.html')).href
  const network = [], issues = []
  await page.route('**/*',route=>{
    if (route.request().url()===url) return route.continue()
    network.push(route.request().url())
    return route.abort()
  })
  page.on('pageerror',error=>issues.push(error.message))
  page.on('console',message=>{if (message.type()==='error') issues.push(message.text())})
  await page.setViewportSize({width:390,height:844})
  await page.emulateMedia({reducedMotion:'reduce'})
  await page.goto(url)
  await expect(page.locator('[data-ready][data-example]')).toBeVisible({timeout:readyTimeout})
  await page.getByRole('button',{name:'Inspect model'}).click()
  await page.getByRole('tab',{name:'Shapes'}).click()
  await page.getByRole('searchbox',{name:'Search blendshapes'}).fill('jawOpen')
  const jaw=page.getByRole('slider',{name:'jawOpen',exact:true})
  await jaw.press('End')
  await expect(jaw).toHaveValue('1')
  await page.getByRole('button',{name:'Reset jawOpen'}).click()
  await expect(jaw).toHaveValue('0')
  const bounds = await page.locator('.kf-canvas').boundingBox()
  expect(bounds.height).toBeGreaterThan(250)
  expect(network).toEqual([])
  expect(issues).toEqual([])
})

test('the hosted expression study opens with a searchable face rig and an animation', async ({page}) => {
  await page.setViewportSize({width:1060,height:710})
  await page.emulateMedia({reducedMotion:'reduce'})
  const issues = []
  page.on('pageerror',error => issues.push(error.message))
  page.on('console',message => { if (message.type() === 'error') issues.push(message.text()) })
  await page.goto('/?demo=expressions')
  const inspector = page.getByRole('region',{name:'Model inspector'})
  await expect(page.locator('[data-ready][data-example]')).toBeVisible({timeout:readyTimeout})
  await page.getByRole('button',{name:'Inspect model'}).click()
  await expect(inspector).toContainText('84,016')
  await inspector.getByRole('tab',{name:'Shapes'}).click()
  await expect(inspector.locator('.ki-target')).toHaveCount(10)
  await inspector.getByRole('searchbox').fill('smile')
  await expect(inspector.locator('.ki-target')).toHaveCount(2)
  const control = inspector.getByRole('slider',{name:'mouthSmileLeft',exact:true})
  await control.press('End')
  await expect(control).toHaveValue('1')
  await inspector.getByRole('button',{name:'Reset Mouth group'}).click()
  await expect(control).toHaveValue('0')
  await inspector.getByRole('tab',{name:'Animation'}).click()
  await expect(inspector.locator('[data-ki=clip]')).toContainText('A passing smile')
  await inspector.locator('[data-ki=play]').click()
  await expect(inspector.locator('[data-ki=play]')).toHaveText('Pause')
  await inspector.locator('[data-ki=rest]').click()
  await expect(inspector.locator('[data-ki=time]')).toHaveText('0.00 s')
  expect(issues).toEqual([])
})

for (const quality of ['full','compatibility']) {
  test('portrait, blinks and animation render in '+quality+' mode and stop at rest',async ({page})=>{
    await page.setViewportSize({width:390,height:464})
    await sandbox(page,{renderQuality:quality,entrance:false})
    const result = await page.evaluate(async encoded => {
      const file = unpack(encoded)
      const m = await viewer.load(file,{view:{yaw:0}})
      const image = async () => {
        viewer.resize()
        await frame()
        const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight
        const data = new Uint8Array(w*h*4)
        gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,data)
        return data
      }
      const neutral = await image()
      const changed = async () => {
        const pixels = await image()
        let count = 0
        for (let i=0;i<neutral.length;i+=4) if (Math.abs(pixels[i]-neutral[i]) > 10) count++
        return count
      }
      for (const [i,morph] of viewer.morphs.entries()) {
        if (morph.name.startsWith('eyeBlink')) viewer.setMorph(i,1)
      }
      const closed = await changed()
      viewer.resetMorphs()
      const reset = await changed()
      viewer.setClip(0)
      viewer.seek(1.69)
      const smile = await changed()
      const draw = gl.drawElements.bind(gl)
      let lines = 0
      gl.drawElements = (...args) => {
        if (args[0]===gl.LINES) lines++
        return draw(...args)
      }
      viewer.setMode('wireframe')
      const a = await image()
      viewer.seek(0)
      const b = await image()
      let wireMotion = 0
      for (let i=0; i<a.length; i+=4) if (Math.abs(a[i+3]-b[i+3])>10) wireMotion++
      viewer.restPose()
      await frame()
      await frame()
      const settled = viewer.frames
      await frame()
      await frame()
      const idle = viewer.frames - settled
      const glError = gl.getError()
      viewer.destroy()
      return {closed,reset,smile,lines,wireMotion,mode:m.quality,profile:m.profile,warnings:m.warnings,idle,glError}
    },await readFile('dist/expression-study.glb','base64'))
    expect(result).toMatchObject({mode:quality,profile:'portrait',idle:0,glError:0})
    expect(result.warnings.some(w=>w.includes('Compatibility mode'))).toBe(quality==='compatibility')
    expect(result.closed).toBeGreaterThan(80)
    expect(result.reset).toBeLessThan(20)
    expect(result.smile).toBeGreaterThan(200)
    expect(result.lines > 0).toBe(quality==='compatibility')
    expect(result.wireMotion).toBeGreaterThan(30)
  })
}

test('automatic compatibility only targets Android software renderers and can be overridden',async ({page})=>{
  await page.goto('/frame.html')
  const modes = await page.evaluate(async encoded => {
    const {createViewer} = await import('./viewer.js')
    let gpu = ''
    const api = WebGL2RenderingContext.prototype
    const getExtension = api.getExtension, getParameter = api.getParameter
    api.getExtension = function(name) {
      return name==='WEBGL_debug_renderer_info' ? {UNMASKED_RENDERER_WEBGL:37446} : getExtension.call(this,name)
    }
    api.getParameter = function(p) { return p===37446 ? gpu : getParameter.call(this,p) }
    const bytes = Uint8Array.from(atob(encoded),c=>c.charCodeAt(0)).buffer
    const modes = []
    for (const [os,renderer,renderQuality] of [
      ['Android','ANGLE using SwiftShader','auto'],['Android','Mobile GPU','auto'],
      ['Android','SwiftShader','full'],['Desktop','SwiftShader','auto'],
    ]) {
      gpu = renderer
      Object.defineProperty(navigator,'userAgent',{value:os,configurable:true})
      const viewer = createViewer(document.querySelector('main'),{renderQuality,releaseContextOnDestroy:true})
      try { modes.push((await viewer.load(bytes)).quality) }
      finally { viewer.destroy() }
    }
    return modes
  },await readFile('dist/orbit-35.glb','base64'))
  expect(modes).toEqual(['compatibility','full','full','full'])
})

test('masked Android measures first, skips probe in forced quality and reuses the result',async ({page})=>{
  await page.goto('/frame.html')
  const result = await page.evaluate(async encoded => {
    const {createViewer} = await import('./viewer.js')
    const proto = WebGL2RenderingContext.prototype
    const getExtension = proto.getExtension, getParameter = proto.getParameter, read = proto.readPixels
    proto.getExtension = function(name) {
      return name==='WEBGL_debug_renderer_info' ? {UNMASKED_RENDERER_WEBGL:37446} : getExtension.call(this,name)
    }
    proto.getParameter = function(p) { return p===37446 ? 'Generic Renderer' : getParameter.call(this,p) }
    const original = performance.now.bind(performance)
    const bytes = Uint8Array.from(atob(encoded),c=>c.charCodeAt(0)).buffer
    Object.defineProperty(navigator,'userAgent',{value:'Android',configurable:true})
    const rows = []
    for (const [quality,delays] of [['auto',[200,2,7,9]],['auto',[200,10,8,2]],['full',[]],['compatibility',[]]]) {
      let clock = original(), samples = 0
      performance.now = () => clock
      proto.readPixels = function(...args) {
        const [,,width,height] = this.getParameter(this.VIEWPORT)
        if (width===256 && height===256 && args[2]===1 && args[3]===1) clock += delays[samples++] ?? 40
        return read.apply(this,args)
      }
      const v = createViewer(document.querySelector('main'),{renderQuality:quality,releaseContextOnDestroy:true})
      try {
        const first=await v.load(bytes), second=await v.load(bytes)
        rows.push([first.quality,second.quality,samples])
      } finally { v.destroy(); performance.now = original }
    }
    return rows
  },await readFile('dist/orbit-35.glb','base64'))
  expect(result).toEqual([
    ['full','full',4], ['compatibility','compatibility',4],
    ['full','full',0], ['compatibility','compatibility',0],
  ])
})

test('lack of a floating-point color attachment is visible to the host', async ({page})=>{
  await page.goto('/frame.html')
  const result = await page.evaluate(async data=>{
    const {createViewer} = await import('./viewer.js')
    const p = WebGL2RenderingContext.prototype, get = p.getExtension
    p.getExtension = function(name) {
      return /^EXT_color_buffer_(half_)?float$/i.test(name) ? null : get.call(this,name)
    }
    const v=createViewer(document.querySelector('main'),{renderQuality:'full'})
    try {
      const m = await v.load(Uint8Array.from(atob(data),c=>c.charCodeAt(0)).buffer)
      return {warnings:m.warnings,error:v.canvas.getContext('webgl2').getError()}
    } finally { v.destroy() }
  },await readFile('dist/expression-study.glb','base64'))
  expect(result.error).toBe(0)
  expect(result.warnings.some(w=>w.includes('Skin diffusion and studio reflections'))).toBe(true)
})

test('antialias is a creation option and a low-cost preview still renders',async ({page})=>{
  await page.goto('/frame.html')
  const result=await page.evaluate(async data=>{
    const {createViewer}=await import('./viewer.js')
    const get=HTMLCanvasElement.prototype.getContext
    const requests=[]
    HTMLCanvasElement.prototype.getContext=function(name,options) {
      if (name==='webgl2' && options?.preserveDrawingBuffer===false) requests.push(options.antialias)
      return get.call(this,name,options)
    }
    const host=document.querySelector('main')
    const a=createViewer(host)
    a.destroy()
    const b=createViewer(host,{antialias:false,renderQuality:'compatibility'})
    try {
      await b.load(Uint8Array.from(atob(data),c=>c.charCodeAt(0)).buffer)
      const gl=b.canvas.getContext('webgl2')
      return {requests,enabled:gl.getContextAttributes().antialias,drawn:b.frames>0,error:gl.getError()}
    } finally {b.destroy(); HTMLCanvasElement.prototype.getContext=get}
  },await readFile('dist/orbit-35.glb','base64'))
  expect(result).toEqual({requests:[true,false],enabled:false,drawn:true,error:0})
})
