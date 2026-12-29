// SPDX-License-Identifier: Apache-2.0
import { test, expect } from '@playwright/test'
import { shell, panel, rigged } from './fixture.mjs'
import { examples } from './formats-fixtures.mjs'

test('GPU skin, clear cornea, clay, masks, skinning and format replacement compile and render', async ({page}) => {
  const issues = []
  page.on('console',message => {
    if (message.type() === 'error' || /INVALID_|GL_INVALID|Program Info Log|shader error|closed bitmap/i.test(message.text())) issues.push(message.text())
  })
  page.on('pageerror',e=>issues.push(e.message))
  await page.goto('/frame.html')
  const result = await page.evaluate(async ({inputs,models}) => {
    const {createViewer} = await import('./viewer.js')
    const {formats} = await import('./formats.js')
    const viewer = createViewer(document.querySelector('main'),{importers:[formats]})
    const gl = viewer.canvas.getContext('webgl2')
    const unpack = data => Uint8Array.from(atob(data),c=>c.charCodeAt(0)).buffer
    const reports = []
    const errors = []
    const store = gl.texSubImage2D.bind(gl)
    gl.texSubImage2D = (...args) => {
      if (args.some(arg=> arg instanceof ImageBitmap && arg.width === 0)) errors.push(new Error('closed').stack)
      return store(...args)
    }
    const check = () => {
      const px = new Uint8Array(4)
      gl.readPixels(Math.floor(gl.drawingBufferWidth/2), Math.floor(gl.drawingBufferHeight/2),1,1,gl.RGBA,gl.UNSIGNED_BYTE,px)
      reports.push([viewer.model.format,viewer.mode,[...px],gl.getError()])
    }
    try {
      for (const name of ['triangle.obj','triangle.fbx','motion.bvh','points.ply']) {
        const sample = inputs.find(value=>value.name===name)
        const files = sample.files.map(([key,data])=>new File([unpack(data)],key))
        await viewer.load(files[0],{files})
        check()
      }
      for (const [data,primitives] of models) {
        await viewer.load(unpack(data),{primitives, view:{yaw:0}})
        check()
        for (const mode of ['solid','wireframe','textured']) {
          viewer.setMode(mode)
          await new Promise(requestAnimationFrame)
          check()
        }
      }
      return {errors,reports}
    } finally { viewer.destroy() }
  },{inputs:examples,models:[
    [shell().toString('base64'),[{mesh:0,primitive:0,surface:'skin'},{mesh:0,primitive:1,surface:'cornea'}]],
    [panel().toString('base64'),[{mesh:0,primitive:0,surface:'eye'}]],
    [panel().toString('base64'),[{mesh:0,primitive:0,surface:'mouth'}]],
    [rigged().toString('base64'),[]],
  ]})
  expect(issues).toEqual([])
  expect(result.errors).toEqual([])
  for (const [format,mode,px,error] of result.reports) {
    expect(error,format+' '+mode).toBe(0)
    if (format==='glb' && mode!=='wireframe') expect(px[3]).toBe(255)
  }
})
