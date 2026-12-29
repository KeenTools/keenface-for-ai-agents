// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { chromium, firefox, webkit, expect as assertions } from '@playwright/test'
import { interactionTimeout } from '../../tests/timing.mjs'
import { orbit35 } from '../../model/orbit.mjs'
import { expressionStudy } from '../../model/expression.mjs'
import { glb } from '../../model/pack.mjs'
import { panel } from '../../tests/fixture.mjs'
import { animated } from '../../tests/inspector-fixture.mjs'
import { clips } from '../../tests/multi-clip-fixture.mjs'
import { bundle } from '../../scripts/bundle.mjs'
import { notices } from '../../scripts/licenses.mjs'
import { widget } from './build.mjs'
import { chunks, decode } from './preview.js'

const expect = assertions.configure({timeout:interactionTimeout})
// Test the complete artifact in memory so this run never changes a user's dist.
const html = await widget()
const withInspector = await widget({inspector:true})
const alternate = 'https://chat.example:4242'
const large = await widget({chunks:true})
const largeInspector = await widget({chunks:true,inspector:true,hostOrigin:alternate})
for (const hostOrigin of ['http://host.example','https://host.example/','https://host.example:443',
  'https://host.example/path','https://host.example?user','https://host.example#grant',
  'https://user@host.example','https://*.example','*','null','',null]) {
  await assert.rejects(widget({hostOrigin}),/exact HTTPS/)
}
const host = await bundle('test-host', fileURLToPath(new URL('host.js', import.meta.url)))
const model = orbit35().toString('base64')
const portrait = expressionStudy().toString('base64')
// Use RGB for the decoder gate. WebKit can take the straight-alpha PNG
// fallback for every Orbit texture and never request a native bitmap.
const rgb = panel({rgb:true}).toString('base64')

// Put the actual geometry and animation in the last range. Make the large,
// zero-filled gap in the fixture host, outside Playwright's JSON transport.
const size = 3 * 1024 ** 2
function padded(file,gap) {
  const jsonEnd = 20 + file.readUInt32LE(12)
  const json = JSON.parse(file.toString('utf8',20,jsonEnd))
  const data = file.subarray(jsonEnd+8)
  for (const view of json.bufferViews) view.byteOffset = (view.byteOffset ?? 0) + gap
  json.buffers[0].byteLength += gap
  const head = glb(json,Buffer.alloc(0))
  head.writeUInt32LE(head.length+gap+data.length,8)
  head.writeUInt32LE(gap+data.length,head.length-8)
  return {header:head.toString('base64'),gap,data:data.toString('base64')}
}
const big = padded(panel({rgb:true}),size)
const bigger = padded(animated(),2*size)
const grant = {selection:'A'.repeat(16),snapshot:'B'.repeat(16),total:96*1024**2}
assert.equal(chunks(grant).request().arguments.length,size)
for (const total of [0,-4,24,28.5,31,grant.total+4,'128',null]) assert.throws(()=>chunks({...grant,total}))
for (const text of ['A','AA','AAA','AA  ','AB==','AAB=','-__=','////\n','A'.repeat(4*1024**2+4)]) {
  assert.throws(()=>decode(text))
}
const signature = 'content-type header is missing from object'
async function checkBanner(target,code) {
  const banner = '/*!\n' + await notices(target) + '*/\n'
  assert.ok(code.startsWith(banner) && code.indexOf(banner,1) < 0, target + ' license banner')
}
await checkBanner('test-host',host)
assert.ok(host.includes(signature) && host.includes('Douglas Christopher Wilson') &&
  host.includes('MIT Licensed') && host.includes('content-type 1.0.5'))
for (const [source,inspected,chunked] of [[html,false,false],[withInspector,true,false],
  [large,false,true],[largeInspector,true,true]]) {
  const script = source.match(/<script>([\s\S]*?)<\/script>/)[1]
  const style = source.match(/<style>([\s\S]*?)<\/style>/)[1]
  await checkBanner('mcp',script)
  assert.ok(!source.includes(signature) && !source.includes('@modelcontextprotocol/'))
  assert.doesNotMatch(source,/FBXLoader|USDLoader|formats\.js|media\.js/)
  assert.equal(script.includes('Search blendshapes'),inspected)
  assert.equal(script.includes('read_glb_preview_chunk'),chunked)
  assert.equal(script.includes('read_glb_preview"'),!chunked)
  assert.equal(script.includes(alternate),source===largeInspector)
  assert.equal(style.includes('.kf-inspector'),inspected)
  for (const [type, text] of [['script',script],['style',style]]) {
    const hash = createHash('sha256').update(text).digest('base64')
    assert.ok(source.includes(type + "-src 'sha256-" + hash + "'"))
  }
  assert.ok(source.includes("connect-src 'none'") && !source.includes('unsafe-inline'))
}
console.log('PASS four widget builds, host pinning, range limits, separate host notices, SDK isolation and CSP hashes')

const hostURL = 'https://host.example/'
const widgetURL = 'https://viewer.example/widget'
const handshake = ['ui/initialize','ui/notifications/initialized']

async function rejectedMessages(page, main, initId) {
  // Simulate each independent trust failure, including a different frame on
  // the correct origin. Send a well-formed result before even finishing init.
  await main.evaluate((_, id) => {
    const emit = window.injectMessage
    const error = { id, error:{code:-32000, message:'Untrusted'} }
    emit(error, window)
    emit(error, parent, 'https://other.example')
    emit(error, parent, 'null')
    emit({ ...error, jsonrpc:'1.0' })
    emit({ ...error, id:'unrelated' })
    emit({ method:'ui/notifications/tool-result', params:{ content:[], _meta:{ selection:'a'.repeat(32) } } })
    emit({ method:'ui/notifications/tool-cancelled', params:{} }, window)
  }, initId)
  await page.evaluate(() => {
    const source = document.querySelector('iframe').contentWindow
    const data = { jsonrpc:'2.0',id:'fake',method:'tools/call',params:{name:'read_glb_preview'} }
    window.injectMessage(data,window,'https://viewer.example')
    window.injectMessage(data,source,'https://other.example')
    example.release()
  })
  await page.waitForFunction(() => example.state.initialized)
  await main.evaluate(() => {
    const emit = window.injectMessage
    const result = { method:'ui/notifications/tool-result', params:{ content:[], _meta:{selection:'b'.repeat(32)} } }
    emit(result, window)
    emit(result, parent, 'https://other.example')
    emit({ ...result, jsonrpc:'1.0' })
    emit({ id:'probe', method:'resources/read', params:{uri:'https://other.example/'} })
  })
  await page.waitForFunction(() => example.state.rejected === -32601)
  assert.equal(await page.evaluate(() => example.state.reads), 0)
}

async function scenario(browser, name, options, reads, payload = '') {
  const inspect = name==='inspector' || name==='portrait' || name==='play all' || name==='chunked inspector'
  const origin = inspect && options.chunks ? alternate : new URL(hostURL).origin
  const widgetSource = options.chunks ? (inspect ? largeInspector : large) : (inspect ? withInspector : html)
  // Firefox rejects offline navigation before a Playwright route can
  // fulfill it. Intercept every URL before opening either document, then
  // set the context offline as soon as the widget has sent its first RPC.
  const delayedOffline = browser.browserType() === firefox
  const page = await browser.newPage({ offline:!delayedOffline, serviceWorkers:'block' })
  page.setDefaultTimeout(interactionTimeout)
  const faults = []
  page.on('pageerror', () => faults.push('page error'))
  page.on('console', msg => { if (msg.type() === 'error') faults.push('console error') })
  try {
    if (name.startsWith('timeout')) await page.clock.install()
    if (options.fallback) await page.addInitScript(() => {
      Object.defineProperty(Uint8Array,'fromBase64',{value:undefined})
      Object.defineProperty(Uint8Array.prototype,'toBase64',{value:undefined})
    })
    if (name === 'guarded') await page.addInitScript(() => {
      // Firefox won't accept a cross-origin WindowProxy in MessageEventInit.
      // Define the simulated source on this event only. Real bridge traffic
      // still travels through postMessage in both directions.
      window.injectMessage = (data,source=parent,origin='https://host.example') => {
        const event = new MessageEvent('message',{origin,data:{jsonrpc:'2.0',...data}})
        window.dispatchEvent(Object.defineProperty(event,'source',{value:source}))
      }
    })
    if (options.pauseDecode) await page.addInitScript(() => {
      const decode = window.createImageBitmap
      const gate = new Promise(resolve => { window.resumeDecode = resolve })
      window.createImageBitmap = async (...args) => {
        const bitmap = await decode(...args)
        if (bitmap.width > 2) {
          window.delayedBitmap = bitmap
          await gate
        }
        return bitmap
      }
    })
    // Fulfill two reserved documents locally. No server, HTTP requests,
    // account or live MCP data are needed, even for failure cases.
    await page.context().route('**/*', route => {
      const url = route.request().url()
      if (url === origin+'/') return route.fulfill({ contentType:'text/html',
        body:'<iframe title="Viewer" width="'+(inspect?320:740)+'" height="440" sandbox="allow-scripts allow-same-origin" referrerpolicy="no-referrer"></iframe>' })
      if (url === widgetURL) return route.fulfill({ contentType:'text/html', body:widgetSource,
        headers:{ 'Content-Security-Policy':'frame-ancestors '+origin } })
      faults.push('unexpected request')
      return route.abort()
    })
    await page.goto(origin+'/')
    await page.addScriptTag({ content:host })
    await page.evaluate(([input,options]) => {
      const bytes = text => Uint8Array.from(atob(text),c=>c.charCodeAt(0))
      const file = typeof input === 'string' ? input : new File([
        bytes(input.header),new Uint8Array(input.gap),bytes(input.data),
      ],'test.glb',{type:'model/gltf-binary'})
      return startExample(file,options)
    }, [payload,options])
    if (delayedOffline) {
      await page.waitForFunction(() => example.state.initialize !== undefined)
      await page.context().setOffline(true)
    }
    const child = page.frameLocator('iframe')
    const main = child.locator('main')
    const state = () => page.evaluate(() => example.state)
    const wait = step => page.waitForFunction(key => example.state.waiting === key, step)
    const early = name.endsWith('during init')
    const noInit = options.protocol || options.error === 'initialize' || name === 'timeout init' || early
    if (options.hold === 'initialize') await wait('initialize')
    if (name === 'guarded') await rejectedMessages(page, main, (await state()).initialize)
    if (!noInit) {
      await page.waitForFunction(() => example.state.initialized)
      if (name === 'cancel') await page.evaluate(() => example.cancel())
      else if (!options.unsupported && name !== 'timeout selection') {
        await page.evaluate(() => example.grant())
      }
    }
    if (options.hold === 'read') await wait('read')
    if (options.hold === 'read' && options.atRead > 1) {
      await expect(child.getByRole('status')).toHaveText(/^Reading model… \d+%$/)
    }
    const context = () => main.evaluateHandle(el => el.querySelector('.kf-canvas').getContext('webgl2'))
    let gl
    if (options.pauseDecode) {
      await page.frame({url:widgetURL}).waitForFunction(() => window.delayedBitmap)
      gl = await context()
    }
    if (name.startsWith('cancel during')) await page.evaluate(() => example.cancel())
    if (name.startsWith('timeout')) await page.clock.fastForward(options.chunks && options.pauseDecode ? 30_001 : 10_001)
    if (name === 'valid' || name === 'guarded' || name === 'pagehide' || name === 'chunked' || inspect) {
      await expect(child.locator('[data-ready]')).toBeVisible()
      await expect(child.getByRole('button',{name:'Open GLB'})).toHaveCount(0)
      await expect(child.locator('[data-action=fullscreen]')).toBeHidden()
      await child.locator('.kf-canvas').press('f')
      await expect(child.getByRole('alert')).toHaveCount(0)
      await child.getByRole('button',{name:'Wireframe'}).click()
      await expect(child.locator('[data-mode=wireframe]')).toHaveAttribute('aria-pressed','true')
      const inspector = child.getByRole('button',{name:'Inspect model'})
      if (inspect) {
        await child.locator('[data-mode=textured]').click()
        await inspector.click()
        const section = child.getByRole('combobox',{name:'Inspector section',exact:true})
        if (name==='play all') {
          await section.selectOption('clips')
          const playAll = child.getByRole('button',{name:'Play all',exact:true})
          await playAll.click()
          await child.getByRole('button',{name:'Pause all',exact:true}).click()
          const seconds = child.getByRole('spinbutton',{name:'Time in seconds'})
          await seconds.fill('1.23456')
          await seconds.press('Enter')
          await expect(seconds).toHaveValue('1.23456')
          await expect(child.locator('[data-ki=together] li')).toHaveText(['Arm','Wrist','Pedal'])
          await playAll.click()
          await expect(child.getByRole('button',{name:'Pause all',exact:true})).toBeVisible()
        } else {
          await section.selectOption('morphs')
          await child.getByRole('searchbox',{name:'Search blendshapes'}).fill('Mouth Smile')
          await child.getByRole('slider',{name:'mouthSmileLeft'}).press('End')
          const value = child.getByRole('spinbutton',{name:'mouthSmileLeft value'})
          await expect(value).toHaveValue('1')
          await child.getByRole('button',{name:'Reset all blendshapes'}).click()
          await expect(value).toHaveValue('0')
          await section.selectOption('clips')
          if (name==='portrait') await expect(child.locator('[data-ki=clip] option:enabled')).toHaveText('A passing smile')
          await expect(child.locator('[data-ki=play-all]')).toBeHidden()
          await child.getByRole('button',{name:'Play',exact:true}).click()
          await expect(child.getByRole('button',{name:'Pause',exact:true})).toBeVisible()
        }
        // Keep playback running to exercise teardown with a pending frame.
      } else await expect(inspector).toHaveCount(0)
      gl = await context()
      assert.equal(await gl.evaluate(context => context.isContextLost()), false)
      // Duplicate notifications must never start another transfer.
      await page.evaluate(() => example.grant())
    } else if (!name.startsWith('teardown during')) {
      await expect(child.getByRole('alert')).toHaveText('Preview unavailable. Open the original GLB locally.')
    }
    if (name === 'valid') {
      await main.evaluate(() => {
        window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true}))
        window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}))
      })
      await expect(child.locator('canvas.kf-canvas')).toHaveCount(1)
      assert.equal(await gl.evaluate(context => context.isContextLost()),false)
    }
    if (name === 'pagehide') await main.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide')))
    else if (!noInit || early) assert.deepEqual(await page.evaluate(() => example.teardown()), {})
    if (options.hold && name !== 'guarded') {
      await page.evaluate(() => example.release())
      await main.evaluate(() => new Promise(requestAnimationFrame))
    }
    if (options.pauseDecode) {
      await main.evaluate(() => window.resumeDecode())
      await expect.poll(() => main.evaluate(() => window.delayedBitmap.width)).toBe(0)
    }
    if (gl) await expect.poll(() => gl.evaluate(context => context.isContextLost())).toBe(true)
    await expect(child.locator('canvas')).toHaveCount(0)
    if (!noInit || early) await expect(main).toBeEmpty()
    const actual = await state()
    assert.equal(actual.protocol, '2026-01-26')
    assert.deepEqual(actual.capabilities, {})
    assert.equal(actual.initialized, noInit ? 0 : 1)
    assert.equal(actual.reads, reads)
    assert.deepEqual(actual.methods, noInit ? ['ui/initialize'] : [...handshake,...Array(reads).fill('tools/call')])
    await page.evaluate(() => example.close())
    assert.deepEqual(faults, [])
    console.log('PASS',name)
  } catch (error) {
    console.error('FAIL',name,faults)
    throw error
  } finally { await page.close() }
}

for (const name of (process.env.KFV_BROWSERS ?? 'chromium').split(',')) {
  const engines = { chromium, firefox, webkit }
  assert.ok(Object.hasOwn(engines,name), 'Unknown browser ' + name)
  const browser = await engines[name].launch({
    channel:name === 'chromium' ? process.env.KFV_CHANNEL ?? 'chromium' : undefined,
  })
  console.log(name, browser.version())
  const check = (...args) => scenario(browser,...args)
  try {
    await check('valid',{},1,model)
    await check('inspector',{},1,animated().toString('base64'))
    await check('play all',{},1,clips().toString('base64'))
    await check('portrait',{},1,portrait)
    await check('guarded',{hold:'initialize'},1,model)
    await check('wrong protocol',{protocol:'2099-12-31'},0)
    await check('init RPC error',{error:'initialize'},0)
    await check('missing capability',{unsupported:true},0)
    await check('invalid selection',{invalid:true},0)
    await check('initial tool error',{failed:true},0)
    await check('denied',{denied:true},1)
    await check('read RPC error',{error:'read'},1)
    await check('result and error',{conflict:true},1,model)
    await check('oversize',{},1,'A'.repeat(4 * 1024 ** 2 + 4))
    await check('invalid base64',{},1,'j=?!')
    await check('invalid GLB',{},1,'AA==')
    await check('cancel',{},0)
    await check('cancel during read',{hold:'read'},1,model)
    await check('teardown during read',{hold:'read'},1,model)
    await check('cancel during decode',{pauseDecode:true},1,rgb)
    await check('teardown during decode',{pauseDecode:true},1,rgb)
    await check('timeout init',{hold:'initialize'},0)
    await check('timeout selection',{},0)
    await check('timeout read',{hold:'read'},1,model)
    await check('timeout decode',{pauseDecode:true},1,rgb)
    await check('pagehide',{},1,model)
    const stream = (label,opts,reads,payload=rgb) => check(label,{chunks:true,...opts},reads,payload)
    await stream('chunked',{fallback:true},2,big)
    await stream('chunked inspector',{},3,bigger)
    await stream('invalid snapshot',{grantPatch:{snapshot:'!'}},0)
    await stream('oversize grant',{grantPatch:{total:grant.total+4}},0)
    await stream('unexpected grant field',{grantPatch:{url:'https://outside.invalid/'}},0)
    await stream('extra result content',{extraContent:true},1)
    for (const [key,value] of Object.entries({
      offset:1, length:1, total:28, selection:'C'.repeat(16), snapshot:'D'.repeat(16),
      glbBase64:'AA==', url:'https://outside.invalid/',
    })) await stream('bad chunk '+key,{replyPatch:{[key]:value}},1)
    await stream('wrong GLB size',{},1,Buffer.alloc(40).toString('base64'))
    await stream('revoked second read',{atRead:2,denied:true},2,bigger)
    await stream('snapshot changed',{atRead:2,replyPatch:{snapshot:'E'.repeat(32)}},2,bigger)
    await stream('repeated range',{atRead:2,replyPatch:{offset:0}},2,bigger)
    await stream('cancel during init',{hold:'initialize'},0)
    await stream('teardown during init',{hold:'initialize'},0)
    await stream('cancel during transfer',{hold:'read',atRead:2},2,bigger)
    await stream('teardown during transfer',{hold:'read',atRead:2},2,bigger)
    await stream('timeout transfer',{hold:'read',atRead:2},2,bigger)
    await stream('cancel during chunked decode',{pauseDecode:true},2,big)
    await stream('teardown during chunked decode',{pauseDecode:true},2,big)
    await stream('timeout chunked decode',{pauseDecode:true},2,big)
  } finally { await browser.close() }
}
