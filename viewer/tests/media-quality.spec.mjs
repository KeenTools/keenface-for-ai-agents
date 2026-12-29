// SPDX-License-Identifier: Apache-2.0
import { expect, test } from '@playwright/test'
import { largeCount, lastPoint } from './media-quality-fixture.mjs'
import { spz } from './media-fixtures.mjs'

async function open(page,memory) {
  await page.goto('/frame.html')
  await page.evaluate(async ({memory,large,small})=>{
    const {createMediaViewer}=await import('./media.js')
    Object.defineProperty(navigator,'deviceMemory',{configurable:true,value:memory})
    const canvas=document.createElement('canvas')
    canvas.width=240
    canvas.height=180
    document.querySelector('main').append(canvas)
    window.samples=[]
    window.states=[]
    window.media=createMediaViewer(canvas,{pixelRatio:1,onChange:s=>{
      if (s.model) states.push(s.model.visible)
    }})
    window.gl=canvas.getContext('webgl2')
    const draw=gl.drawElementsInstanced.bind(gl)
    gl.drawElementsInstanced=(...args)=>{
      draw(...args)
      const pixel=new Uint8Array(4)
      gl.readPixels(120,90,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel)
      samples.push({count:args[4],red:pixel[0]})
    }
    const file=encoded=>new File([Uint8Array.from(atob(encoded),c=>c.charCodeAt(0))],'local.spz')
    window.large=file(large)
    window.small=file(small)
    window.frame=()=>new Promise(requestAnimationFrame)
    window.rotate=()=>canvas.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',cancelable:true}))
  },{memory,large:lastPoint().toString('base64'),small:spz().toString('base64')})
}

test('full SPZ draws the omitted point, drops to the motion sample and refines exactly once',async({page})=>{
  // A CPU renderer can take two minutes to submit these million-point
  // draws and read the center pixel back after each one.
  if (process.platform==='linux') test.setTimeout(240_000)
  await open(page,16)
  const first=await page.evaluate(async()=>{
    const info=await media.load(large,{splatQuality:'full'})
    const full=samples.at(-1)
    samples.length=0
    for (let i=0;i<3;i++) { rotate(); await frame() }
    media.reset()
    await frame()
    return {info,full,moving:media.state.model,preview:samples.at(-1)}
  })
  expect(first.info).toMatchObject({count:largeCount,visible:largeCount,previewOnly:false})
  expect(first.full.count).toBe(largeCount)
  expect(first.full.red).toBeGreaterThan(180)
  expect(first.moving).toMatchObject({visible:500_000,previewOnly:false})
  expect(first.preview.count).toBe(500_000)
  expect(first.preview.red).toBeLessThan(80)
  await expect.poll(()=>page.evaluate(()=>media.state.model.visible)).toBe(largeCount)
  const result=await page.evaluate(async()=>{
    await frame()
    await frame()
    const refined=samples.filter(s=>s.count===media.state.model.count)
    const events=states.slice()
    media.setAppearance({performance:true})
    await frame()
    const manual=media.state.model
    media.setAppearance({performance:false})
    await frame()
    const replacement=await media.load(small)
    const perf=media.state.appearance.performance
    const length=samples.length
    await new Promise(resolve=>setTimeout(resolve,300))
    const stale=samples.length-length
    const error=gl.getError()
    media.destroy()
    return {refined,events,manual,replacement,perf,stale,error}
  })
  expect(result.refined).toEqual([first.full])
  expect(result.events).toContain(500_000)
  expect(result.events.at(-1)).toBe(largeCount)
  expect(result.manual).toMatchObject({visible:500_000,previewOnly:false})
  expect(result.replacement).toMatchObject({count:1,visible:1,previewOnly:false})
  expect(result.perf).toBe(false)
  expect(result.stale).toBe(0)
  expect(result.error).toBe(0)
})

for (const [device,memory] of [['low memory',4],['under 8 GiB',6],['Android with a mouse',16]]) {
  test('full SPZ respects device limits and rejects invalid quality values on '+device,async({page})=>{
    await open(page,memory)
    if (device==='Android with a mouse') await page.evaluate(()=>{
      Object.defineProperty(navigator,'userAgent',{configurable:true,value:'Mozilla/5.0 (Android 15) Firefox/137.0'})
      if (matchMedia('(pointer:coarse)').matches) throw Error('This regression needs a fine pointer.')
    })
    const result=await page.evaluate(async()=>{
      const info=await media.load(large,{splatQuality:'full'})
      media.setAppearance({performance:false})
      const denied=await media.load(small,{splatQuality:'invalid'}).then(()=>null,e=>e.code)
      const state=media.state
      media.destroy()
      return {info,denied,kept:state.model.visible,performance:state.appearance.performance}
    })
    expect(result.info).toMatchObject({count:largeCount,visible:500_000,previewOnly:true})
    expect(result).toMatchObject({denied:'input',kept:500_000,performance:true})
  })
}
