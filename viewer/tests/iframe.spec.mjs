// SPDX-License-Identifier: Apache-2.0
import { test, expect } from '@playwright/test'
import { panel } from './fixture.mjs'
import { animated } from './inspector-fixture.mjs'

async function connect(page,capabilities='') {
  await page.goto('/frame.html')
  if (capabilities) await page.route('**/frame.html',async route=>{
    const response = await route.fetch()
    const body = (await response.text()).replace('<main>','<main '+capabilities+'>')
    await route.fulfill({response,body})
  })
  await page.evaluate(async ()=>{
    const {connectFrame} = await import('./parent.js')
    const frame = document.createElement('iframe')
    document.querySelector('main').append(frame)
    window.target = frame.contentWindow
    window.unpack = encoded=>Uint8Array.from(atob(encoded),c=>c.charCodeAt(0)).buffer
    window.replies = []
    window.addEventListener('message',e=>{
      if (e.source===target && e.origin===location.origin) replies.push(e.data)
    })
    window.client = connectFrame(frame)
    await client.ready
  })
}

test('the default child ignores undeclared controls and extra load fields without consuming an ID',async ({page})=>{
  const assets = []
  page.on('request',req=>assets.push(new URL(req.url()).pathname))
  await connect(page)
  const result = await page.evaluate(async encoded=>{
    await client.load(unpack(encoded))
    const invalid = [
      {type:'kf:load',bytes:unpack(encoded),format:'glb'},
      {type:'kf:inspect',patch:{turntable:10}}, {type:'kf:morph',index:0,value:1},
      {type:'kf:mode',mode:'solid'}, {type:'kf:settings',json:'{}'},
      {type:'kf:play'}, {type:'kf:play-all'}, {type:'kf:state'},
    ]
    for (const data of invalid) target.postMessage({...data,v:1,id:2},location.origin)
    const bytes = unpack(encoded)
    const loading = client.load(bytes)
    const collision = await client.load(unpack(encoded)).then(()=>false,()=>true)
    await loading
    client.destroy()
    const closed = await client.load(unpack(encoded)).then(()=>false,()=>true)
    return {replies,collision,closed,detached:!bytes.byteLength}
  },panel().toString('base64'))
  expect(result).toEqual({replies:[
    {type:'kf:ready',v:1}, {type:'kf:loaded',v:1,id:1}, {type:'kf:loaded',v:1,id:2},
  ],collision:true,closed:true,detached:true})
  expect(assets.filter(path=>/\/(inspector|formats)\./.test(path))).toEqual([])
})

test('enabled controls round-trip state, reject extra fields and recover after errors',async ({page})=>{
  await connect(page,'data-controls data-settings data-inspector')
  const result = await page.evaluate(async encoded=>{
    await client.load(unpack(encoded))
    const bad = [
      {type:'kf:inspect',patch:{turntable:10,url:'x'}},
      {type:'kf:state',url:'x'}, {type:'kf:clip',index:'1'}, {type:'kf:part',visible:'true',index:0},
      {type:'kf:settings',json:{}}, {type:'kf:morph',index:0,value:NaN},
      {type:'kf:mode',mode:'solid',extra:true}, {type:'kf:play',index:0},
      {type:'kf:play-all',activeClips:[0,1]}, {type:'kf:clip',index:1.5}, {type:'kf:clip',index:-1},
      {type:'kf:seek',seconds:Infinity}, {type:'kf:seek',seconds:'0.25'}, {type:'kf:loop',loop:1},
      {type:'kf:direction',direction:'url'},{type:'kf:fov',fov:'45'},
    ]
    for (const data of bad) target.postMessage({...data,v:1,id:2},location.origin)
    await client.setMode('solid')
    await client.setDirection('front')
    await client.setFOV(40)
    await client.setInspection({checker:true})
    await client.setClip(1)
    await client.setSpeed(.5)
    await client.setLoop(true)
    await client.play()
    const playing = await client.getState()
    await client.pause()
    await client.seek(.75)
    const conflict = await client.playAll().then(()=>false,()=>true)
    const paused = await client.getState()
    await client.resetCamera()
    await client.restPose()
    await client.setMorph(0,.4)
    await client.resetMorphs()
    await client.setMorph(1,.75)
    const lamp = {azimuth:0,elevation:0,distance:5,intensity:20,size:5,color:'#ffffff',shadow:1}
    await client.importSettings(JSON.stringify({exposure:0,ambient:0,key:lamp,fill:lamp,rim:lamp}))
    const invalid = await client.importSettings('{}').then(()=>false,()=>true)
    await client.resetSettings()
    const outside = await client.setMorph(999,1).then(()=>false,()=>true)
    const final = await client.getState()
    return {playing,paused,final,invalid,outside,conflict,received:replies.slice(0,3)}
  },animated().toString('base64'))
  expect(result.received).toEqual([{type:'kf:ready',v:1},{type:'kf:loaded',v:1,id:1},{type:'kf:updated',v:1,id:2}])
  expect(result.playing).toMatchObject({mode:'solid',fov:40,clips:2,morphs:3,parts:1,inspection:{checker:true},
    playback:{clip:1,playing:true,speed:.5,loop:true}})
  expect(result.conflict).toBe(true)
  expect(result.paused).toMatchObject({canPlayAll:false,playback:{clip:1,time:.75,playing:false}})
  expect(result.final.playback).toMatchObject({time:0,playing:false})
  expect(result.final.fov).toBe('auto')
  expect(result.invalid && result.outside).toBe(true)
  expect(JSON.stringify(result)).not.toContain('mouthSmileLeft')
  const frame = page.frameLocator('iframe')
  await frame.getByRole('button',{name:'Inspect model'}).click()
  await frame.getByRole('tab',{name:'Shapes'}).click()
  await expect(frame.getByRole('spinbutton',{name:/mouthSmileLeft/})).toHaveValue('0.75')
  await page.evaluate(()=>client.destroy())
})

test('alternate formats require the explicit importer capability and local bytes',async ({page})=>{
  const requests = []
  page.on('request',req=>requests.push(req.url()))
  await connect(page,'data-formats data-controls')
  const report = await page.evaluate(async ()=>{
    const obj = new TextEncoder().encode('v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n')
    for (const format of ['OBJ','unknown','../model.obj']) {
      target.postMessage({type:'kf:load',v:1,id:1,format,bytes:obj.buffer},location.origin)
    }
    await client.load(obj.buffer,'obj')
    await client.setPartVisible(0,true)
    const state = await client.getState()
    client.destroy()
    return state
  })
  expect(report.parts).toBe(1)
  expect(requests.some(url=>url.endsWith('/formats.js'))).toBe(true)
  expect(requests.every(url=>new URL(url).origin===new URL(page.url()).origin)).toBe(true)
  await expect(page.frameLocator('iframe').locator('[data-ready]')).toBeVisible()
})

test('the client ignores replies from the wrong window, origin or request',async ({page})=>{
  await connect(page,'data-controls')
  const state = await page.evaluate(async encoded=>{
    await client.load(unpack(encoded))
    const request = client.getState()
    // Let send() assign the request ID before the browser delivers the real reply.
    await Promise.resolve()
    const event = (source,origin,data)=>window.dispatchEvent(new MessageEvent('message',{source,origin,data}))
    const rejected = {type:'kf:error',v:1,id:2}
    event(window,location.origin,rejected)
    event(target,'https://other.example',rejected)
    event(target,location.origin,{...rejected,id:1})
    event(target,location.origin,{...rejected,v:2})
    event(target,location.origin,{...rejected,reason:'unexpected'})
    event(target,location.origin,{type:'kf:status',v:1,id:2,state:{mode:'solid'}})
    const result = await request
    client.destroy()
    return result
  },panel().toString('base64'))
  expect(state).toMatchObject({mode:'textured',parts:1,morphs:0,clips:0})
})
