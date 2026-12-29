// SPDX-License-Identifier: Apache-2.0
import { test, expect } from '@playwright/test'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { png } from '../model/pack.mjs'
import { panel } from './fixture.mjs'
import { file, sandbox, load } from './browser.mjs'

test.describe('portrait touch layout',()=>{
  test.use({hasTouch:true,viewport:{width:260,height:440}})
  test('a portrait card exposes four direct maps beside its three shading buttons when space permits',async ({page})=>{
    await page.setViewportSize({width:320,height:440})
    await sandbox(page,{entrance:false,fullscreen:false})
    const data=panel({edit(j){
      j.materials[0].pbrMetallicRoughness.metallicFactor=0
      delete j.materials[0].extensions.KHR_materials_specular.specularColorTexture
    }})
    await page.evaluate(encoded=>viewer.load(unpack(encoded),{profile:'portrait'}),data.toString('base64'))
    const maps=page.locator('.kf-maps button:visible')
    const mode=page.locator('[data-mode=roughness]')
    for (const height of [440,390,300,440,540]) {
      await page.setViewportSize({width:320,height})
      if (height===300) {
        await expect(page.locator('[data-action=maps]')).toBeVisible()
        continue
      }
      await expect(maps).toHaveCount(4)
      await expect(page.locator('.kf-rail button:visible')).toHaveCount(7)
      const rail=await page.locator('.kf-rail').boundingBox()
      const row=await page.locator('.kf-tools').boundingBox()
      expect(rail.y).toBeGreaterThan(0)
      expect(rail.y+rail.height).toBeLessThan(height)
      expect(row.x+row.width<rail.x || rail.y+rail.height<row.y).toBe(true)
    }
    await mode.tap()
    await expect(mode).toHaveAttribute('aria-pressed','true')
  })

  test('the default orbit envelope clears the shading rail in a narrow card',async ({page})=>{
    await page.goto('/frame.html')
    const gaps=await page.evaluate(async encoded=>{
      const {createViewer}=await import('./viewer.js')
      const main=document.querySelector('main')
      let box
      const v=createViewer(main,{onFrame:b=>{box=b},entrance:false})
      await v.load(Uint8Array.from(atob(encoded),c=>c.charCodeAt(0)).buffer,{profile:'portrait',view:{yaw:0}})
      const gaps=[]
      for (const width of [260,320,220]) {
        main.style.width=width+'px'
        await new Promise(requestAnimationFrame)
        v.resize()
        await new Promise(requestAnimationFrame)
        const left=main.querySelector('.kf-rail').getBoundingClientRect().left
        gaps.push(left-v.canvas.getBoundingClientRect().left-(box.x+box.width/2))
      }
      v.destroy()
      return gaps
    },panel({maps:false}).toString('base64'))
    expect(Math.min(...gaps)).toBeGreaterThan(0)
  })
})

test('standalone opens from disk, has no network traffic and accepts a dropped GLB', async ({page}) => {
  const network = [], faults = []
  page.on('request', r => { if (/^https?:/.test(r.url())) network.push(r.url()) })
  page.on('pageerror', e => faults.push(e.message))
  await page.goto(pathToFileURL(resolve('dist/KeenFace-Viewer.html')).href)
  await expect(page.locator('[data-example]')).toBeVisible()
  await expect(page.locator('.kf-caption')).toBeHidden()
  const rgb = page.getByRole('button',{name:'Normal RGB',exact:true})
  await rgb.click()
  await expect(rgb).toHaveAttribute('aria-pressed','true')
  await rgb.click()
  await expect(page.locator('[data-mode=textured]')).toHaveAttribute('aria-pressed','true')
  const transfer = await page.evaluateHandle(bytes => {
    const dt = new DataTransfer()
    dt.items.add(new File([Uint8Array.from(bytes)], 'replacement.glb'))
    return dt
  }, [...panel({ maps:false })])
  const root = page.locator('.kfv')
  await root.dispatchEvent('dragover', { dataTransfer:transfer })
  await expect(page.locator('.kf-drop')).toBeVisible()
  await root.dispatchEvent('drop', { dataTransfer:transfer })
  await expect(page.locator('.kf-caption b')).toHaveText('replacement.glb')
  await expect(root).not.toHaveAttribute('data-example','')
  await expect(page.locator('[data-action=maps]')).toBeHidden()
  await expect(page.locator('.kf-maps')).toBeHidden()
  await expect(page.locator('.kf-chip canvas')).toHaveCount(0)
  const canvas = page.locator('.kf-canvas[tabindex]')
  await expect(canvas).toHaveCSS('outline-style','none')
  await canvas.press('ArrowLeft')
  await expect(canvas).toHaveCSS('outline-style','solid')
  expect(network).toEqual([])
  expect(faults).toEqual([])
})

test('local picker never interprets file names as markup and keeps last good model on error', async ({page}) => {
  await page.goto('/')
  await expect(page.locator('[data-example]')).toBeVisible()
  const choose = page.waitForEvent('filechooser')
  await page.getByRole('button',{name:'Open local files'}).click()
  await (await choose).setFiles(file(panel(),'<b>private</b>.glb'))
  await expect(page.locator('.kf-caption b')).toHaveText('<b>private</b>.glb')
  await expect(page.locator('.kf-caption b b')).toHaveCount(0)
  await page.locator('input[type=file]').setInputFiles(file(Buffer.from('bad model')))
  await expect(page.getByRole('alert')).toContainText('Choose a supported model')
  await expect(page.locator('.kf-caption b')).toHaveText('<b>private</b>.glb')
  await page.getByRole('button',{ name:'Dismiss error' }).click()
  await expect(page.getByRole('alert')).toBeHidden()
})

test('a delayed demo cannot replace a user selection or surface a stale error', async ({page}) => {
  let release
  const held = new Promise(resolve => release = resolve)
  await page.route('**/orbit-35.glb',async route => {
    await held
    await route.fulfill({ status:404,body:'' })
  })
  await page.goto('/',{waitUntil:'domcontentloaded'})
  await page.locator('input[type=file]').setInputFiles(file(panel({ maps:false })))
  await expect(page.locator('.kf-caption b')).toHaveText('local.glb')
  const finished = page.waitForResponse('**/orbit-35.glb')
  release()
  await finished
  await expect(page.locator('.kf-status')).toBeHidden()
  await expect(page.locator('.kf-error')).toBeHidden()
  await expect(page.locator('[data-example]')).toHaveCount(0)
  await expect(page.locator('.kf-caption b')).toHaveText('local.glb')
})

test('dropping a model during sample decoding wins without demo styling', async ({page}) => {
  await page.addInitScript(() => {
    const bitmap = window.createImageBitmap
    const paused = new Promise(resolve => { window.resumeBitmap = resolve })
    window.createImageBitmap = async (...args) => {
      const result = await bitmap(...args)
      window.decoding = true
      await paused
      return result
    }
  })
  await page.goto('/')
  await page.waitForFunction(() => window.decoding)
  await page.locator('input[type=file]').setInputFiles(file(panel({ maps:false })))
  await expect(page.locator('.kf-caption b')).toHaveText('local.glb')
  await page.evaluate(async () => {
    window.resumeBitmap()
    await new Promise(requestAnimationFrame)
    await new Promise(requestAnimationFrame)
  })
  await expect(page.locator('[data-example]')).toHaveCount(0)
  await expect(page.locator('.kf-caption b')).toHaveText('local.glb')
  await expect(page.locator('.kf-error')).toBeHidden()
  await expect(page.locator('.kf-status')).toBeHidden()
})

test('a browser without WebGL 2 receives an accessible fallback', async ({page}) => {
  await page.addInitScript(() => {
    const get = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = function(type,...args) {
      return type==='webgl2' ? null : get.call(this,type,...args)
    }
  })
  await page.goto('/')
  await expect(page.getByRole('alert')).toContainText('WebGL 2 is unavailable')
  await expect(page.locator('canvas')).toHaveCount(0)
})

test('fullscreen toggles in a capable top-level page', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('[data-example]')).toBeVisible()
  const button = page.locator('[data-action=fullscreen]')
  if (!await page.evaluate(() => document.fullscreenEnabled)) {
    await expect(button).toBeHidden()
    return
  }
  await button.click()
  await expect(button).toHaveAccessibleName('Exit fullscreen')
  expect(await page.evaluate(()=>document.fullscreenElement?.classList.contains('kfv'))).toBe(true)
  await button.click()
  await expect(button).toHaveAccessibleName('Enter fullscreen')
  expect(await page.evaluate(()=>document.fullscreenElement === null)).toBe(true)
})

test('a restricted host can disable fullscreen without probing the policy', async ({page}) => {
  await page.addInitScript(()=>{
    window.probes=0
    Object.defineProperty(document,'fullscreenEnabled',{get(){probes++; return true}})
  })
  await sandbox(page,{fullscreen:false})
  await load(page,panel())
  await expect(page.locator('[data-action=fullscreen]')).toBeHidden()
  await page.locator('.kf-canvas').press('f')
  expect(await page.evaluate(()=>[probes,!!document.fullscreenElement])).toEqual([0,false])
})

test('mouse orbit, keyboard, centered zoom, camera controls, maps and focus management', async ({page}) => {
  await sandbox(page,{ wheel:'always' })
  await load(page,panel())
  const cam = () => page.evaluate(() => viewer.camera)
  const canvas = page.locator('.kf-canvas[tabindex]')
  const begin = await cam()
  await page.mouse.move(230,161)
  await page.mouse.down()
  await page.mouse.move(355,220,{ steps:4 })
  await page.mouse.up()
  expect(Math.abs((await cam()).yaw)).toBeGreaterThan(10)
  expect(Math.abs((await cam()).pitch)).toBeGreaterThan(5)
  await page.mouse.wheel(0,-135)
  await expect.poll(async ()=>(await cam()).zoom).toBeGreaterThan(1)
  await canvas.press('Shift+ArrowLeft')
  expect(await cam()).toMatchObject({panX:0,panY:0})
  const afterZoom = await cam()
  for (const button of ['middle','right']) {
    await page.mouse.down({button})
    await page.mouse.move(110,320)
    await page.mouse.up({button})
    await page.mouse.move(321,214)
    expect(await cam()).toEqual(afterZoom)
  }
  await page.keyboard.down('Shift')
  await page.mouse.down()
  await page.mouse.move(345,243)
  await page.mouse.up()
  await page.keyboard.up('Shift')
  expect(await cam()).toMatchObject({panX:0,panY:0})
  await canvas.press('Home')
  expect(await cam()).toEqual(begin)
  await canvas.press('ArrowRight')
  expect((await cam()).yaw).toBe(-12)
  await canvas.press('=')
  expect((await cam()).zoom).toBeCloseTo(1.2)
  await canvas.press('3')
  await expect(page.locator('[data-mode=wireframe]')).toHaveAttribute('aria-pressed','true')
  const reset = page.getByRole('button',{ name:/center|reset view/i })
  await expect(reset).toHaveCount(1)
  await reset.click()
  expect(await cam()).toEqual(begin)
  expect(await page.evaluate(()=>viewer.mode)).toBe('wireframe')
  const material = page.getByRole('button',{name:'Material'})
  await material.press('ArrowDown')
  await expect(page.locator('[data-mode=baseColor]')).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(page.locator('[data-mode=normal]')).toBeFocused()
  await page.keyboard.press('Enter')
  expect(await page.evaluate(()=>viewer.mode)).toBe('normal')
  await page.keyboard.press('Space')
  await expect(material).toHaveAttribute('aria-pressed','true')
  await page.keyboard.press('Escape')
  await expect(canvas).toBeFocused()
  await page.getByRole('button',{name:'Controls and shortcuts'}).click()
  await expect(page.locator('.kf-help dt:visible')).not.toContainText(['Pan'])
  await page.getByRole('button',{name:'Rotate left'}).click()
  expect((await cam()).yaw).toBe(15)
  await page.getByRole('button',{name:'Zoom in'}).click()
  expect((await cam()).zoom).toBeCloseTo(1.25)
  await page.getByRole('button',{name:'Zoom out'}).click()
  expect((await cam()).zoom).toBeCloseTo(1)
  await page.keyboard.press('Escape')
  await canvas.dblclick()
  expect(await cam()).toEqual(begin)
})

test('one- and two-finger gestures, cancellation, and subsequent one-finger orbit', async ({page,browserName}) => {
  test.skip(browserName !== 'chromium','Input.dispatchTouchEvent requires Chromium CDP.')
  await sandbox(page)
  await load(page,panel())
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:5})
  const send = (type,points) => cdp.send('Input.dispatchTouchEvent',{
    type,touchPoints:points.map(([x,y],id)=>({ x,y,id:id+1 })),
  })
  await send('touchStart',[[250,200]])
  await send('touchMove',[[280,218]])
  await send('touchStart',[[280,218],[370,218]])
  await send('touchMove',[[230,227],[395,227]])
  await send('touchCancel',[])
  const pinched = await page.evaluate(()=>viewer.camera)
  expect(pinched.zoom).toBeGreaterThan(1.5)
  expect(pinched).toMatchObject({panX:0,panY:0})
  await expect(page.locator('canvas[tabindex]')).not.toHaveAttribute('data-dragging','')
  await send('touchStart',[[126,186]])
  await send('touchMove',[[214,186]])
  await send('touchEnd',[])
  expect((await page.evaluate(()=>viewer.camera)).yaw).not.toBe(pinched.yaw)

  // The browser delivers the fingertips separately. The first update can
  // cross a zoom limit even when the complete gesture is a translation.
  for (const [zoom,offset] of [[8,-30],[.2,30]]) {
    await page.evaluate(z=>{viewer.reset();viewer.zoom(z)},zoom)
    await send('touchStart',[[161,200],[281,200]])
    await send('touchMove',[[161+offset,227],[281+offset,227]])
    await send('touchEnd',[])
    const camera=await page.evaluate(()=>viewer.camera)
    expect(camera.zoom).toBeCloseTo(zoom,5)
    expect(camera).toMatchObject({yaw:0,pitch:0,panX:0,panY:0})
  }
})

test.describe('mobile orbit controls',()=>{
  test.use({hasTouch:true,viewport:{width:390,height:760},deviceScaleFactor:2})
  test('the central rail and one reset remain tappable after a turn of the phone',async({page})=>{
    await sandbox(page)
    await load(page,panel())
    const reset=page.locator('[data-action=reset]')
    await expect(reset).toHaveCount(1)
    const initial=await page.evaluate(()=>viewer.camera)
    for (const [width,height] of [[390,760],[760,390],[320,568]]) {
      await page.setViewportSize({width,height})
      await page.evaluate(async()=>{viewer.rotate(45,12);viewer.zoom(1.6);await frame();await frame()})
      const {x,y,width:w,height:h}=await page.locator('.kf-rail').boundingBox()
      expect(Math.abs(y+h/2-height/2)).toBeLessThan(.6)
      expect(x+w).toBe(width-12)
      const clay=page.locator('[data-mode=solid]')
      await clay.tap()
      await reset.tap()
      await expect(clay).toHaveAttribute('aria-pressed','true')
      expect(await page.evaluate(()=>viewer.camera)).toEqual(initial)
      await page.locator('[data-mode=textured]').tap()
      expect((await reset.boundingBox()).width).toBeGreaterThanOrEqual(40)
    }
  })
})

test('compact and desktop controls stay reachable, non-overlapping, and scoped', async ({page}) => {
  await page.goto('/')
  await expect(page.locator('[data-example]')).toBeVisible()
  for (const [width,height] of [[240,180],[320,213],[320,240],[320,256],[340,400],[381,460],[390,844],
    [420,560],[430,640],[551,540],[600,520],[640,480],[768,355],[800,640],[920,617],[1280,800],[1440,900]]) {
    await page.setViewportSize({width,height})
    const issues = await page.evaluate(async () => {
      await new Promise(requestAnimationFrame)
      await new Promise(requestAnimationFrame)
      const bad = []
      const rail = document.querySelector('.kf-rail').getBoundingClientRect()
      if (Math.abs(rail.y+rail.height/2-innerHeight/2)>.6) bad.push('shading rail off center')
      const buttons = [...document.querySelectorAll('.kfv button')].filter(b => b.getClientRects().length)
      const bounds = buttons.map(b=>b.getBoundingClientRect())
      bounds.forEach((r,i) => {
        if (r.x<-.5 || r.y<-.5 || r.right>innerWidth+.5 || r.bottom>innerHeight+.5 || r.height<32 || r.width<32) {
          bad.push(buttons[i].ariaLabel + ' out of bounds')
        }
        for (const [j,b] of bounds.entries()) if (j>i && b.x<r.right-.5 && b.right>r.left+.5 &&
          b.y<r.bottom-.5 && b.bottom>r.top+.5) bad.push(buttons[i].ariaLabel + '/' + buttons[j].ariaLabel)
      })
      return bad
    })
    expect(issues, width+'×'+height).toEqual([])
    const trigger = page.locator('[data-action=maps]')
    const compact = await trigger.isVisible()
    if (compact) await trigger.click()
    const roughness = page.locator('[data-mode=roughness]')
    await expect(roughness).toBeVisible()
    await roughness.click()
    await expect(roughness).toHaveAttribute('aria-pressed','true')
    if (compact) {
      await expect(trigger).toHaveAttribute('aria-pressed','true')
      await expect(roughness).toBeHidden()
    }
    await page.locator('[data-mode=textured]').click()
  }
})

test('the map strip reads packed channels and releases replaced or detached previews', async ({page}) => {
  await sandbox(page)
  await load(page,panel())
  await expect(page.locator('canvas[tabindex]')).toHaveCount(1)
  const previews = page.locator('.kf-chip canvas[aria-hidden=true]')
  await expect(previews).toHaveCount(7)
  const colors = await previews.evaluateAll(nodes => Object.fromEntries(nodes.map(c => [
    c.closest('button').dataset.mode,
    [...c.getContext('2d').getImageData(c.width>>1,c.height>>1,1,1).data],
  ])))
  expect(colors.baseColor).toEqual([17,64,224,255])
  expect(colors.normalRGB).toEqual([128,200,232,255])
  expect(colors.specularColor).toEqual(colors.baseColor)
  expect(colors.roughness).toEqual([64,64,64,255])
  expect(colors.metallic).toEqual([224,224,224,255])
  expect(colors.specular).toEqual([161,161,161,255])
  await load(page,panel({maps:false}))
  await expect(previews).toHaveCount(0)
  await expect(page.locator('.kf-rule')).toBeHidden()
  await load(page,panel())
  expect(await page.evaluate(() => {
    const root = viewer.canvas.parentElement
    viewer.destroy()
    return !root.isConnected && !root.querySelector('.kf-chip canvas')
  })).toBe(true)
})

test('flat swatches keep the original UV orientation and reuse mip levels without a scene pass',async ({page})=>{
  await sandbox(page)
  await page.evaluate(()=>{
    const read=gl.readPixels.bind(gl)
    window.readbacks=[]
    gl.readPixels=(x,y,w,h,...rest)=>{
      if(gl.getParameter(gl.READ_FRAMEBUFFER_BINDING)) readbacks.push([w,h])
      read(x,y,w,h,...rest)
    }
  })
  await load(page,panel({pixel:(x,y)=>[25+x*32,42+y*53,84,255]}))
  const data=await page.evaluate(async()=>{
    const tile=key=>document.querySelector('[data-mode='+key+'] .kf-chip canvas')
    const pixels=key=>Array.from(tile(key).getContext('2d').getImageData(0,0,4,4).data)
    const colors=pixels('baseColor')
    const n=readbacks.length
    viewer.zoom(2)
    viewer.rotate(45,34)
    await frame()
    return {colors,reads:readbacks.filter(([w,h])=>w===4&&h===4).length,idle:n===readbacks.length,
      normal:pixels('normal'),raw:pixels('normalRGB'),stable:colors.join()===pixels('baseColor').join()}
  })
  expect(data.reads).toBe(3)
  expect(data.colors.slice(0,4)).toEqual([25,42,84,255])
  expect(data.colors.slice(-4)).toEqual([121,201,84,255])
  expect(data.normal).toEqual(data.raw)
  expect(data.idle && data.stable).toBe(true)
})

test('multiple materials keep source proportions and share lazy channel readbacks', async ({page}) => {
  const data = panel({maps:false,edit(j,p,w) {
    const sizes = [[14,1],[9,305],[191,7],[1,14],[19,19],[27,8],[32,5],[64,9]]
    j.materials = sizes.map(([width,height],i)=>{
      const index = w.texture(png(width,height,x=>[x,50+i,180+i,110+i]))
      return {pbrMetallicRoughness:{baseColorTexture:{index},metallicRoughnessTexture:{index}},
        extensions:{KHR_materials_specular:{specularTexture:{index}}}}
    })
    j.extensionsUsed = ['KHR_materials_specular']
    // Both the palette and the wide image repeat. Even with greater area,
    // a one-row palette follows the two-dimensional images.
    j.meshes[0].primitives = [0,0,0,2,2,1,7,6,5,4,3].map(material=>({...p,material}))
  }})
  await page.setViewportSize({width:960,height:800})
  await sandbox(page)
  await page.evaluate(()=>{
    viewer.destroy()
    viewer = api.createViewer(document.querySelector('main'),{mapPreviews(_,tiles,sources) {
      window.gallery = new Map(sources)
      sources.clear()
      tiles.clear()
    }})
    window.gl = viewer.canvas.getContext('webgl2')
    const read=gl.readPixels.bind(gl), upload=gl.texImage2D.bind(gl)
    window.reads = []
    window.uploads = 0
    gl.readPixels=(x,y,w,h,...rest)=>{
      // The decoder may probe straight alpha with a separate 1×1 texture.
      if(w*h>1 && gl.getParameter(gl.READ_FRAMEBUFFER_BINDING)) reads.push([w,h])
      read(x,y,w,h,...rest)
    }
    gl.texImage2D=(...args)=>{ uploads++; upload(...args) }
  })
  await load(page,data)
  const initial = await page.evaluate(()=>[reads,uploads,viewer.frames])
  expect(initial[0]).toEqual([[95,3],[95,3]])
  const base = page.locator('[data-mode=baseColor]')
  await expect(base.locator('canvas')).toHaveAttribute('data-size','191×7')
  await base.hover()
  const tip = page.locator('.kf-sources')
  await expect(tip.locator('canvas')).toHaveCount(6)
  await expect(tip).toContainText('1–6 / 8')
  const dimensions = await page.evaluate(()=>[...document.querySelectorAll(
    '[data-mode=baseColor] canvas,.kf-sources canvas')].map(c=>{
    const {width,height}=c.getBoundingClientRect()
    const [w,h]=c.dataset.size.split('×').map(Number)
    return [c.dataset.size,Math.abs(width*h-height*w)/Math.max(w,h)]
  }))
  expect(dimensions.map(a=>a[0])).toEqual(['191×7','191×7','9×305','19×19','27×8','32×5','64×9'])
  for (const [,error] of dimensions) expect(error).toBeLessThan(.05)
  await page.mouse.move(1,1)
  await expect(tip).toHaveCount(0)
  const result = await page.evaluate(()=>{
    const entry=gallery.get('baseColor'), first=entry.at(0)
    const valid=Object.isFrozen(entry) && entry.count===8 && entry.at(0)!==first &&
      [-1,.5,8,NaN,'0'].every(i=>entry.at(i)===undefined)
    const count=reads.length
    const palette=entry.at(6)
    const channels=['roughness','metallic','specular'].map(name=>
      gallery.get(name).at(6).getContext('2d').getImageData(0,0,1,1).data[0])
    return [valid,count,palette.width,palette.height,channels,reads.length,uploads,viewer.frames]
  })
  expect(result).toEqual([true,7,14,1,[50,180,110],9,initial[1],initial[2]])
  await page.locator('[data-mode=textured]').focus()
  await page.keyboard.press('ArrowDown')
  await expect(tip).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(tip).toHaveCount(0)
  const prior = await page.evaluateHandle(()=>gallery.get('baseColor'))
  await load(page,data)
  expect(await page.evaluate(previous=>{
    const before=reads.length
    const expired=previous.at(0)===undefined && previous.at(7)===undefined
    viewer.destroy()
    return expired && !gallery.get('baseColor').at(1) && reads.length===before
  },prior)).toBe(true)
})

test('a host can place preview canvases outside the widget or opt out of controls', async ({page}) => {
  await sandbox(page,{ controls:false, openFile:true })
  await load(page,panel())
  await expect(page.getByRole('button',{name:'Open GLB'})).toBeVisible()
  await expect(page.locator('.kf-rail')).toBeHidden()
  await expect(page.locator('.kf-chip canvas')).toHaveCount(0)
  await page.evaluate(() => {
    viewer.destroy()
    viewer = api.createViewer(document.querySelector('main'),{
      mapPreviews(model,tiles) {
        const gallery = document.createElement('aside')
        gallery.append(...tiles.values())
        document.body.append(gallery)
      },
    })
  })
  await load(page,panel())
  await expect(page.locator('aside canvas')).toHaveCount(7)
  await expect(page.locator('.kf-chip canvas')).toHaveCount(7)
})

test('keyboard navigation survives folding the map strip and switching channels', async ({page}) => {
  await sandbox(page)
  await load(page,panel())
  const trigger = page.locator('[data-action=maps]')
  const normal = page.locator('[data-mode=normal]')
  await normal.focus()
  await page.setViewportSize({width:320,height:240})
  await expect(trigger).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(normal).toBeFocused()
  await page.keyboard.press('Home')
  await expect(page.locator('[data-mode=baseColor]')).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await expect(normal).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(page.locator('[data-mode=specularColor]')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(trigger).toBeFocused()
  await expect(page.locator('.kf-maps')).toBeHidden()
  await page.keyboard.press('Enter')
  await page.keyboard.press('Home')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Enter')
  await expect(trigger).toHaveAccessibleName('Texture maps, Normal')
  await expect(trigger).toBeFocused()
  await page.setViewportSize({width:420,height:600})
  await expect(normal).toBeFocused()
  await expect(normal).toHaveAttribute('aria-pressed','true')
})

test.describe('touch controls', () => {
  test.use({hasTouch:true})
  test('a folded map tap fits all three camera images in one row', async ({page})=>{
    await page.setViewportSize({width:240,height:180})
    await sandbox(page,{openFile:true})
    await page.locator('input[type=file]').setInputFiles('dist/orbit-35.glb')
    await expect(page.locator('.kfv[data-ready]')).toBeVisible()
    for (const [width,height,maps] of [[240,180,null],[228,205,'bottom'],[320,240,'left']]) {
      await page.setViewportSize({width,height})
      await page.evaluate(maps=>viewer.setPositions(maps?{maps}:null),maps)
      // The mouse can remain over another map while a touch closes the popup.
      await page.locator('[data-action=maps]').click()
      await page.locator('[data-mode=baseColor]').tap()
      const tip=page.locator('.kf-sources')
      await expect(tip).toBeVisible()
      expect(await tip.evaluate(el=>{
        const r=el.getBoundingClientRect()
        const cells=[...el.querySelectorAll('i')].map(i=>i.offsetTop)
        const strip=el.querySelector('canvas[data-size="14×1"]').getBoundingClientRect()
        return r.x>=0 && r.y>=0 && r.right<=innerWidth && r.bottom<=innerHeight &&
          cells.length===3 && new Set(cells).size===1 && Math.abs(strip.width/14-strip.height)<.05
      })).toBe(true)
      await page.locator('[data-action=reset]').tap()
      await expect(tip).toHaveCount(0)
    }
  })
  test('a portrait shares one slot for Normal and RGB in tall and compact views', async ({page}) => {
    await page.setViewportSize({width:420,height:560})
    await sandbox(page)
    const data = panel({edit(j) {
      j.materials[0].pbrMetallicRoughness.metallicFactor = 0
      delete j.materials[0].extensions.KHR_materials_specular.specularColorTexture
    }})
    await page.evaluate(encoded=>viewer.load(unpack(encoded),{profile:'portrait'}),data.toString('base64'))
    const maps = page.locator('.kf-maps button:visible')
    const trigger = page.locator('[data-action=maps]')
    const rgb = page.locator('[data-mode=normalRGB]')
    const normal = page.locator('[data-mode=normal]')
    await expect(maps).toHaveCount(4)
    expect(await maps.evaluateAll(nodes=>nodes.map(b=>b.dataset.mode))).toEqual(
      ['baseColor','normal','roughness','specular'])
    await expect(page.locator('.kf-rail')).toHaveCSS('width','54px')
    await expect(normal).toHaveCSS('height','44px')
    await expect(normal.locator('.kf-chip')).toHaveCSS('width','36px')
    await normal.tap()
    await expect(normal).toHaveAttribute('aria-description',/again for RGB/)
    await normal.tap()
    await expect(rgb).toHaveAttribute('aria-pressed','true')
    await expect(maps.nth(1)).toHaveAccessibleName('Normal RGB')
    await expect(maps).toHaveCount(4)
    await rgb.tap()
    await expect(page.locator('[data-mode=textured]')).toHaveAttribute('aria-pressed','true')
    await page.setViewportSize({width:420,height:240})
    for (const mode of ['normal','normalRGB','textured']) {
      await trigger.tap()
      await maps.nth(1).tap()
      await expect(trigger).toHaveAttribute('aria-expanded','false')
      expect(await page.evaluate(()=>viewer.mode)).toBe(mode)
    }
    await load(page,panel())
    await trigger.tap()
    await expect(maps).toHaveCount(7)
    await expect(maps.last()).toHaveAccessibleName('Normal RGB')
  })
})

test('working direct embed needs no picker or demo chrome', async ({page}) => {
  await page.goto('/direct.html')
  await expect(page.locator('.kfv[data-ready]')).toBeVisible()
  await expect(page.getByRole('button',{ name:'Open GLB' })).toHaveCount(0)
  await expect(page.locator('.kf-brand')).toHaveCount(0)
  await page.getByRole('button',{name:'Clay'}).click()
  await expect(page.locator('[data-mode=solid]')).toHaveAttribute('aria-pressed','true')
})

test('iframe handoff accepts exact origin, source, schema and fresh id, rejects URI and replay', async ({page}) => {
  const unexpected = []
  page.on('request',req => {
    if (!req.url().startsWith(new URL(page.url()).origin) && page.url()!=='about:blank') unexpected.push(req.url())
  })
  await page.goto('/iframe.html')
  const child = page.frameLocator('iframe')
  await expect(child.locator('[data-ready]')).toBeVisible()
  await expect(page.locator('output')).toHaveText('')
  await expect(child.locator('.kf-maps')).toBeVisible()
  const bytes = [...panel({ maps:false })]
  const protocol = await page.evaluate(async input => {
    const target = document.querySelector('iframe').contentWindow
    const received = []
    window.addEventListener('message', e => { if (e.source===target) received.push(e.data) })
    const msg = { type:'kf:load', v:1, id:2, bytes:Uint8Array.from(input).buffer }
    const mock = (origin,source) => target.dispatchEvent(new MessageEvent('message',{ origin,source,
      data:{...msg,bytes:new target.Uint8Array(input).buffer} }))
    mock('https://invalid.example',window)
    mock(location.origin,target)
    target.postMessage({...msg,id:1},location.origin)
    target.postMessage({...msg,url:'https://invalid.example/'},location.origin)
    target.postMessage({...msg,v:2},location.origin)
    await new Promise(r=>setTimeout(r,140))
    const ignored = !received.length && !!target.document.querySelector('.kf-maps:not([hidden])')
    target.postMessage(msg,location.origin,[msg.bytes])
    const transferred = !msg.bytes.byteLength
    for(let i=0;i<150 && !received.length;i++) await new Promise(r=>setTimeout(r,20))
    return { ignored,transferred,received }
  },bytes)
  expect(protocol.ignored).toBe(true)
  expect(protocol.transferred).toBe(true)
  expect(protocol.received).toEqual([{type:'kf:loaded',v:1,id:2}])
  await expect(child.locator('.kf-maps')).toBeHidden()
  await expect(child.locator('[data-action=maps]')).toBeHidden()
  expect(unexpected).toEqual([])
})

test('the first host notification sees a usable handle and a static canvas ignores input',async({page})=>{
  await page.goto('/frame.html')
  const result=await page.evaluate(async encoded=>{
    const {createViewer}=await import('./viewer.js')
    const host=document.querySelector('main')
    const seen=[]
    const v=createViewer(host,{interactive:false,onChange(){seen.push(v.destroyed?'closed':'ready')}})
    await Promise.resolve()
    const initial=seen[0]
    await v.load(Uint8Array.from(atob(encoded),c=>c.charCodeAt(0)).buffer)
    const canvas=v.canvas
    canvas.focus()
    for (const key of ['2','ArrowUp','+','?']) canvas.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true}))
    const check=[v.mode,v.camera.zoom,canvas.tabIndex,canvas.getAttribute('aria-label'),host.querySelector('.kf-help').hidden]
    v.destroy()
    return {initial,check,removed:!host.querySelector('.kfv'),last:seen.at(-1)}
  },panel().toString('base64'))
  expect(result).toEqual({initial:'ready',check:['textured',1,-1,'3D model',true],removed:true,last:'closed'})
})
