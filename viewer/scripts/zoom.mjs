// SPDX-License-Identifier: Apache-2.0
// Cross mip levels in both directions. The synthetic pattern contains
// fine normal, color and roughness detail but no moving silhouette edges
// in the measured patch. Keep the readback out of timing benchmarks.
import assert from 'node:assert/strict'
import { chromium } from '@playwright/test'
import { png } from '../model/pack.mjs'
import { panel } from '../tests/fixture.mjs'
import { probePage } from './samples.mjs'

const model=panel({edit(json,primitive,writer) {
  const map=(n,f)=>({index:writer.texture(png(n,n,f,3))})
  const baseColorTexture=map(1024,(x,y)=>[180+((x^y)%5)*3,112+((x^y)%7),90+((x+y)%11)])
  const metallicRoughnessTexture=map(512,(x,y)=>[0,103+((x+y)%25),0])
  const normalTexture=map(1024,(x,y)=>[127+Math.round(13*Math.sin(x*2.85)),127+Math.round(8*Math.cos(y*2.65)),254])
  json.materials[primitive.material]={normalTexture,pbrMetallicRoughness:{baseColorTexture,metallicRoughnessTexture,metallicFactor:0}}
}})
const browser=await chromium.launch({channel:process.env.KFV_CHANNEL ?? 'chromium'})
try {
  const {page,verify}=await probePage(browser,{entry:'core',html:'<canvas></canvas>',input:()=>model})
  const rows=await page.evaluate(async ()=>{
    const {createCore}=await import('./core.js')
    const bytes=await (await fetch('./input.glb')).arrayBuffer()
    const canvas=document.querySelector('canvas'), frame=()=>new Promise(requestAnimationFrame)
    const viewer=createCore(canvas,{interactive:false,adaptiveQuality:false})
    const gl=canvas.getContext('webgl2')
    await viewer.load(bytes,{profile:'portrait',primitives:[{mesh:0,primitive:0,surface:'skin'}],view:{yaw:0}})
    let allocations=0,passes=0
    const draw=gl.drawArrays.bind(gl)
    gl.drawArrays=(...args)=>{
      if (args[0]===gl.TRIANGLES && args[2]===3) passes++
      draw(...args)
    }
    // Three.js uses immutable texture storage as well as texImage2D.
    for (const name of ['texImage2D','texImage3D','texStorage2D','texStorage3D','renderbufferStorage','renderbufferStorageMultisample']) {
      const allocate=gl[name].bind(gl)
      gl[name]=(...args)=>{ allocations++; return allocate(...args) }
    }
    const results=[]
    for (const [w,h] of [[799,639],[800,640]]) {
      canvas.style.width=w+'px'
      canvas.style.height=h+'px'
      viewer.reset()
      viewer.resize()
      await frame()
      await frame()
      allocations=passes=0
      const start=viewer.frames, half=96, outbound=[]
      let peak=0, last, maxStep=0
      for (let i=0;i<=2*half;i++) {
        const index=half-Math.abs(i-half)
        const zoom=4**(index/half)
        viewer.zoom(zoom/viewer.camera.zoom,.034,-.04)
        await frame()
        if (gl.drawingBufferWidth!==w || gl.drawingBufferHeight!==h) throw Error('Buffer size changed')
        const pixels=new Uint8Array(128*128*4)
        gl.readPixels((w-128)>>1,(h-128)>>1,128,128,gl.RGBA,gl.UNSIGNED_BYTE,pixels)
        let luma=0
        for (let j=0;j<pixels.length;j+=4) luma+=.2126*pixels[j]+.7152*pixels[j+1]+.0722*pixels[j+2]
        luma/=128*128
        if (luma<1) throw Error('Empty patch')
        if (last!==undefined) maxStep=Math.max(maxStep,Math.abs(luma-last))
        last=luma
        if (i<=half) outbound.push(pixels)
        else for (let j=0;j<pixels.length;j++) peak=Math.max(peak,Math.abs(pixels[j]-outbound[index][j]))
      }
      const end=viewer.frames
      await new Promise(resolve=>setTimeout(resolve,300))
      results.push({w,h,frames:end-start,passes,allocations,peak,maxStep,idle:viewer.frames-end,error:gl.getError()})
    }
    viewer.destroy()
    return results
  })
  verify()
  console.log(browser.version())
  console.table(rows)
  for (const row of rows) {
    assert.equal(row.frames,193)
    assert.equal(row.passes,2*row.frames,'Expected both skin diffusion passes for each frame')
    assert.equal(row.error,0)
    assert.equal(row.idle,0)
    assert.equal(row.allocations,0)
    assert.ok(row.peak<=1,'Repeated poses differ by more than 1/255')
    assert.ok(row.maxStep<2,'Mean luma jumped by two or more display levels')
  }
} finally { await browser.close() }
