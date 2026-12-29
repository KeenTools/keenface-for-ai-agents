// SPDX-License-Identifier: Apache-2.0
import { test, expect } from '@playwright/test'
import { load, sandbox } from './browser.mjs'
import { panel } from './fixture.mjs'

// Two unlit color markers isolate the ground reflection from the environment.
const card = panel({pixel:x=>x<2?[255,0,0,255]:[0,255,0,255],edit(j,p,w){
  j.extensionsUsed=['KHR_materials_unlit']
  j.materials=[{pbrMetallicRoughness:{baseColorTexture:{index:0}},extensions:{KHR_materials_unlit:{}}}]
  const POSITION=w.accessor(new Float32Array(Array(4).fill([.6,0,0]).flat()),'VEC3',{min:[.6,0,0],max:[.6,0,0]})
  p.targets=[{POSITION}]
  j.meshes[0].weights=[0]
  j.meshes[0].extras={targetNames:['Slide']}
}})

test('the floor mirrors the current pose and keeps the backdrop transparent',async ({page})=>{
  await sandbox(page)
  await load(page,card)
  const result = await page.evaluate(async () => {
    viewer.setDirection('front')
    viewer.zoom(.55)
    const w=gl.drawingBufferWidth, h=gl.drawingBufferHeight
    const capture = async reflections => {
      viewer.setSettings({studio:{environment:'off',floor:true,reflections}})
      viewer.resize()
      await frame()
      const pixels = new Uint8Array(w*h*4)
      gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,pixels)
      if (gl.getError()) throw Error('WebGL error')
      return pixels
    }
    const compare = async () => {
      const off=await capture(0), on=await capture(1)
      const markers=Array.from({length:4},()=>({sum:0,count:0,top:0,bottom:h}))
      for (let i=0;i<on.length;i+=4) {
        const a=on[i+3], color=on[i]-on[i+1], delta=color-(off[i]-off[i+1])
        if (a!==off[i+3] || ((a===255 || !a) && delta)) throw Error('Reflection outside the floor')
        // Opaque model markers use the original color. On the floor only
        // count color contributed by switching the mirror on.
        const contrast=a===255 ? color : delta
        if (Math.abs(contrast)<(a===255 ? 80 : 20)) continue
        const m=markers[(a===255 ? 0 : 2) + (contrast<0 ? 1 : 0)]
        const x=i/4%w,y=Math.floor(i/4/w)
        m.count++
        m.sum+=x
        m.top=Math.max(m.top,y)
        m.bottom=Math.min(m.bottom,y)
      }
      return markers.map(({sum,count,top,bottom})=>({x:sum/count/w,area:count/w/h,top:top/h,bottom:bottom/h}))
    }
    const poses=[await compare()]
    viewer.pan(.11,-.06)
    viewer.rotate(20,0)
    viewer.zoom(1.2)
    poses.push(await compare())
    viewer.setMorph(0,.8)
    poses.push(await compare())
    const before=viewer.frames
    await frame()
    await frame()
    const idle=viewer.frames-before
    viewer.setPartVisible(0,false)
    const empty=await compare()
    viewer.setSettings({studio:{floor:false}})
    const clear=await readMode('textured',.5,.15)
    return {poses,idle,empty,clear}
  })
  for (const pose of result.poses) {
    for (const i of [0,1]) {
      const model=pose[i], mirror=pose[i+2]
      expect(mirror.area).toBeGreaterThan(.01)
      expect(Math.abs(model.x-mirror.x)).toBeLessThan(.02)
      expect(Math.abs(model.bottom-mirror.top)).toBeLessThan(.04)
    }
  }
  expect(result.poses[2][2].x-result.poses[1][2].x).toBeGreaterThan(.05)
  expect(result.empty.every(m=>!m.area)).toBe(true)
  expect(result.clear[3]).toBe(0)
  expect(result.idle).toBe(0)
})

for (const hasTouch of [false,true]) test.describe(hasTouch ? 'touch' : 'desktop',()=>{
  test.use({hasTouch})
  test('an unavailable mirror target leaves a plain floor and is not retried',async ({page})=>{
    await sandbox(page)
    await load(page,card)
    const report=await page.evaluate(async ()=>{
      viewer.zoom(.55)
      viewer.setSettings({studio:{environment:'off',floor:true,reflections:0}})
      const sample=()=>readMode('textured',.41,.2)
      const plain=await sample()
      const attempts=[]
      const check=gl.checkFramebufferStatus
      gl.checkFramebufferStatus=()=>{
        attempts.push([...gl.getParameter(gl.VIEWPORT)].slice(2))
        return gl.FRAMEBUFFER_UNSUPPORTED
      }
      viewer.setSettings({studio:{reflections:1}})
      const fallback=await sample()
      const repeat=await sample()
      gl.checkFramebufferStatus=check
      return {attempts,plain,fallback,repeat,lowMemory:navigator.deviceMemory<=4}
    })
    const size=hasTouch || report.lowMemory ? 128 : 256
    expect(report.attempts).toEqual([[size,size]])
    expect(report.plain[3]).toBeGreaterThan(0)
    expect(report.fallback).toEqual(report.plain)
    expect(report.repeat).toEqual(report.plain)
  })
})
