// SPDX-License-Identifier: Apache-2.0
import { expect, test } from '@playwright/test'
import { sogArchive } from './formats-sog-fixtures.mjs'

test('SOG v2 and v3 render local lossless WebP tables inside an offline frame', async ({ page }) => {
  await page.goto('/frame.html')
  const files = [2,3].map(version => Buffer.from(sogArchive(version, { native:true })).toString('base64'))
  const results = await page.evaluate(async data => {
    const { createMediaViewer, identifyMedia } = await import('./media.js')
    const canvas = document.createElement('canvas')
    canvas.width = 256
    canvas.height = 192
    document.querySelector('main').append(canvas)
    const viewer = createMediaViewer(canvas)
    const gl = canvas.getContext('webgl2')
    const output = []
    try {
      for (const encoded of data) {
        const file = new File([Uint8Array.from(atob(encoded), c => c.charCodeAt(0))], 'point.sog')
        const input = await identifyMedia([file])
        const info = await viewer.load(input)
        const color = new Uint8Array(4)
        gl.readPixels(canvas.width >> 1, canvas.height >> 1, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, color)
        output.push({ color:[...color], info, error:gl.getError() })
      }
    } finally { viewer.destroy() }
    return output
  }, files)
  for (const { color, info, error } of results) {
    expect(info).toMatchObject({ format:'sog', kind:'splat', count:1, visible:1 })
    expect(color[0]).toBeGreaterThan(200)
    expect(color[1]).toBeLessThan(30)
    expect(error).toBe(0)
  }
})
