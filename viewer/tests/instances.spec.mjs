// SPDX-License-Identifier: Apache-2.0
import { test, expect } from '@playwright/test'
import { panel } from './fixture.mjs'
import { sandbox } from './browser.mjs'

function boards(copies) {
  return panel({edit(j,p) {
    const poses = [
      {translation:[-3.6,0,0]}, {translation:[-1.2,0,0],scale:[1,.8,1]},
      {translation:[1.2,0,0],scale:[-1,1,1]},
      {matrix:[1,0,0,0, .15,1,0,0, 0,0,1,0, 3.6,0,0,1]},
    ]
    j.nodes = poses.map((pose,i) => {
      if (copies && i) j.meshes.push({primitives:[{...p}]})
      return {...pose, mesh:copies?i:0}
    })
    j.scenes[0].nodes = [0,1,2,3]
  }}).toString('base64')
}

test('repeated rigid parts retain visibility, reflections and individual transforms', async ({page}) => {
  await page.setViewportSize({width:540,height:330})
  await sandbox(page,{entrance:false})
  const result = await page.evaluate(async inputs=>{
    const draws = [], errors = []
    const call = gl.drawElementsInstanced.bind(gl)
    gl.drawElementsInstanced = (...args) => { draws.push(args[4]); return call(...args) }
    const series = []
    try {
      for (const encoded of inputs) {
        const rows=[]
        await viewer.load(unpack(encoded),{profile:'object',view:{yaw:0}})
        const capture = async mode => {
          viewer.setMode(mode)
          draws.length = 0
          viewer.resize()
          await frame()
          const {drawingBufferWidth:w,drawingBufferHeight:h} = gl
          const pixels = new Uint8Array(w*h*4)
          gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,pixels)
          const totals = [0,0,0,0]
          for(let i=0;i<pixels.length;i++) totals[i%4]+=pixels[i]
          if (gl.getError()) errors.push(mode)
          rows.push({totals,counts:draws.slice()})
        }
        await capture('textured')
        viewer.setPartVisible(0,false)
        await capture('textured')
        viewer.setPartVisible(1,false)
        await capture('textured')
        viewer.setPartVisible(0,true)
        viewer.setPartVisible(1,true)
        await capture('solid')
        await capture('normals')
        viewer.setInspection({wireOverlay:true})
        await capture('textured')
        viewer.setInspection({wireOverlay:false,explode:.2})
        await capture('textured')
        viewer.setInspection({explode:0})
        await capture('textured')
        series.push(rows)
      }
    } finally { viewer.destroy() }
    return {series,errors}
  },[boards(false),boards(true)])
  const [instanced,separate] = result.series
  expect(result.errors).toEqual([])
  expect(instanced[0].counts).toContain(2)
  expect(instanced[1].counts).toContain(1)
  expect(instanced[2].counts).toEqual([])
  expect(instanced[3].counts).toEqual([])
  expect(instanced[4].counts).toEqual([])
  expect(instanced[0].totals[3]).toBeGreaterThan(instanced[1].totals[3])
  expect(instanced[1].totals[3]).toBeGreaterThan(instanced[2].totals[3])
  expect(instanced[2].totals[3]).toBeGreaterThan(0)
  expect(instanced[7].totals).toEqual(instanced[0].totals)
  for(const [i,row] of instanced.entries()) for(const [channel,total] of row.totals.entries()) {
    const reference=separate[i].totals[channel]
    expect(Math.abs(total-reference),i+'/'+channel).toBeLessThan(1280 + .005*reference)
  }
})
