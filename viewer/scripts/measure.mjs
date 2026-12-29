// SPDX-License-Identifier: Apache-2.0
import { existsSync, readFileSync } from 'node:fs'
import { brotliCompressSync, constants, gzipSync } from 'node:zlib'
import { pathToFileURL } from 'node:url'
import { chromium } from '@playwright/test'
import assert from 'node:assert/strict'

const stress = process.argv.includes('--stress')
const edgeFlag = process.argv.find(arg=>arg.startsWith('--edge='))
const maxTextureSize = edgeFlag ? Number(edgeFlag.slice(7)) : undefined
if (edgeFlag) assert.ok(Number.isInteger(maxTextureSize) && maxTextureSize >= 1 && maxTextureSize <= 8192,
  'Expected --edge=1 through --edge=8192')
const runs = 7
const size = name => {
  return measure(readFileSync('dist/' + name))
}
function measure(bytes) {
  return {
    bytes: bytes.length, gzip: gzipSync(bytes, { level:9 }).length,
    brotli: brotliCompressSync(bytes, { params:{ [constants.BROTLI_PARAM_QUALITY]:11 } }).length,
  }
}

if (!stress) {
  const entries = ['three.js','core.js','viewer.js','viewer.css','photo.js','photo.css','app.js','orbit.js',
    'settings.js','settings.css','inspector.js','inspector.css','formats.js','media.js','media-panel.js',
    'page.css','orbit-35.glb','expression-study.glb','portrait-soft.json','portrait-fast.json','product-dark.json',
    'KeenFace-Viewer.html','KeenFace-Expressions.html','KeenFace-Match.html','KeenFace-Check.html']
  if (existsSync('dist/mcp-view.html')) entries.push('mcp-view.html')
  const sizes = Object.fromEntries(entries.map(name => [name, size(name)]))
  const sum = parts=>Object.fromEntries(['bytes','gzip','brotli'].map(k => [k,parts.reduce((n,v)=>n+v[k],0)]))
  const widget = ['three.js','viewer.js','viewer.css']
  const settings = ['settings.js','settings.css'], inspector = ['inspector.js','inspector.css']
  for (const files of [['three.js','core.js'],widget,['three.js','photo.js','viewer.css','photo.css'],
      settings,inspector,[...widget,...settings,...inspector,'formats.js']]) {
    sizes[files.join(' + ')] = sum(files.map(name=>sizes[name]))
  }
  const shots = JSON.parse(readFileSync('dist/KeenFace-Match.html','utf8').match(/id="shots">([^<]+)/)[1])
  sizes['Synthetic PNGs (binary)'] = sum(shots.photos.map(s=>measure(Buffer.from(s,'base64'))))
  sizes['Camera JSON'] = measure(Buffer.from(JSON.stringify(shots.cameras)))
  console.table(sizes)
  if (process.argv.includes('--sizes')) process.exit(0)
}

// Runs in the measured page. A fence after the synchronous draw batch is a
// completion bound, not the time the browser presents a frame on screen.
function installProbe() {
  window.waitForGPU = async gl => {
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)
    if (!sync) throw Error('GPU fence unavailable')
    gl.flush()
    try {
      const start = performance.now()
      while (performance.now() - start < 30000) {
        await new Promise(resolve => setTimeout(resolve,3))
        const status = gl.clientWaitSync(sync,0,0)
        if (status === gl.WAIT_FAILED) throw Error('GPU wait failed')
        if (status !== gl.TIMEOUT_EXPIRED) return performance.now()
      }
      throw Error('GPU timeout')
    } finally { gl.deleteSync(sync) }
  }
  const proto = WebGL2RenderingContext.prototype
  window.draws = 0
  const targets = new WeakMap()
  const bind = proto.bindFramebuffer
  proto.bindFramebuffer = function(target,fb) {
    if (target !== this.READ_FRAMEBUFFER) targets.set(this,fb)
    return bind.call(this,target,fb)
  }
  let first = true
  const match = location.pathname.endsWith('/KeenFace-Match.html')
  for (const name of ['drawElements','drawArrays','drawElementsInstanced','drawArraysInstanced']) {
    const original = proto[name]
    proto[name] = function(...args) {
      const result = original.apply(this, args)
      window.draws++
      if (first && !targets.get(this) && location.protocol === 'file:' &&
          (!match || this.canvas.parentElement?.hasAttribute('data-match'))) {
        first = false
        const submitted = performance.now()
        queueMicrotask(async () => {
          window.timing = { submitted, completed:await window.waitForGPU(this) }
        })
      }
      return result
    }
  }
}

const channel = process.env.KFV_CHANNEL ?? 'chromium'
const viewport = { width:800, height:640 }
const browser = await chromium.launch({ channel })
const percentile = (values,p) => [...values].sort((a,b)=>a-b)[Math.ceil(p*values.length)-1]
function report(label, rows) {
  for (const name of ['submitted','completed']) {
    const values = rows.map(row => +row[name].toFixed(1))
    console.log(label, name, 'ms', values.join(' / '), 'median', percentile(values,.5))
  }
}

try {
  console.log('Node',process.version,'browser',channel,browser.version(),viewport,'DPR 1')
  const context = await browser.newContext({ viewport, deviceScaleFactor:1, serviceWorkers:'block' })
  context.setDefaultTimeout(15000)
  await context.addInitScript(installProbe)
  if (!stress) {
    for (const name of ['Viewer','Match']) {
      const results = []
      for (let i=0; i<=runs; i++) {
        const page = await context.newPage()
        await page.emulateMedia({ reducedMotion:'reduce' })
        await page.route('**/*', route => route.request().url().startsWith('file:') ? route.continue() : route.abort())
        await page.goto(pathToFileURL('dist/KeenFace-'+name+'.html').href)
        await page.waitForFunction(() => !!window.timing, null, { polling:20 })
        if (i) results.push(await page.evaluate(() => window.timing))
        await page.close()
      }
      report(name+' from navigation to '+(name==='Match'?'aligned':'first')+' canvas draw / batch fence', results)
    }
  }

  // Serve fixed, local bytes via interception. No server and no live network.
  const glb = stress ? (await import('../tests/stress.mjs')).largePanel() : readFileSync('dist/orbit-35.glb')
  const page = await context.newPage()
  const origin = 'https://viewer.example/'
  await page.route('**/*', route => {
    switch (route.request().url()) {
      case origin: return route.fulfill({ contentType:'text/html',
        body:'<!doctype html><style>body{margin:0}canvas{display:block;width:100vw;height:100vh}</style><canvas></canvas>' })
      case origin+'three.js': return route.fulfill({ path:'dist/three.js', contentType:'text/javascript' })
      case origin+'core.js': return route.fulfill({ path:'dist/core.js', contentType:'text/javascript' })
      case origin+'input.glb': return route.fulfill({ body:glb, contentType:'model/gltf-binary' })
      default: return route.abort()
    }
  })
  await page.goto(origin)
  const result = await page.evaluate(async ({count,maxTextureSize}) => {
    const { createCore } = await import('./core.js')
    const bytes = await (await fetch('./input.glb')).arrayBuffer()
    const canvas = document.querySelector('canvas')
    const v = createCore(canvas,{maxTextureSize})
    const gl = canvas.getContext('webgl2')
    const debug = gl.getExtension('WEBGL_debug_renderer_info')
    const renderer = debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)
    const rows = []
    const frame = () => new Promise(requestAnimationFrame)
    for (let i=0; i<=count; i++) {
      const start = performance.now()
      await v.load(bytes, { view:count ? {yaw:-27,pitch:17} : {} })
      const submitted = performance.now() - start
      const completed = (await window.waitForGPU(gl)) - start
      if (i || !count) rows.push({ submitted, completed })
    }
    const { triangles, textures, pixels, modes, uploadedTextures, uploadedPixels, textureBytes } = v.model
    if (!count) {
      for (const mode of modes) {
        v.setMode(mode)
        v.resize()
        await frame()
        // The middle of a quad is empty in Mesh. A horizontal scan must
        // cross the four vertical edges of the three adjoining panels.
        const w = gl.drawingBufferWidth, y = gl.drawingBufferHeight >> 1
        const row = new Uint8Array(w*4)
        gl.readPixels(0,y,w,1,gl.RGBA,gl.UNSIGNED_BYTE,row)
        const center = row[(w>>1)*4+3]
        if (mode === 'wireframe') {
          let edges = 0
          for (let i=3;i<row.length;i+=4) if (row[i] && !row[i-4]) edges++
          if (center || edges !== 4) throw Error('Expected three open quads, found ' + edges + ' strokes')
        } else if (!center) throw Error('Missing geometry in ' + mode)
      }
      v.setMode('textured')
    }
    await frame()
    await frame()
    const before = window.draws
    await new Promise(r=>setTimeout(r,1000))
    const idle = window.draws - before
    const initial = v.frames, timestamps = []
    for (let i=0;i<61;i++) {
      v.rotate(.2,0)
      await frame()
      timestamps.push(performance.now())
    }
    await window.waitForGPU(gl)
    const frames = v.frames - initial, error = gl.getError()
    const intervals = timestamps.slice(1).map((t,i)=>t-timestamps[i])
    v.destroy()
    return { renderer, rows, idle, frames, intervals, error, triangles, textures, pixels, modes, uploadedTextures, uploadedPixels, textureBytes }
  },{count:stress ? 0 : runs,maxTextureSize})
  const { rows, intervals, ...details } = result
  console.log('GLB bytes',glb.length,'texture edge',maxTextureSize ?? 'auto',details)
  report(stress ? 'Large synthetic first load' : 'Core reload from bytes',rows)
  console.log('Animation frame interval (ms), median',percentile(intervals,.5).toFixed(1),
    'p95',percentile(intervals,.95).toFixed(1))
  assert.equal(details.error,0)
  assert.equal(details.idle,0)
  assert.equal(details.frames,61)
  if (stress) {
    assert.equal(details.textures,11)
    assert.equal(details.pixels,77594624)
    assert.equal(details.triangles,6)
    assert.equal(details.uploadedTextures,9)
    if (maxTextureSize) assert.ok(details.uploadedPixels <= details.uploadedTextures * maxTextureSize**2)
  }
} finally { await browser.close() }
