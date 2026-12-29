// SPDX-License-Identifier: Apache-2.0
import { test, expect } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { clips } from './multi-clip-fixture.mjs'
import { interactionTimeout } from './timing.mjs'

// Exercise the distributable frame on two distinct origins without a network
// service. Only the deployed child can opt in to commands and fullscreen.
const host='https://host.example', child='https://viewer.example'
const modules=['frame.html','frame.js','page.css','viewer.css','viewer.js','three.js',
  'inspector.js','inspector.css','formats.js']

async function connect(page,fullscreen=false) {
  const errors=[]
  page.on('pageerror',error=>errors.push(error.message))
  page.on('console',message=>{ if (message.type()==='error') errors.push(message.text()) })
  await page.context().route('**/*',async route=>{
    const {origin,pathname}=new URL(route.request().url())
    const file=pathname.slice(1)
    if (origin===host && !file) return route.fulfill({
      contentType:'text/html',
      headers:{'Content-Security-Policy':"default-src 'none'; script-src 'self'; frame-src "+child+"; img-src data:"},
      body:'<!doctype html><link rel="icon" href="data:,"><input type="file">'+
        '<iframe title="Preview" width="480" height="420" sandbox="allow-scripts allow-same-origin" '+
        (fullscreen?'allow="fullscreen"':'')+'></iframe>',
    })
    if (!((origin===host && file==='parent.js') || (origin===child && modules.includes(file)))) {
      errors.push('Unexpected request')
      return route.abort()
    }
    let body=await readFile('dist/'+file,'utf8')
    if (file==='frame.js') body=body.replace('const parentOrigin = location.origin','const parentOrigin = '+JSON.stringify(host))
    if (file==='frame.html') body=body.replace('<main>', '<main data-inspector data-formats data-controls'+
      (fullscreen?' data-fullscreen':'')+'>')
    const contentType=file.endsWith('.html')?'text/html':file.endsWith('.css')?'text/css':'text/javascript'
    return route.fulfill({body,contentType,headers:{'Content-Security-Policy':
      "default-src 'none'; style-src 'self'; script-src 'self' 'wasm-unsafe-eval'; "+
      "img-src data: blob:; connect-src 'none'; frame-ancestors "+host}})
  })
  await page.goto(host)
  // The child may compile the portrait shaders on a software renderer.
  // Use the host's configurable timeout for that work, as in the embed guide.
  await page.evaluate(async ({src,timeout})=>{
    const {connectFrame}=await import('./parent.js')
    window.client=connectFrame(document.querySelector('iframe'),src,timeout)
    await client.ready
  },{src:child+'/frame.html',timeout:Math.max(15_000,interactionTimeout)})
  return errors
}

test('a restricted cross-origin frame controls the portrait and replaces it with an OBJ',async ({page})=>{
  const errors=await connect(page)
  const frame=page.frameLocator('iframe')
  await page.locator('input').setInputFiles('dist/expression-study.glb')
  const state=await page.evaluate(async ()=>{
    const bytes=await document.querySelector('input').files[0].arrayBuffer()
    await client.load(bytes)
    await client.setDirection('front')
    await client.setFOV(40)
    await client.setInspection({wireOverlay:true})
    await client.setMorph(2,1)
    await client.resetMorphs()
    await client.setClip(0)
    await client.play()
    await client.pause()
    await client.seek(.5)
    return {length:bytes.byteLength,...await client.getState()}
  })
  expect(state).toMatchObject({length:0,morphs:10,clips:1,fov:40,inspection:{wireOverlay:true},playback:{time:.5}})
  await expect(frame.locator('[data-action=fullscreen]')).toBeHidden()
  await frame.getByRole('button',{name:'Inspect model'}).click()
  const after=await page.evaluate(async ()=>{
    const obj='v -1 -1 0\nv 1 -1 0\nv 0 1 0\nf 1 2 3\n'
    await client.load(new TextEncoder().encode(obj).buffer,'obj')
    const state=await client.getState()
    client.destroy()
    document.querySelector('iframe').remove()
    return state
  })
  expect(after).toMatchObject({parts:1,morphs:0,clips:0,mode:'textured',inspection:{wireOverlay:false}})
  expect(errors).toEqual([])
})

test('a configured cross-origin frame plays compatible clips and seeks on their shared clock',async ({page})=>{
  const errors=await connect(page)
  await page.locator('input').setInputFiles({name:'takes.glb',mimeType:'model/gltf-binary',buffer:clips()})
  const report=await page.evaluate(async ()=>{
    await client.load(await document.querySelector('input').files[0].arrayBuffer())
    const initial=await client.getState()
    await client.playAll()
    await client.pause()
    await client.seek(1.23456)
    const paused=await client.getState()
    await client.play()
    const resumed=await client.getState()
    await client.pause()
    await client.seek(100)
    const end=await client.getState()
    await client.setClip(3)
    const solo=await client.getState()
    await client.playAll()
    await client.restPose()
    const rest=await client.getState()
    client.destroy()
    return {initial,paused,resumed,end,solo,rest}
  })
  expect(report.initial).toMatchObject({clips:6,canPlayAll:true,playback:{clip:0,playing:false}})
  expect(report.paused.playback).toMatchObject({activeClips:[1,3,5],clip:3,time:1.23456,playing:false})
  expect(report.resumed.playback).toMatchObject({activeClips:[1,3,5],playing:true})
  expect(report.end.playback.time).toBe(3)
  for (const {playback} of [report.solo,report.rest]) {
    expect(playback).toMatchObject({clip:3,playing:false,time:0})
    expect(playback.activeClips).toBeUndefined()
  }
  expect(JSON.stringify(report)).not.toMatch(/Wrist|eyeLookUpLeft|takes\.glb/)
  expect(errors).toEqual([])
})

test('cross-origin fullscreen is checked only after the child opts in',async ({page})=>{
  await page.addInitScript(()=>{
    window.probes=0
    Object.defineProperty(document,'fullscreenEnabled',{get(){window.probes++;return true}})
  })
  const errors=await connect(page,true)
  const frame=page.frameLocator('iframe')
  await expect(frame.locator('[data-action=fullscreen]')).toBeVisible()
  expect(await frame.locator('main').evaluate(()=>window.probes)).toBe(1)
  await page.evaluate(()=>client.destroy())
  expect(errors).toEqual([])
})
