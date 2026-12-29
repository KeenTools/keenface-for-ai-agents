// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import {gzipSync} from 'node:zlib'
import {chromium,firefox,webkit,expect as assertions} from '@playwright/test'
import {interactionTimeout} from '../../tests/timing.mjs'
import {expressionStudy} from '../../model/expression.mjs'
import {panel} from '../../tests/fixture.mjs'
import {widget} from './build.mjs'

const expect = assertions.configure({timeout:interactionTimeout})
const host = 'https://host.example'
const alternate = 'https://chat.example:4242'
const ui = 'https://ui.example'
const service = 'https://mcp.example'
const ticket = 'a'.repeat(40)
const initialize = {
  protocolVersion:'2026-01-26',hostCapabilities:{},hostInfo:{name:'Fixture',version:'1'},hostContext:{},
}
const cancel = {method:'ui/notifications/tool-cancelled',params:{reason:'Stopped'}}
const teardown = {id:77,method:'ui/resource-teardown',params:{reason:'Closed'}}
const granted = {content:[],_meta:{ticket}}
const result = params => ({method:'ui/notifications/tool-result',params})
const portrait = Buffer.from(expressionStudy())
// A flat area with a known normal texel, a recessed border and two small
// symmetric parts. The viewer can identify portrait skin without host hints.
function normalProbe(tangents,fourMaps) {
  return panel({edit(j,p,w) {
    if (fourMaps) {
      j.materials[0].pbrMetallicRoughness.metallicFactor=0
      delete j.materials[0].extensions.KHR_materials_specular.specularColorTexture
    }
    const points = [], normals = [], uv = [], indices = []
    for (let y=0;y<=16;y++) for (let x=0;x<=16;x++) {
      const i = y*17+x
      points.push(x/8-1,y/8-1,(x===0 || x===16 || y===0 || y===16) ? -1 : 0)
      normals.push(0,0,1)
      uv.push(x/16,1-y/16)
      if (x<16 && y<16) indices.push(i,i+1,i+18,i,i+18,i+17)
    }
    const position = (values,min,max)=>w.accessor(new Float32Array(values),'VEC3',{min,max})
    p.attributes.POSITION = position(points,[-1,-1,-1],[1,1,0])
    p.attributes.NORMAL = w.accessor(new Float32Array(normals),'VEC3')
    p.attributes.TEXCOORD_0 = w.accessor(new Float32Array(uv),'VEC2')
    if (tangents) p.attributes.TANGENT = w.accessor(new Float32Array(Array(17*17).fill([1,0,0,-1]).flat()),'VEC4')
    p.indices = w.accessor(new Uint16Array(indices),'SCALAR',{},true)
    for (const x of [-.25,.25]) {
      const POSITION = position([x-.0625,.125,.125,x+.0625,.125,.125,x,.25,.25],
        [x-.0625,.125,.125],[x+.0625,.25,.25])
      j.meshes[0].primitives.push({attributes:{POSITION}})
    }
  }})
}
const inspected = (await widget({inspector:true,stream:true})).replaceAll('__KF_ORIGIN__',service)
const compact = await widget({stream:true,hostOrigin:alternate,serviceOrigin:service})
await assert.rejects(widget({chunks:true,stream:true}),/one preview transport/)
await assert.rejects(widget({serviceOrigin:service}),/Only the stream/)
for (const serviceOrigin of ['http://host.example',service+'/',service+'?path',service+'/route','https://*.example'])
  await assert.rejects(widget({stream:true,serviceOrigin}),/exact HTTPS service origin/)
for (const html of [inspected,compact]) {
  assert.equal(html.includes('Search blendshapes'),html===inspected)
  assert.ok(html.includes('connect-src '+service+';') && !html.includes('unsafe-inline'))
  assert.ok(html.includes(html===compact ? alternate : host))
}

// Only fixture origins go through the browser. All responses are fulfilled
// locally, including the CORS preflight for the model request.
async function check(browser,name,options={}) {
  const {early,init,invalid,deny,hold,limit,late,plain,display,touch} = options
  const origin = plain ? alternate : host
  const page = await browser.newPage({serviceWorkers:'block',hasTouch:!!touch,
    reducedMotion:touch ? 'reduce' : 'no-preference'})
  page.setDefaultTimeout(interactionTimeout)
  const faults = [], calls = []
  page.on('pageerror',error=>faults.push(error.name))
  const release = Promise.withResolvers()
  const frame = page.frameLocator('iframe')
  const main = frame.locator('main')
  const send = message => page.evaluate(({message,ui})=>{
    frames[0].postMessage({jsonrpc:'2.0',...message},ui)
  },{message,ui})
  const ack = id => page.waitForFunction(id=>messages.some(m=>m.id===id && m.result),id)
  try {
    if (late || display || early==='timeout' || hold==='timeout') await page.clock.install()
    if (options.compressed) await page.addInitScript(length=>{
      // A CDN can hide Content-Encoding through CORS while exposing the
      // compressed length and a decompressed ReadableStream.
      const request = window.fetch
      window.fetch = async (...args)=>{
        const response = await request(...args)
        const headers = new Headers(response.headers)
        headers.set('content-length',String(length))
        return new Response(response.body,{headers})
      }
    },gzipSync(portrait).length)
    if (limit) await page.addInitScript(limit=>{
      // Reuse a single block. Exercise the decoded limit without allocating
      // a 96 MiB fixture or depending on a browser's header normalization.
      const request = window.fetch
      window.fetch = async (...args)=>{
        const response = await request(...args)
        const headers = new Headers(response.headers)
        headers.delete('content-length')
        if (limit==='header') headers.set('content-length',String(96*1024**2+4))
        const block = new Uint8Array(1024**2)
        window.reads = 0
        return new Response(new ReadableStream({
          pull(controller) {
            if (++window.reads>97) return controller.error(Error())
            controller.enqueue(block)
          },
        },{highWaterMark:0}),{headers})
      }
    },limit)
    await page.route('**/*',async route=>{
      const req = route.request()
      if (req.url()===origin+'/') return route.fulfill({contentType:'text/html',body:`
        <script>
          window.messages=[]
          onmessage=e=>{
            if (e.source===frames[0] && e.origin==='${ui}') messages.push(e.data)
          }
        </script>
        <iframe width="360" height="440" sandbox="allow-scripts allow-same-origin" src="${ui}/"></iframe>
        <div style="height:100vh"></div>`})
      if (req.url()===ui+'/') return route.fulfill({contentType:'text/html',body:plain ? compact : inspected})
      if (req.url()!==service+'/mcp/viewer') {
        faults.push('Unexpected request')
        return route.abort()
      }
      const headers = {'Access-Control-Allow-Origin':ui,'Access-Control-Allow-Headers':'Authorization',
        'Access-Control-Allow-Methods':'POST'}
      if (req.method()==='OPTIONS') return route.fulfill({status:204,headers})
      calls.push([req.method(),req.headers().authorization,req.headers().referer,req.headers().cookie])
      if (hold) await release.promise
      if (deny) return route.fulfill({status:403,headers})
      return route.fulfill({contentType:'model/gltf-binary',headers,body:plain ? normalProbe(options.tangents,touch) : portrait})
    })
    await page.goto(origin+'/')
    await page.waitForFunction(()=>messages[0]?.method==='ui/initialize')
    const rpc = await page.evaluate(()=>messages[0])
    assert.equal(rpc.jsonrpc,'2.0')
    assert.equal(rpc.params.protocolVersion,initialize.protocolVersion)
    assert.deepEqual(rpc.params.appCapabilities.availableDisplayModes,['inline','fullscreen'])
    if (early==='cancel') await send(cancel)
    if (early==='teardown') await send(teardown)
    if (early==='timeout') await page.clock.fastForward(15_001)
    if (late) {
      // The origin and the source window must both match, even during init.
      await main.evaluate((_,{id,origin})=>{
        const data = {jsonrpc:'2.0',id,error:{code:-32000,message:'Wrong peer'}}
        for (const [source,address] of [[parent,'https://other.example'],[parent,'null'],[window,origin]]) {
          const event = new MessageEvent('message',{origin:address,data})
          window.dispatchEvent(Object.defineProperty(event,'source',{value:source}))
        }
      },{id:rpc.id,origin})
      await send({id:'unrelated',result:initialize})
      await send(result(granted))
    }
    const hostContext = {containerDimensions:plain ? {height:440} : {maxHeight:390}}
    if (options.tool) hostContext.toolInfo={tool:{name:options.tool,inputSchema:{type:'object'}}}
    if (display) Object.assign(hostContext,{displayMode:'inline',availableDisplayModes:['inline','fullscreen']})
    await send({id:rpc.id,result:{...initialize,hostContext,...init}})
    if (!early && !init) {
      await page.waitForFunction(()=>messages.some(m=>m.method==='ui/notifications/initialized'))
      const args = options.args ?? {head_id:'test'}
      if (!options.legacy) await send({method:'ui/notifications/tool-input',params:{arguments:args}})
      if (late) {
        await main.evaluate((_,cancel)=>{
          const data = {jsonrpc:'2.0',...cancel}
          const event = new MessageEvent('message',{origin:'https://other.example',data})
          window.dispatchEvent(Object.defineProperty(event,'source',{value:parent}))
          window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true}))
          window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}))
        },cancel)
        await send({...result(granted),id:'request'})
        await send({...teardown,id:'invalid',params:[]})
        await send({method:'ping',id:'check'})
        await ack('check')
        const errors = await page.evaluate(()=>messages.filter(m=>m.error).map(m=>m.error.code))
        assert.deepEqual(errors,[-32601,-32602])
        await page.clock.fastForward(95_000)
        await expect(frame.getByRole('status')).toHaveText(/Still waiting/)
        assert.equal(calls.length,0)
      }
    }
    const ready = {headId:'test',interactive:true,poster:'inline',downloads:{unlocked:true},
      status:{state:'ready',downloadsUnlocked:true}}
    if (options.retry) ready.retryOf='failed'
    // A direct show_head result only names the selection. A build card
    // includes the status and download decision. Older hosts omit both.
    const selected = {...granted,structuredContent:plain ? {headId:'test'} : ready}
    await send(result(invalid ?? (options.legacy ? granted : selected)))
    if (hold) {
      await expect.poll(()=>calls.length).toBe(1)
      if (hold==='cancel') await send(cancel)
      else if (hold==='teardown') await send(teardown)
      else await page.clock.fastForward(90_001)
    }
    const disposed = early==='teardown' || hold==='teardown'
    let context
    if (disposed) await ack(teardown.id)
    else if (early || init || invalid || deny || hold || limit) {
      await expect(frame.getByRole('alert')).toHaveText(/3D view unavailable/)
      if (limit) assert.equal(await main.evaluate(()=>window.reads),limit==='header' ? 0 : 97)
    } else {
      await expect(frame.locator('[data-ready]')).toBeVisible({timeout:Math.max(15_000,interactionTimeout)})
      await expect(frame.getByRole('button',{name:'Inspect model'})).toHaveCount(plain ? 0 : 1)
      const canvas = frame.locator('.kf-canvas')
      context = await canvas.evaluateHandle(node=>node.getContext('webgl2'))
      if (touch) {
        // Shrinking a regular card keeps its touch buttons at 44px down to
        // 248px. Check the drawn silhouette throughout a full turn.
        await page.locator('iframe').evaluate(el=>{ el.width=248 })
        await expect(canvas).toHaveCSS('width','248px')
        const gap = await canvas.evaluate(async node=>{
          const gl = node.getContext('webgl2')
          await new Promise(requestAnimationFrame)
          const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight
          const rail = document.querySelector('.kf-rail').getBoundingClientRect().left
          const pixel = new Uint8Array(w*h*4)
          let right = -1
          for (let i=0;i<30;i++) {
            node.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true,cancelable:true}))
            await new Promise(requestAnimationFrame)
            gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,pixel)
            for (let j=0;j<w*h;j++) if (pixel[4*j+3]>25) right = Math.max(right,j%w)
          }
          if (right<0 || gl.getError()) throw Error('No valid portrait pixels')
          return rail-node.getBoundingClientRect().left-(right+1)*node.clientWidth/w
        })
        assert.ok(gap>0,'Portrait should clear the shading rail, gap '+gap)
        await page.locator('iframe').evaluate(el=>{ el.width=320 })
        await expect(canvas).toHaveCSS('width','320px')
        await canvas.press('Home')
      }
      if (plain && !display) {
        const green = await canvas.evaluate(async node=>{
          const gl = node.getContext('webgl2')
          document.querySelector('[data-mode=normal]').click()
          await new Promise(requestAnimationFrame)
          const pixel = new Uint8Array(4)
          gl.readPixels(gl.drawingBufferWidth>>1,gl.drawingBufferHeight>>1,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel)
          if (gl.getError()) throw Error('WebGL error')
          return pixel[1]
        })
        assert.ok(Math.abs(green-(options.tangents ? 55 : 200))<3,'Unexpected normal Y: '+green)
      }
      await canvas.press('ArrowRight')
      await frame.getByRole('button',{name:'Wireframe'}).click()
      await expect(frame.locator('[data-mode=wireframe]')).toHaveAttribute('aria-pressed','true')
      await main.evaluate(()=>{
        window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true}))
        window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}))
      })
      assert.equal(await context.evaluate(gl=>gl.isContextLost()),false)
      await expect(canvas).toHaveCount(1)
      const sizes = await page.evaluate(()=>messages.filter(m=>m.method==='ui/notifications/size-changed'))
      assert.deepEqual(sizes.map(m=>m.params.height),plain ? [] : [390])
      const expand = frame.locator('[data-action=fullscreen]')
      if (!display) await expect(expand).toBeHidden()
      if (display) {
        const change = params=>send({method:'ui/notifications/host-context-changed',params})
        const next = async (index,mode)=>{
          await page.waitForFunction(i=>messages.filter(m=>m.method==='ui/request-display-mode').length>i,index)
          const requests = await page.evaluate(()=>messages.filter(m=>m.method==='ui/request-display-mode'))
          assert.equal(requests.length,index+1)
          assert.deepEqual(requests[index].params,{mode})
          return requests[index].id
        }
        await expand.click()
        const first = await next(0,'fullscreen')
        await send({id:'unrelated',result:{mode:'fullscreen'}})
        await expect(expand).toBeDisabled()
        await send({id:first,error:{code:-32000,message:'Unavailable'}})
        await expect(expand).toBeEnabled()
        await expect(expand).toHaveAccessibleName('Enter fullscreen')
        await canvas.press('f')
        const second = await next(1,'fullscreen')
        await change({displayMode:'inline',safeAreaInsets:{top:0,left:0,right:0,bottom:0}})
        await expect(expand).toBeDisabled()
        await send({id:second,result:{mode:'fullscreen'}})
        await expect(expand).toHaveAccessibleName('Exit fullscreen')
        await page.locator('iframe').evaluate(el=>{ el.width=680; el.height=560 })
        await change({safeAreaInsets:{top:22,left:4,bottom:13,right:0}})
        await expect(canvas).toHaveCSS('height','525px')
        await expand.click()
        const third = await next(2,'inline')
        await change({displayMode:'inline',containerDimensions:{height:440},safeAreaInsets:null})
        await send({id:third,result:{mode:'fullscreen'}})
        await expect(canvas).toHaveCSS('height','560px')
        await expect(expand).toHaveAccessibleName('Enter fullscreen')
        await expand.click()
        await next(3,'fullscreen')
        await page.clock.fastForward(8001)
        await expect(expand).toBeEnabled()
        await change({availableDisplayModes:['inline']})
        await expect(expand).toBeHidden()
        await expect(frame.locator('[data-mode=wireframe]')).toHaveAttribute('aria-pressed','true')
        assert.equal(await context.evaluate(gl=>gl.canvas===document.querySelector('.kf-canvas')),true)
      }
      if (touch) {
        await expect(frame.locator('.kf-rail button:visible')).toHaveCount(7)
        const roughness = frame.locator('[data-mode=roughness]')
        await roughness.tap()
        await expect(roughness).toHaveAttribute('aria-pressed','true')
        const steps = frame.getByRole('group',{name:'Rotate and zoom'})
        await expect(steps).toHaveCount(0)
        const old = await canvas.boundingBox()
        const cancelGesture = async pointerType=>canvas.evaluate((canvas,pointerType)=>{
          for (const type of ['pointerdown','pointercancel'])
            canvas.dispatchEvent(new PointerEvent(type,{pointerId:91,pointerType,buttons:1}))
        },pointerType)
        await cancelGesture('mouse')
        await expect(steps).toHaveCount(0)
        await cancelGesture('touch')
        await expect(steps).toBeVisible()
        assert.deepEqual(await canvas.boundingBox(),old)
        await expect(steps.getByRole('button')).toHaveCount(7)
        assert.ok(await steps.getByRole('button').evaluateAll(buttons=>
          buttons.every(b=>b.getBoundingClientRect().width>=32)))
        // Exclude all controls and their focus/hover states from the pixels.
        const capture = ()=>page.screenshot({clip:{
          x:old.x+8,y:old.y+8,width:old.width-88,height:old.height-96,
        }})
        const before = await capture()
        await steps.getByRole('button',{name:'Rotate right'}).tap()
        await expect.poll(async ()=>before.equals(await capture())).toBe(false)
        const rotated = await capture()
        await steps.getByRole('button',{name:'Zoom in'}).tap()
        await expect.poll(async ()=>rotated.equals(await capture())).toBe(false)
        await steps.getByRole('button',{name:'Close rotation controls'}).tap()
        await expect(steps).toBeHidden()
        await cancelGesture('pen')
        await expect(steps).toBeVisible()
        await canvas.press('Escape')
        await expect(steps).toBeHidden()
      }
      if (touch && browser.browserType().name()==='chromium') {
        const cdp = await page.context().newCDPSession(page)
        const swipe = async (x,y)=>{
          const sendTouch = (type,dy)=>cdp.send('Input.dispatchTouchEvent',{
            type,touchPoints:dy===undefined ? [] : [{id:1,x,y:y-dy}],
          })
          await sendTouch('touchStart',0)
          for (let i=1;i<=5;i++) await sendTouch('touchMove',i*16)
          await sendTouch('touchEnd')
        }
        const bounds = await canvas.boundingBox()
        await swipe(bounds.x+120,bounds.y+210)
        assert.equal(await page.evaluate(()=>scrollY),0)
        const edge = frame.locator('.kf-scroll')
        await expect(edge).toHaveCSS('touch-action','pan-y')
        await swipe(bounds.x+bounds.width-6,bounds.y+205)
        await expect.poll(()=>page.evaluate(()=>scrollY)).toBeGreaterThan(10)
      }
    }
    // A duplicate or late grant cannot revive disposed, cancelled or denied work.
    await send(result(granted))
    if (!disposed) await send(teardown)
    await ack(teardown.id)
    release.resolve()
    if (context) await expect.poll(()=>context.evaluate(gl=>gl.isContextLost())).toBe(true)
    await expect(main).toBeEmpty()
    const sent = await page.evaluate(()=>messages)
    assert.equal(sent.filter(m=>m.method==='ui/notifications/initialized').length,early || init ? 0 : 1)
    assert.equal(sent.some(m=>JSON.stringify(m).includes(ticket)),false)
    assert.deepEqual(calls,early || init || invalid ? [] : [['POST','Bearer '+ticket,undefined,undefined]])
    assert.deepEqual(faults,[])
    console.log('PASS stream',name)
  } catch (error) {
    console.error('FAIL stream',name,faults)
    throw error
  } finally {
    release.resolve()
    await page.close()
  }
}

for (const name of (process.env.KFV_BROWSERS ?? 'chromium').split(',')) {
  const engines = {chromium,firefox,webkit}
  assert.ok(Object.hasOwn(engines,name),'Unknown browser '+name)
  const browser = await engines[name].launch({channel:name==='chromium' ? process.env.KFV_CHANNEL ?? 'chromium' : undefined})
  console.log(name,browser.version())
  try {
    await check(browser,'late result and restored page',{late:true})
    await check(browser,'ticket without explicit input on a legacy host',{plain:true,legacy:true})
    await check(browser,'custom host, derivative normals',{plain:true})
    await check(browser,'custom host, authored tangents',{plain:true,tangents:true})
    await check(browser,'compressed transfer with a different decoded length',{compressed:true})
    await check(browser,'a retry can produce a different head',{
      retry:true,args:{head_id:'failed',expected_build_kind:'preview'},
    })
    await check(browser,'a named retry can use just the failed head ID',{
      tool:'retry_failed_head',args:{head_id:'failed'},retry:true,
    })
    await check(browser,'a retry must refer to the selected failure',{
      tool:'retry_failed_head',args:{head_id:'failed',switch_to_reference_mode:true},
      invalid:{...granted,structuredContent:{headId:'test',retryOf:'another'}},
    })
    await check(browser,'show_head still checks the selection with extra arguments',{
      tool:'show_head',args:{head_id:'test',expected_build_kind:'preview'},
      invalid:{...granted,structuredContent:{headId:'other',retryOf:'test'}},
    })
    await check(browser,'host-owned fullscreen, safe areas and late replies',{plain:true,display:true})
    await check(browser,'orbit, zoom and four direct maps on touch screens',{touch:true,plain:true})
    for (const early of ['cancel','teardown','timeout']) await check(browser,early+' during init',{early})
    for (const hold of ['cancel','teardown','timeout']) await check(browser,hold+' during transfer',{hold})
    await check(browser,'wrong protocol',{init:{protocolVersion:'2099-12-31'}})
    await check(browser,'malformed host',{init:{hostInfo:[]}})
    await check(browser,'missing host context',{init:{hostContext:undefined}})
    await check(browser,'access denied',{deny:true})
    for (const limit of ['header','stream']) await check(browser,'oversize '+limit,{limit})
    for (const [label,invalid] of Object.entries({
      'missing grant':{content:[]},
      'invalid ticket':{content:[],_meta:{ticket:'x'}},
      'malformed result':{_meta:{ticket}},
      'tool error':{...granted,isError:true},
      'visible ticket':{content:[],structuredContent:{ticket}},
      'duplicated ticket':{...granted,structuredContent:{headId:'test',ticket}},
      'ticket in text':{...granted,content:[{type:'text',text:ticket}]},
      'missing selection':granted,
      'unnamed selection':{...granted,structuredContent:{interactive:true}},
      'different selection':{...granted,structuredContent:{headId:'other',interactive:true}},
      'picture only':{...granted,structuredContent:{headId:'test',poster:'inline'}},
      'non-interactive':{...granted,structuredContent:{headId:'test',interactive:false}},
      'locked':{...granted,structuredContent:{headId:'test',downloads:{unlocked:false}}},
      'conflicting grant':{...granted,structuredContent:{headId:'test',interactive:true,downloadsUnlocked:false}},
      'access gate':{...granted,structuredContent:{headId:'test',gate:{kind:'downloads_locked'}}},
      'structured error':{...granted,structuredContent:{headId:'test',error:{code:'unavailable'}}},
      'locked status':{...granted,structuredContent:{headId:'test',status:{state:'ready',downloadsUnlocked:false}}},
      'unfinished':{...granted,structuredContent:{headId:'test',status:{state:'building',downloadsUnlocked:true}}},
    })) await check(browser,label,{invalid})
  } finally { await browser.close() }
}
