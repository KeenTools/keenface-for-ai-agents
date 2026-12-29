// SPDX-License-Identifier: Apache-2.0
// Local GPU timer probe. Use an existing GLB, never a remote URL. Do not
// include file names, source bytes, page errors or uploaded data in reports.
import { chromium } from '@playwright/test'
import { readFile, stat } from 'node:fs/promises'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
import { probePage } from './samples.mjs'

const input=resolve(process.env.KFV_MODEL || 'dist/orbit-35.glb')
const file=await stat(input).catch(()=>null)
assert.ok(file?.isFile() && file.size<=192*1024*1024,'Provide a readable GLB up to 192 MiB in KFV_MODEL.')
const css=await readFile('dist/viewer.css','utf8')
const browser=await chromium.launch({channel:process.env.KFV_CHANNEL ?? 'chromium'})
try {
  const {page,verify}=await probePage(browser,{
    entry:'viewer', html:'<style>html,body,main{height:100%;margin:0}'+css+'</style><main></main><input hidden type=file>',
  })
  await page.locator('input').setInputFiles(input)
  const info=await page.evaluate(async ()=>{
    const {createViewer}=await import('./viewer.js')
    const bytes=document.querySelector('input').files[0]
    const v=window.viewer=createViewer(document.querySelector('main'),{adaptiveQuality:false,transitions:false})
    const gl=window.gl=v.canvas.getContext('webgl2')
    const timer=window.timer=gl.getExtension('EXT_disjoint_timer_query_webgl2')
    if (!timer) return null
    const {triangles,pixels,profile}=await v.load(bytes,{name:'Fixture'})
    const ext=gl.getExtension('WEBGL_debug_renderer_info')
    return {profile,triangles,pixels,device:gl.getParameter(ext?.UNMASKED_RENDERER_WEBGL??gl.RENDERER)}
  })
  assert.ok(info,'The selected browser or GPU does not offer elapsed-time queries.')
  console.log(browser.version(),file.size,'bytes',info)
  for (const [width,height] of [[800,640],[1920,1080]]) {
    await page.setViewportSize({width,height})
    for (const mode of ['textured','solid','wireframe']) {
      const result=await page.evaluate(async mode=>{
        const v=window.viewer,gl=window.gl,ext=window.timer
        const frame=()=>new Promise(requestAnimationFrame)
        const target=ext.TIME_ELAPSED_EXT
        v.setMode(mode)
        v.reset()
        await frame()
        await frame()
        for (let i=0;i<40;i++) {
          v.rotate(-.75,0)
          await frame()
        }

        const queries=[]
        const w=gl.drawingBufferWidth, h=gl.drawingBufferHeight
        gl.getParameter(ext.GPU_DISJOINT_EXT)
        try {
          for (let i=0;i<80;i++) {
            // Bracket one complete viewer draw, including offscreen passes.
            const query=gl.createQuery()
            queries.push(query)
            const before=v.frames
            requestAnimationFrame(()=>gl.beginQuery(target,query))
            v.rotate(.75,0)
            await frame()
            gl.endQuery(target)
            if(v.frames!==before+1 || gl.getError() || gl.drawingBufferWidth!==w || gl.drawingBufferHeight!==h) throw Error()
          }
          gl.flush()
          const last=v.frames, end=performance.now()+10000
          while(queries.some(q=>!gl.getQueryParameter(q,gl.QUERY_RESULT_AVAILABLE))) {
            if (performance.now()>end) throw Error()
            await frame()
          }
          if(gl.getParameter(ext.GPU_DISJOINT_EXT) || gl.getError()) return null
          const ms=queries.map(q=>gl.getQueryParameter(q,gl.QUERY_RESULT)/1e6).sort((a,b)=>a-b)
          if(ms.some(n=>!Number.isFinite(n)||n<=0)) return null
          await new Promise(resolve=>setTimeout(resolve,500))
          if(v.frames!==last) throw Error()
          const mid=ms.length/2
          return {width:w,height:h,frames:ms.length,medianMs:+((ms[mid-1]+ms[mid])*.5).toFixed(4),
            p95Ms:+ms[Math.ceil(ms.length*.95)-1].toFixed(4),idle:v.frames-last}
        } finally { for(const query of queries) gl.deleteQuery(query) }
      },mode)
      assert.ok(result,'Discarded a disjoint or invalid GPU timer series. Run the probe again.')
      assert.deepEqual([result.width,result.height,result.frames,result.idle],[width,height,80,0])
      console.log(mode,result)
    }
  }
  await page.evaluate(()=>window.viewer.destroy())
  verify()
} catch(error) {
  console.error(error instanceof assert.AssertionError ? error.message :
    'Local GPU probe failed. Check the GLB, WebGL support and timer availability.')
  process.exitCode=1
} finally { await browser.close() }
