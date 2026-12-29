// SPDX-License-Identifier: Apache-2.0
import { test, expect } from '@playwright/test'
import { cards, panel } from './fixture.mjs'
import { sandbox } from './browser.mjs'

const portrait = {
  profile:'portrait',primitives:[{mesh:0,primitive:0,surface:'skin'},
    {mesh:0,primitive:1,surface:'eye'},{mesh:0,primitive:2,surface:'eye'}],
}

// Read the actual draw before the compositor discards the backing store.
// Repeating the same poses under a deliberately uneven clock must preserve
// shading, diffusion passes and the drawing buffer, with no trailing redraw.
for (const photo of [false,true]) test((photo?'calibrated':'free')+' zoom is reversible frame by frame',async ({page})=>{
  await page.setViewportSize({width:413,height:319})
  await page.goto('/frame.html')
  await page.addStyleTag({url:'/photo.css'})
  const result=await page.evaluate(async ([photo,raw,settings])=>{
    let now=1000
    Object.defineProperty(performance,'now',{value:()=>now,configurable:true})
    const {createViewer,createPhotoViewer}=await import(photo?'./photo.js':'./viewer.js')
    const mount=photo?createPhotoViewer:createViewer
    const frames=[]
    let passes=0, reallocations=0, recording=false
    const v=mount(document.querySelector('main'),{transitions:false,onFrame(){
      if (!recording) return
      const w=gl.drawingBufferWidth, h=gl.drawingBufferHeight
      const pixels=new Uint8Array(w*h*4)
      gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,pixels)
      frames.push({pixels,passes,w,h})
      passes=0
    }})
    const gl=v.canvas.getContext('webgl2')
    const frame=()=>new Promise(requestAnimationFrame)
    await v.load(Uint8Array.from(atob(raw),c=>c.charCodeAt(0)).buffer,settings)
    if (photo) {
      const cam={photo:0,image_size:[16,16],intrinsics:{fx:18,fy:18,cx:9,cy:7},
        camera_to_world:[[1,0,0,0],[0,1,0,0],[0,0,1,4],[0,0,0,1]]}
      const blank=document.createElement('canvas')
      blank.width=blank.height=16
      const source=await new Promise(r=>blank.toBlob(r))
      await v.setPhotos({items:[cam]},[source],{view:'2d'})
    }
    await frame()
    const draw=gl.drawArrays.bind(gl)
    gl.drawArrays=(...args)=>{
      if (args[0]===gl.TRIANGLES && args[2]===3) passes++
      draw(...args)
    }
    for (const name of ['texImage2D','texImage3D']) {
      const upload=gl[name].bind(gl)
      gl[name]=(...args)=>{reallocations++;upload(...args)}
    }
    const stats=[]
    for (const mode of ['textured','solid','normal','wireframe']) {
      v.setMode(mode)
      v.reset()
      await frame()
      frames.length=0
      passes=reallocations=0
      recording=true
      const start=v.frames
      for (const [i,ratio] of [1,1.25,1.5,1.3,1.25,1/1.25,1/1.3,1/1.5,1/1.25].entries()) {
        now+=[16,43,41,37,52,48,42,18,80][i]
        v.zoom(ratio,.073,-.049)
        await frame()
      }
      const end=v.frames
      await new Promise(resolve=>setTimeout(resolve,170))
      recording=false
      let peak=0, different=0, covered=0
      for (let i=0;i<4;i++) {
        const a=frames[i].pixels,b=frames[8-i].pixels
        for (let p=0;p<a.length;p++) {
          const d=Math.abs(a[p]-b[p])
          peak=Math.max(peak,d)
          if (d>1) different++
          if (p%4===3 && a[p]) covered++
        }
      }
      stats.push({mode,peak,different,covered,delta:end-start,idle:v.frames-end,reallocations,
        passes:[...new Set(frames.map(f=>f.passes))],sizes:[...new Set(frames.map(f=>[f.w,f.h].join('x')))]})
    }
    const error=gl.getError()
    v.destroy()
    return {stats,error}
  },[photo,cards().toString('base64'),portrait])
  expect(result.error).toBe(0)
  for(const row of result.stats) {
    expect(row,row.mode).toMatchObject({delta:9,idle:0,reallocations:0,different:0,
      passes:row.mode==='textured'?[2]:[0],sizes:['413x319']})
    expect(row.covered).toBeGreaterThan(500)
  }
})

test('a failed skin or vertex target falls back and cannot poison the next GLB',async ({page})=>{
  await sandbox(page)
  const result=await page.evaluate(async ([glb,settings,regular])=>{
    const check=gl.checkFramebufferStatus.bind(gl)
    let failed=0
    gl.checkFramebufferStatus=(target)=>{
      if (gl.getFramebufferAttachmentParameter(target,gl.COLOR_ATTACHMENT0,gl.FRAMEBUFFER_ATTACHMENT_OBJECT_TYPE)!==gl.NONE) {
        failed++
        return gl.FRAMEBUFFER_UNSUPPORTED
      }
      return check(target)
    }
    await viewer.load(unpack(glb),settings)
    const light=await readMode('textured')
    let retries=0
    const draw=gl.drawElements.bind(gl)
    gl.drawElements=(...args)=>{
      if (gl.getParameter(gl.FRAMEBUFFER_BINDING) &&
          gl.getFramebufferAttachmentParameter(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.FRAMEBUFFER_ATTACHMENT_OBJECT_TYPE)!==gl.NONE)
        retries++
      draw(...args)
    }
    viewer.setSettings({material:{normalStrength:.5}})
    await frame()
    gl.drawElements=draw
    const clay=await readMode('solid')
    gl.checkFramebufferStatus=check
    await viewer.load(unpack(regular))
    const object=await readMode('textured')
    const error=gl.getError()
    viewer.destroy()
    return {failed,light,clay,object,error,retries}
  },[cards().toString('base64'),portrait,panel().toString('base64')])
  expect(result.failed).toBeGreaterThanOrEqual(2)
  expect(result.retries).toBe(0)
  expect(result.error).toBe(0)
  for (const pixel of [result.light,result.clay,result.object]) expect(pixel[3]).toBe(255)
})

test('mixed Clay scenes preserve the authored color of auxiliary points',async ({page})=>{
  await sandbox(page)
  const points=panel({maps:false,edit(j,p,w) {
    const POSITION=w.accessor(new Float32Array([0,0,.5]),'VEC3',{min:[0,0,.5],max:[0,0,.5]})
    j.materials=[{pbrMetallicRoughness:{baseColorFactor:[.12,.23,.08,1]}}]
    j.meshes[0].primitives.push({mode:0,attributes:{POSITION},material:0})
  }})
  const [material,clay]=await page.evaluate(async raw=>{
    await viewer.load(unpack(raw),{profile:'object'})
    return [await readMode('textured',.5,.5),await readMode('solid',.5,.5)]
  },points.toString('base64'))
  expect(material[1]).toBeGreaterThan(material[0]+15)
  expect(clay).toEqual(material)
})

test('reset, unlit surfaces and mixed Clay primitives draw once per change',async ({page})=>{
  await sandbox(page)
  const unlit=panel({edit(j){
    j.extensionsUsed.push('KHR_materials_unlit')
    j.materials[0].extensions.KHR_materials_unlit={}
  }})
  const lines=panel({edit(j,p){j.meshes[0].primitives.push({...p,mode:1})}})
  const result = await page.evaluate(async ([lit,unlit,lines])=>{
    const trace=[]
    const act=async fn=>{
      const before=viewer.frames
      fn()
      await frame()
      await new Promise(r=>setTimeout(r,210))
      trace.push(viewer.frames-before)
    }
    await viewer.load(unpack(lit))
    await act(()=>{viewer.rotate(2,0);viewer.reset()})
    await viewer.load(unpack(unlit))
    await act(()=>viewer.pan(.01,0))
    await viewer.load(unpack(lines),{profile:'portrait',auxiliaryLines:'show',primitives:[{mesh:0,primitive:0,surface:'skin'}]})
    const parts = viewer.parts.length
    let gather=0
    const arrays=gl.drawArrays.bind(gl)
    gl.drawArrays=(...args)=>{ if(args[0]===gl.POINTS) gather++; return arrays(...args) }
    viewer.setMode('solid')
    await frame()
    await act(()=>viewer.rotate(5,2))
    return {trace,gather,parts,error:gl.getError()}
  },[panel(),unlit,lines].map(f=>f.toString('base64')))
  // The line primitive is visible but excluded from the one-time surface bake.
  expect(result).toEqual({trace:[1,1,1],gather:48,parts:2,error:0})
})
