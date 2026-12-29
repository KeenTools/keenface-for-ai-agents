// SPDX-License-Identifier: Apache-2.0
import { expect } from '@playwright/test'

export function withoutFloatTargets(page) {
  return page.addInitScript(()=>{
    const p=WebGL2RenderingContext.prototype, get=p.getExtension
    p.getExtension=function(name) {
      return /^EXT_color_buffer_(half_)?float$/.test(name) ? null : get.call(this,name)
    }
  })
}

// frame.html by itself boots no application. Each test owns the only context.
export async function sandbox(page, options = {}) {
  await page.goto('/frame.html')
  await page.evaluate(async options => {
    const api = await import('./viewer.js')
    const host = document.querySelector('main')
    window.viewer = api.createViewer(host, options)
    window.api = api
    window.gl = viewer.canvas.getContext('webgl2')
    window.frame = () => new Promise(requestAnimationFrame)
    window.unpack = encoded => Uint8Array.from(atob(encoded), c => c.charCodeAt(0)).buffer
    window.samplePixel = (x=.51, y=.5) => {
      const pixel = new Uint8Array(4)
      gl.readPixels(Math.floor(gl.drawingBufferWidth*x), Math.floor(gl.drawingBufferHeight*y),
        1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel)
      if (gl.getError() !== gl.NO_ERROR) throw new Error('WebGL error')
      return [...pixel]
    }
    window.readMode = async (mode,x,y) => {
      viewer.setMode(mode)
      viewer.resize()
      await frame()
      return samplePixel(x,y)
    }
  }, options)
}

export async function load(page, glb) {
  return page.evaluate(encoded => viewer.load(unpack(encoded)), glb.toString('base64'))
}

export function similar(pixel, expected, tolerance=1) {
  expect(pixel).toHaveLength(4)
  for (const [i,value] of expected.entries()) {
    expect(Math.abs(pixel[i]-value), 'Channel ' + i + ' of ' + pixel).toBeLessThanOrEqual(tolerance)
  }
}

export function file(buffer, name='local.glb') {
  return { name, mimeType:'model/gltf-binary', buffer }
}
