// SPDX-License-Identifier: Apache-2.0
import { test, expect } from '@playwright/test'
import { png } from '../model/pack.mjs'
import { panel } from './fixture.mjs'
import { load, sandbox } from './browser.mjs'

// Include both orientations, awkward mip rounding, packed channels and palettes.
const sizes = [[2049,451],[17,305],[191,7],...[3,4,5,6,7,8,9,10,11].map(i=>[40+i,31]),[14,1],[1,19]]
const model = panel({maps:false,edit(j,p,w) {
  j.materials = sizes.map(([width,height],i)=>{
    const index = w.texture(png(width,height,(x,y)=>[20+i+(x>width/2?50:0),50+i+(y>height/2?30:0),180+i,110+i]))
    return {pbrMetallicRoughness:{baseColorTexture:{index},metallicRoughnessTexture:{index}},
      normalTexture:{index},emissiveTexture:{index},occlusionTexture:{index},
      extensions:{KHR_materials_specular:{specularTexture:{index},specularColorTexture:{index}}}}
  })
  j.extensionsUsed = ['KHR_materials_specular']
  j.meshes[0].primitives = sizes.map((_,material)=>({...p,material}))
}})

async function gallery(page,width=960,height=800) {
  await page.setViewportSize({width,height})
  await sandbox(page,{wheel:'always'})
  await load(page,model)
  await page.evaluate(async()=>{
    viewer.rotate(12,4)
    await frame()
    window.events = []
    for (const name of ['pointerdown','click','dblclick','wheel']) viewer.canvas.addEventListener(name,()=>events.push(name))
  })
  const tip = page.locator('.kf-sources')
  return {tip, row:tip.locator('.kf-source-row'), base:page.locator('[data-mode=baseColor]'),
    trigger:page.locator('[data-action=maps]'), next:tip.locator('[data-step="1"]'),
    prev:tip.locator('[data-step="-1"]'), tile:i=>tip.locator('[data-source="'+i+'"]')}
}

const state = page=>page.evaluate(()=>[viewer.mode,viewer.camera,viewer.frames,events,gl.getError()])
async function center(locator) {
  const box = await locator.boundingBox()
  return [box.x+box.width/2,box.y+box.height/2]
}
async function checkImage(tip,index) {
  await expect(tip).toHaveAttribute('data-detail',String(index))
  const image = tip.locator('canvas')
  const [w,h] = sizes[index]
  await expect(image).toHaveAttribute('data-size',w+'×'+h)
  await expect(tip).toContainText(w+'×'+h)
  const {width,height} = await image.boundingBox()
  expect(Math.abs(width*h-height*w)/Math.max(w,h)).toBeLessThan(.05)
  const color = await image.evaluate(c=>[...c.getContext('2d').getImageData(0,0,1,1).data])
  expect(color).toEqual([20+index,50+index,180+index,255])
}

test('crosses the gap slowly in both directions and browses every image without driving the scene',async({page})=>{
  const {tip,row,base,tile,next,prev} = await gallery(page)
  const before = await state(page)
  await base.hover()
  const box = await tip.boundingBox()
  const [x,y] = await center(base)
  const gap = box.x+box.width+3
  expect(gap).toBeLessThan(x)
  for (const i of [0,5]) {
    const [tx,ty] = await center(tile(i))
    await page.mouse.move(gap,y,{steps:5})
    await page.waitForTimeout(360)
    await page.mouse.move(tx,ty,{steps:18})
    expect(await tile(i).evaluate(b=>b.matches(':hover'))).toBe(true)
    await page.mouse.move(gap,ty,{steps:18})
    await page.waitForTimeout(360)
    await page.mouse.move(x,y,{steps:5})
    await expect(tip).toHaveAccessibleName('Base color textures')
  }
  await row.hover()
  await page.mouse.wheel(0,200)
  await expect.poll(()=>row.evaluate(el=>el.scrollLeft)).toBeGreaterThan(0)
  await page.mouse.wheel(-500,0)
  await expect.poll(()=>row.evaluate(el=>el.scrollLeft)).toBe(0)
  for (const button of [next,next,prev,prev,next,next]) await button.click()
  await expect(next).toHaveAttribute('aria-disabled','true')
  await expect(tip).toContainText('9–14 / 14')
  await tile(13).click()
  await checkImage(tip,13)
  await prev.click()
  await checkImage(tip,12)
  await next.click()
  await row.dblclick()
  await page.mouse.wheel(0,-100)
  await checkImage(tip,12)
  await tip.locator('[data-close]').click()
  await expect(tile(12)).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(base).toBeFocused()
  await expect(tip).toHaveCount(0)
  expect(await state(page)).toEqual(before)
})

test('Tab enters the row, rail keys still select diagnostics, and Escape restores focus',async({page})=>{
  const {tip,base,tile} = await gallery(page)
  await page.locator('[data-mode=textured]').press('ArrowDown')
  await expect(base).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(tile(0)).toBeFocused()
  await page.keyboard.press('End')
  await expect(tile(13)).toBeFocused()
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('Enter')
  await checkImage(tip,12)
  await page.keyboard.press('Home')
  await checkImage(tip,0)
  await page.keyboard.press('ArrowRight')
  await checkImage(tip,1)
  await page.keyboard.press('Escape')
  await expect(tile(1)).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(base).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  expect(await page.evaluate(()=>viewer.mode)).toBe('normal')
  await page.keyboard.press('Tab')
  await page.keyboard.press('Space')
  await expect(tip).toHaveAttribute('data-detail','0')
  await page.locator('.kf-canvas').focus()
  await expect(tip).toHaveCount(0)
  expect(await page.evaluate(()=>viewer.mode)).toBe('normal')
})

test('a folded grid stays open across diagonal paths, edge placements and clicks inside',async({page})=>{
  const {tip,trigger,base,tile} = await gallery(page,240,180)
  for (const [width,height,maps] of [[240,180,null],[240,180,'bottom'],[375,290,'top'],[375,440,'left']]) {
    await page.setViewportSize({width,height})
    await page.evaluate(maps=>viewer.setPositions(maps?{maps}:null),maps)
    await trigger.click()
    await base.hover()
    const first = await center(tile(0)), home = await center(base)
    await page.mouse.move(...first,{steps:24})
    await page.mouse.move(...home,{steps:24})
    await page.mouse.move(...first,{steps:24})
    await expect(tip).toHaveAccessibleName('Base color textures')
    await page.mouse.click(...first)
    await checkImage(tip,0)
    await expect(trigger).toHaveAttribute('aria-expanded','true')
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    await expect(base).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(trigger).toBeFocused()
    await expect(tip).toHaveCount(0)
  }
  expect(await page.evaluate(()=>events)).toEqual([])
})

test.describe('touch gallery',()=>{
  test.use({hasTouch:true})
  for (const [width,height] of [[240,180],[375,667]]) test('tap and swipe at '+width+'×'+height,async({page,browserName})=>{
    const {trigger,base,tip,row,next,prev,tile} = await gallery(page,width,height)
    if (await trigger.isVisible()) await trigger.tap()
    await base.tap()
    await expect(tip).toBeVisible()
    expect(await page.evaluate(()=>viewer.mode)).toBe('baseColor')
    await page.evaluate(async()=>{ await frame(); await frame() })
    const before = await state(page)
    const cdp = browserName==='chromium' ? await page.context().newCDPSession(page) : null
    async function swipe(direction) {
      const {x,y,width,height} = await row.boundingBox()
      const send = (type,t)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:t===undefined ? [] :
        [{x:Math.round(x+width*(.5+direction*t)),y:Math.round(y+height/2)}]})
      await send('touchStart',.43)
      for (let i=1;i<=8;i++) await send('touchMove',.43-i*.106)
      await send('touchEnd')
    }
    if (cdp) {
      await swipe(1)
      await expect.poll(()=>row.evaluate(el=>el.scrollLeft)).toBeGreaterThan(0)
      await expect(tip).not.toHaveAttribute('data-detail')
    }
    await next.tap()
    await expect(prev).toHaveAttribute('aria-disabled','false')
    await prev.tap()
    await tile(0).tap()
    await checkImage(tip,0)
    if (cdp) {
      await swipe(1)
      await checkImage(tip,1)
      await swipe(-1)
      await checkImage(tip,0)
    }
    await next.tap()
    await checkImage(tip,1)
    await tip.locator('[data-close]').tap()
    await expect(tile(1)).toBeFocused()
    await tip.locator('[data-close]').tap()
    await expect(tip).toHaveCount(0)
    expect(await state(page)).toEqual(before)
  })
})

test('detail requests use bounded existing mips, with no big cache, extra decode, upload or frame',async({page})=>{
  await sandbox(page)
  const stats = await page.evaluate(async bytes=>{
    viewer.destroy()
    let gallery
    const v = api.createViewer(document.querySelector('main'),{controls:false,mapPreviews(_,__,s){ gallery=s }})
    await v.load(unpack(bytes))
    await frame()
    const gl = v.canvas.getContext('webgl2')
    const read=gl.readPixels.bind(gl), upload=gl.texImage2D.bind(gl), decode=window.createImageBitmap
    const reads=[]
    let uploads=0, decodes=0
    gl.readPixels=(x,y,w,h,...rest)=>{reads.push([w,h]); read(x,y,w,h,...rest)}
    gl.texImage2D=(...args)=>{uploads++; upload(...args)}
    window.createImageBitmap=(...args)=>{decodes++; return decode(...args)}
    const fb = gl.createFramebuffer()
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER,fb)
    const start=v.frames, maps=gallery.get('baseColor')
    const invalid=[-1,0,1.2,Infinity,NaN,null,'96'].every(n=>!maps.at(0,n)) && !maps.at(14,1024)
    const thumb=maps.at(0), large=maps.at(0,1024), capped=maps.at(0,8192)
    const cached=maps.at(0).width
    const restored=gl.getParameter(gl.READ_FRAMEBUFFER_BINDING)===fb
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER,null)
    gl.deleteFramebuffer(fb)
    const channels=Array.from(gallery,([k,m])=>{
      const c=m.at(2,1024)
      return [k,...c.getContext('2d').getImageData(0,0,1,1).data]
    })
    await frame()
    const frames=v.frames-start, error=gl.getError()
    v.destroy()
    return {invalid,restored,channels,reads,decodes,uploads,frames,error,cached,expired:!maps.at(0,1024),
      widths:[thumb.width,large.width,capped.width]}
  },model.toString('base64'))
  expect(stats).toMatchObject({invalid:true,restored:true,expired:true,decodes:0,uploads:0,frames:0,error:0,cached:64,
    widths:[64,1024,1024]})
  expect(stats.reads).toEqual([[1024,225],[1024,225],...Array(9).fill([191,7])])
  expect(stats.channels).toHaveLength(9)
  for (const [key,...rgba] of stats.channels) {
    const n={roughness:52,metallic:182,occlusion:22,specular:112}[key]
    expect(rgba,key).toEqual(n ? [n,n,n,255] : [22,52,182,255])
  }
})

test('loss, replacement and teardown release the open canvas and invalidate old readers',async({page,browserName})=>{
  await page.setViewportSize({width:960,height:800})
  await sandbox(page)
  await page.evaluate(()=>{
    viewer.destroy()
    window.readers=[]
    viewer=api.createViewer(document.querySelector('main'),{mapPreviews:(_,__,s)=>readers.push(s.get('baseColor'))})
    window.gl=viewer.canvas.getContext('webgl2')
  })
  await load(page,model)
  const tip=page.locator('.kf-sources')
  for (const action of browserName==='chromium'?['loss','load','destroy']:['load','destroy']) {
    await page.locator('[data-mode=baseColor]').hover()
    await tip.locator('[data-source="0"]').click()
    const canvas=await tip.locator('canvas').elementHandle()
    expect(await canvas.evaluate(c=>c.width)).toBe(1024)
    const old=await page.evaluateHandle(()=>readers.at(-1))
    if (action==='loss') await page.evaluate(()=>{window.loss=gl.getExtension('WEBGL_lose_context');loss.loseContext()})
    else if (action==='load') await load(page,model)
    else await page.evaluate(()=>viewer.destroy())
    await expect(tip).toHaveCount(0)
    expect(await canvas.evaluate(c=>[c.isConnected,c.width,c.height])).toEqual([false,0,0])
    expect(await page.evaluate(m=>!m.at(0,1024),old)).toBe(true)
    if (action==='loss') {
      await page.evaluate(()=>loss.restoreContext())
      await expect.poll(()=>page.evaluate(()=>readers.length)).toBe(2)
    }
  }
})
