// SPDX-License-Identifier: Apache-2.0
// Usage: npm run samples -- <local sample directory or glTF-Sample-Assets checkout>
// Or: npm run samples -- --generated   (only the two built-in models)
import { chromium, firefox, webkit } from '@playwright/test'
import { existsSync, readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { basename, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'

// Route the actual ESM entry and its relative runtime import without starting
// a server. Abort everything else in the entire context. Firefox rejects
// navigation before routing when browser-level offline emulation is enabled.
export async function probePage(browser, { entry, html, input, viewport }) {
  const page = await browser.newPage({
    viewport, deviceScaleFactor:1, offline:browser.browserType()===chromium,
    reducedMotion:'reduce', serviceWorkers:'block',
  })
  const origin = 'https://viewer.example/'
  let blocked = 0
  await page.context().route('**/*', route => {
    const request = route.request()
    if (request.method()==='GET') {
      switch (request.url()) {
        case origin: return route.fulfill({ contentType:'text/html',
          body:'<!doctype html><link rel="icon" href="data:,">'+html })
        case origin+'three.js': return route.fulfill({ contentType:'text/javascript', path:'dist/three.js' })
        case origin+entry+'.js': return route.fulfill({ contentType:'text/javascript', path:'dist/'+entry+'.js' })
        case origin+'input.glb':
          if (input) return route.fulfill({ contentType:'model/gltf-binary', body:input() })
      }
    }
    blocked++
    return route.abort()
  })
  await page.goto(origin)
  return {page, verify:()=>assert.equal(blocked,0,'Unexpected request from the local viewer')}
}

function samples(dir) {
  if (dir==='--generated') {
    return ['orbit-35.glb','expression-study.glb'].map(file=>({file,path:join('dist',file)}))
  }
  if (!dir) throw Error('Use --generated or provide a local sample directory or glTF-Sample-Assets checkout.')
  return readFileSync('tests/khronos.sha256','utf8').trim().split(/\r?\n/).map(entry=>{
    const [hash,file] = entry.split('  ')
    assert.match(hash,/^[0-9a-f]{64}$/)
    assert.match(file,/^[A-Za-z0-9]+\.glb$/)
    const flat = join(dir,file)
    return {hash,file,path:existsSync(flat) ? flat : join(dir,'Models',basename(file,'.glb'),'glTF-Binary',file)}
  })
}

if (process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const manifest = samples(process.argv[2])
  for (const name of (process.env.KFV_BROWSERS ?? 'chromium').split(',')) {
    const engine = {chromium,firefox,webkit}[name]
    assert.ok([chromium,firefox,webkit].includes(engine),'Unknown browser')
    await run(engine,manifest)
  }
}

async function run(engine,manifest) {
  const browser = await engine.launch({
    channel:engine === chromium ? process.env.KFV_CHANNEL ?? 'chromium' : undefined,
  })
  try {
    let model
    const {page,verify} = await probePage(browser,{
      entry:'viewer',viewport:{width:640,height:560},input:()=>model,
      html:'<style>body{margin:0}canvas{width:640px;height:560px;display:block}</style><canvas></canvas>',
    })
    await page.evaluate(async () => {
      const { createCore } = await import('./viewer.js')
      window.viewer = createCore(document.querySelector('canvas'))
    })
    for (const {hash,file,path} of manifest) {
      model = readFileSync(path)
      if (hash) assert.equal(createHash('sha256').update(model).digest('hex'),hash,'Unexpected version of ' + file)
      const { covered, pixels, warnings } = await page.evaluate(async () => {
        const input = await (await fetch('./input.glb')).arrayBuffer()
        const info = await viewer.load(input)
        const gl = viewer.canvas.getContext('webgl2')
        const covered = []
        const pixels = gl.drawingBufferWidth * gl.drawingBufferHeight
        const raw = new Uint8Array(pixels*4)
        for (const mode of ['textured','solid','wireframe']) {
          viewer.setMode(mode)
          viewer.resize()
          await new Promise(requestAnimationFrame)
          if (gl.drawingBufferWidth * gl.drawingBufferHeight !== pixels) throw Error('Mode changed resolution')
          gl.readPixels(0,0,gl.drawingBufferWidth,gl.drawingBufferHeight,gl.RGBA,gl.UNSIGNED_BYTE,raw)
          if (gl.getError() !== gl.NO_ERROR) throw Error('WebGL error in ' + mode)
          let visible = 0
          for (let k=3;k<raw.length;k+=4) if (raw[k]>1) visible++
          covered.push(visible)
        }
        return { covered, pixels, warnings:info.warnings.length }
      })
      const coverage = covered.map(n=>+(100*n/pixels).toFixed(2))
      // A sparse mesh has only its perimeter and a few internal lines. Its
      // expected pixel count scales with the length of the sides, not the area.
      const [material,clay,wire] = covered
      assert.ok(Math.min(material,clay) >= pixels*.01 && wire >= 2*Math.sqrt(clay),
        'Low coverage for ' + file + ' in Material / Clay / Mesh: ' + coverage.join(' / '))
      console.log(file,coverage.join(' / '),'% coverage, warnings',warnings)
    }
    await page.evaluate(() => viewer.destroy())
    verify()
    console.log('Passed',manifest.length,'samples in',engine.name(),browser.version())
  } finally { await browser.close() }
}
