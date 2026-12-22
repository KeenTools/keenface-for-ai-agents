// SPDX-License-Identifier: Apache-2.0
import { test, expect } from '@playwright/test'
import { sandbox } from './browser.mjs'
import { tiles } from './batch-fixture.mjs'

test('multi-draw matches independent materials through motion and inspection', async ({page})=>{
  await page.setViewportSize({width:360,height:300})
  await sandbox(page,{entrance:false})
  const result=await page.evaluate(async inputs=>{
    const ext=gl.getExtension('WEBGL_multi_draw'), draws=[], reference=[], rows=[]
    const available=!!ext && gl.getParameter(gl.MAX_VERTEX_TEXTURE_IMAGE_UNITS)>=2
    if (ext) {
      const call=ext.multiDrawElementsWEBGL.bind(ext)
      ext.multiDrawElementsWEBGL=(...args)=>{ draws.push(args[6]); return call(...args) }
    }
    try {
      for (const [run,encoded] of inputs.entries()) {
        await viewer.load(unpack(encoded),{profile:'object',view:{yaw:0}})
        viewer.setClip(0)
        const capture=async (name,mode='textured')=>{
          viewer.setMode(mode)
          draws.length=0
          viewer.resize()
          await frame()
          const {drawingBufferWidth:w,drawingBufferHeight:h}=gl
          const pixels=new Uint8Array(w*h*4)
          gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,pixels)
          if (gl.getError()) throw new Error('WebGL error in '+name)
          if (!run) {
            if (draws.length) throw new Error('The control unexpectedly used multi-draw')
            reference.push(pixels)
            return
          }
          const control=reference[rows.length]
          let diff=0, opacity=0
          for (let i=0;i<pixels.length;i++) {
            diff+=Math.abs(pixels[i]-control[i])
            if (i%4===3) opacity+=pixels[i]
          }
          rows.push({name,counts:draws.slice(),mean:diff/pixels.length,opacity})
        }
        await capture('initial')
        viewer.setPartVisible(0,false)
        await capture('hidden')
        viewer.seek(.25)
        viewer.setInspection({explode:.15})
        await capture('moving')
        viewer.setPartVisible(0,true)
        await capture('shown')
        viewer.seek(.9)
        await capture('mirrored')
        await capture('solid','solid')
        await capture('normals','normals')
        viewer.setInspection({checker:true})
        await capture('checker')
        viewer.setInspection({checker:false,wireOverlay:true})
        await capture('overlay')
        viewer.setInspection({wireOverlay:false,explode:0})
        viewer.seek(0)
        await capture('restored')
      }
    } finally { viewer.destroy() }
    return {available,rows}
  },[true,false].map(separate=>tiles({separate}).toString('base64')))
  const expected=[12,11,11,12,11,0,0,0,0,12]
  for (const [i,row] of result.rows.entries()) {
    expect(row.mean,row.name).toBeLessThan(.25)
    expect(row.opacity,row.name).toBeGreaterThan(0)
    if (result.available && expected[i]) expect(row.counts,row.name).toContain(expected[i])
    else expect(row.counts,row.name).toEqual([])
  }
  expect(result.rows[0].opacity).toBeGreaterThan(result.rows[1].opacity)
  expect(result.rows.at(-1).opacity).toBe(result.rows[0].opacity)
})
