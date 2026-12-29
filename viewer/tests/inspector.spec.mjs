// SPDX-License-Identifier: Apache-2.0
import { readFile } from 'node:fs/promises'
import { test, expect } from '@playwright/test'
import { load } from './browser.mjs'
import { panel, rigged, split } from './fixture.mjs'
import { animated } from './inspector-fixture.mjs'

async function open(page,withFormats=false) {
  await page.goto('/frame.html')
  for (const url of ['./inspector.css','./settings.css']) await page.addStyleTag({url})
  await page.evaluate(async enabled => {
    const {createViewer} = await import('./viewer.js')
    const {installInspector} = await import('./inspector.js')
    const {mountSettings} = await import('./settings.js')
    const importers = enabled ? [(await import('./formats.js')).formats] : []
    window.mount = host => createViewer(host,{
      inspectorPanel:installInspector, settingsPanel:mountSettings, entrance:false, importers,
    })
    window.viewer = mount(document.querySelector('main'))
    window.unpack = encoded => Uint8Array.from(atob(encoded), c=>c.charCodeAt(0)).buffer
  },withFormats)
}

const inspector = page => page.getByRole('region',{name:'Model inspector'})
const trigger = page => page.getByRole('button',{name:'Inspect model'})
const item = (page,key) => inspector(page).locator('[data-ki="'+key+'"]')
const tab = (page,name) => inspector(page).getByRole('tab',{name,exact:true})

test('source polygon counts stay separate from the triangulated scene', async ({page})=>{
  await open(page,true)
  await page.evaluate(async ()=>{
    const obj = ['v 0 0 0','v 1 0 0','v 1 1 0','v 0 1 0','v -0.5 0.5 0',
      'f 1 2 3','f 1 2 3 4','f 1 2 3 4 5',''].join('\n')
    await viewer.load(new TextEncoder().encode(obj).buffer,{format:'obj'})
  })
  await trigger(page).click()
  await item(page,'wireOverlay').check()
  const counts = await item(page,'stats').evaluate(el=>Object.fromEntries(
    Array.from(el.querySelectorAll('dt'),key=>[key.textContent,key.nextElementSibling.textContent])))
  expect(counts).toMatchObject({
    'Source faces':'3','Source triangles':'1','Source quads':'1','Source n-gons':'1','Rendered triangles':'6',
  })
  await load(page,panel({maps:false}))
  await expect(item(page,'stats')).not.toContainText('Source quads')
  await expect(item(page,'stats')).toContainText('Quads0')
  await page.evaluate(async ()=>{
    const ply=['ply','format ascii 1.0','element vertex 4','property float x','property float y',
      'property float z','element face 1','property list uchar int vertex_indices','end_header',
      '0 0 0','1 0 0','1 1 0','0 1 0','4 0 1 2 3',''].join('\n')
    await viewer.load(new TextEncoder().encode(ply).buffer,{format:'ply'})
  })
  const stats = await item(page,'stats').evaluate(el=>Object.fromEntries(
    Array.from(el.querySelectorAll('dt'),key=>[key.textContent,key.nextElementSibling.textContent])))
  expect(stats).toMatchObject({
    'Source faces':'1','Source triangles':'0','Source quads':'1','Source n-gons':'0','Rendered triangles':'2',
  })
  await page.evaluate(()=>viewer.destroy())
})

test('W overlays the active channel and stroke changes redraw only visible lines',async ({page})=>{
  await open(page)
  await load(page,panel())
  const canvas = page.locator('.kf-canvas')
  const state = () => page.evaluate(()=>[viewer.mode,viewer.inspection.wireOverlay,viewer.inspection.checker])
  const settled = () => page.evaluate(async ()=>{
    for (let i=0;i<3;i++) await new Promise(requestAnimationFrame)
    return viewer.frames
  })
  await page.locator('[data-mode=baseColor]').click()
  await canvas.press('w')
  expect(await state()).toEqual(['baseColor',true,false])
  const prior = await settled()
  await page.evaluate(()=>viewer.setSettings({wireframeWidth:2}))
  expect(await settled()).toBe(prior+1)
  await canvas.press('w')
  expect(await state()).toEqual(['baseColor',false,false])
  const off = await settled()
  await page.evaluate(()=>viewer.setSettings({wireframeWidth:1}))
  expect(await settled()).toBe(off)
  await page.evaluate(()=>viewer.setInspection({checker:true}))
  await page.locator('[data-mode=baseColor]').click()
  expect(await state()).toEqual(['baseColor',false,false])
  await page.evaluate(()=>viewer.setInspection({checker:true}))
  await canvas.press('3')
  expect(await state()).toEqual(['wireframe',false,false])
  await canvas.press('w')
  expect(await state()).toEqual(['textured',true,false])
  await page.evaluate(()=>viewer.destroy())
})

test('camera directions, automatic framing and explicit field of view',async ({page})=>{
  await open(page)
  await load(page,panel({maps:false}))
  await trigger(page).click()
  await item(page,'shading').selectOption({label:'Unlit color'})
  expect(await page.evaluate(()=>viewer.mode)).toBe('unlit')
  await item(page,'shading').selectOption({label:'Geometry normals'})
  expect(await page.evaluate(()=>viewer.mode)).toBe('normals')
  await page.evaluate(()=>viewer.setMode('textured'))
  await expect(item(page,'shading')).toHaveValue('textured')
  const original=await page.evaluate(()=>viewer.camera)
  for (const [view,yaw,pitch] of [
    ['top',0,90],['bottom',0,-90],['left',-90,0],['right',90,0],['back',180,0],['front',0,0],
  ]) {
    await item(page,'view-'+view).click()
    expect(await page.evaluate(()=>viewer.camera)).toMatchObject({yaw,pitch})
  }
  const fov=item(page,'fov')
  await expect(fov).toBeDisabled()
  await item(page,'auto-fov').uncheck()
  await fov.press('Home')
  expect(await page.evaluate(()=>viewer.fov)).toBe(10)
  await fov.press('End')
  expect(await page.evaluate(()=>viewer.fov)).toBe(90)
  await page.evaluate(()=>viewer.setFOV(55))
  await expect(fov).toHaveValue('55')
  await item(page,'reset-camera').click()
  await expect(item(page,'auto-fov')).toBeChecked()
  expect(await page.evaluate(()=>viewer.camera)).toEqual(original)
  await page.evaluate(()=>viewer.destroy())
})

test('clip selection, scrubbing, stepping and rest pose stay in sync with playback', async ({page})=>{
  await open(page)
  await load(page,animated())
  await page.locator('.kf-canvas').press('i')
  await expect(inspector(page)).toBeVisible()
  await tab(page,'Model').press('ArrowRight')
  await expect(tab(page,'Animation')).toBeFocused()
  await item(page,'clip').selectOption({label:'Smile'})
  expect(await page.evaluate(()=>viewer.playback)).toMatchObject({clip:1,playing:false})
  await item(page,'speed').press('End')
  await item(page,'loop').check()
  await item(page,'play').click()
  await expect(item(page,'play')).toHaveText('Pause')
  await item(page,'seek').press('Home')
  await item(page,'seek').press('ArrowRight')
  const state = await page.evaluate(()=>viewer.playback)
  expect(state).toMatchObject({playing:false,speed:4,loop:true})
  expect(state.time).toBeCloseTo(1/30,5)
  await item(page,'previous').click()
  await expect(item(page,'time')).toHaveText('0.00 s')
  await item(page,'end').click()
  await expect(item(page,'time')).toHaveText('2.00 s')
  await page.evaluate(()=>viewer.seek(1))
  await expect(item(page,'time')).toHaveText('1.00 s')
  await item(page,'rest').click()
  await expect(item(page,'time')).toHaveText('0.00 s')
  await page.evaluate(()=>{
    viewer.setLoop(false)
    viewer.seek(1.95)
    viewer.play()
  })
  await expect(item(page,'time')).toHaveText('2.00 s')
  await expect(item(page,'play')).toHaveText('Play')
  await expect.poll(()=>page.evaluate(async ()=>{
    const raf = window.requestAnimationFrame, before = viewer.frames
    let scheduled = 0
    window.requestAnimationFrame = callback=>{ scheduled++; return raf.call(window,callback) }
    try {
      for (let i=0;i<5;i++) await new Promise(resolve=>raf.call(window,resolve))
      return {scheduled,renders:viewer.frames-before}
    } finally { window.requestAnimationFrame=raf }
  })).toEqual({scheduled:0,renders:0})
  await page.keyboard.press('Escape')
  await expect(trigger(page)).toBeFocused()
  await page.evaluate(()=>viewer.destroy())
})

test('blendshape filtering keeps source indices and reset restores hidden targets', async ({page})=>{
  await open(page)
  await load(page,animated())
  await trigger(page).click()
  await tab(page,'Shapes').click()
  const dock = inspector(page)
  await expect(dock.locator('.ki-target')).toHaveCount(3)
  await expect(dock.locator('img')).toHaveCount(0)
  await expect(item(page,'morph-list').locator('summary').filter({hasText:'Eyes'})).toBeVisible()
  await item(page,'shapes').fill('Mouth smile-left')
  await expect(dock.locator('.ki-target')).toHaveCount(1)
  await dock.getByRole('spinbutton',{name:/mouthSmileLeft/}).fill('0.875')
  await item(page,'shapes').fill('blink')
  await dock.getByRole('slider',{name:/eyeBlinkLeft/}).press('End')
  expect(await page.evaluate(()=>viewer.morphs.map(m=>m.value))).toEqual([1,.875,0])
  await dock.getByRole('button',{name:'Reset eyeBlinkLeft'}).click()
  expect(await page.evaluate(()=>viewer.morphs.map(m=>m.value))).toEqual([.125,.875,0])
  await dock.getByRole('slider',{name:/eyeBlinkLeft/}).press('Home')
  await dock.getByRole('button',{name:'Reset Eyes group'}).click()
  expect(await page.evaluate(()=>viewer.morphs.map(m=>m.value))).toEqual([.125,.875,0])
  await item(page,'group').selectOption({label:'Mouth'})
  await expect(dock.locator('.ki-target')).toHaveCount(0)
  await item(page,'group').selectOption({label:'All groups'})
  await item(page,'reset-morphs').click()
  expect(await page.evaluate(()=>viewer.morphs.map(m=>m.value))).toEqual([.125,0,0])
  const field = dock.getByRole('spinbutton',{name:/eyeBlinkLeft/})
  await field.fill('2')
  await field.press('Tab')
  await expect(field).toHaveValue('0.125')
  await item(page,'shapes').press('Escape')
  await expect(item(page,'shapes')).toHaveValue('')
  await expect(dock).toBeVisible()
  await load(page,panel({maps:false}))
  await expect(tab(page,'Model')).toHaveAttribute('aria-selected','true')
  await expect(tab(page,'Shapes')).toBeHidden()
  await expect(tab(page,'Animation')).toBeHidden()
  await page.evaluate(()=>viewer.destroy())
})

test('a group reset covers paginated targets while a search is active', async ({page})=>{
  await open(page)
  await load(page,panel({maps:false,edit(j,p,w) {
    const POSITION=w.accessor(new Float32Array(12),'VEC3',{min:[0,0,0],max:[0,0,0]})
    p.targets=Array.from({length:66},()=>({POSITION}))
    j.meshes[0].weights=Array(66).fill(0)
    j.meshes[0].extras={targetNames:p.targets.map((_,i)=>'eyeShape'+i)}
  }}))
  await trigger(page).click()
  await tab(page,'Shapes').click()
  const dock=inspector(page)
  await expect(dock.locator('.ki-target')).toHaveCount(64)
  await dock.getByRole('slider',{name:'eyeShape0',exact:true}).press('End')
  await item(page,'shapes-next').click()
  await expect(dock.locator('.ki-target')).toHaveCount(2)
  await dock.getByRole('slider',{name:'eyeShape65'}).press('End')
  expect(await page.evaluate(()=>viewer.morphs.filter(m=>m.value===1).length)).toBe(2)
  await item(page,'shapes').fill('eyeShape65')
  await item(page,'reset-group').click()
  expect(await page.evaluate(()=>viewer.morphs.every(m=>!m.value))).toBe(true)
  await page.evaluate(()=>viewer.destroy())
})

test('rig diagnostics are model-specific and weight colors yield to the checker',async ({page})=>{
  await open(page)
  await load(page,rigged())
  await trigger(page).click()
  await item(page,'skeleton').check()
  await page.evaluate(()=>viewer.setMode('wireframe'))
  await item(page,'weights').check()
  expect(await page.evaluate(()=>viewer.mode)).toBe('textured')
  expect(await page.evaluate(()=>viewer.inspection)).toMatchObject({skeleton:true,weights:true})
  await item(page,'checker').first().check()
  await expect(item(page,'weights')).not.toBeChecked()
  await load(page,panel({maps:false}))
  await expect(item(page,'skeleton')).toBeHidden()
  await expect(item(page,'weights')).toBeHidden()
  await page.evaluate(()=>viewer.destroy())
})

test('overlaid parts with different source images do not share texture space', async ({page})=>{
  await open(page)
  await load(page,split())
  await trigger(page).click()
  await item(page,'isolate').last().click()
  expect(await page.evaluate(()=>viewer.parts.map(p=>p.visible))).toEqual([false,true])
  await item(page,'explode').press('End')
  await item(page,'turntable').press('End')
  expect(await page.evaluate(()=>viewer.inspection)).toMatchObject({turntable:180,explode:1})
  await item(page,'reset').click()
  expect(await page.evaluate(()=>viewer.parts.map(p=>p.visible))).toEqual([true,true])
  expect(await page.evaluate(()=>viewer.inspection)).toMatchObject({turntable:0,explode:0})
  await tab(page,'UV').click()
  const stats = item(page,'uv-stats').locator('dd')
  await expect(stats).toHaveText(['100%','0%','0','0'])
  await expect(item(page,'uv-note')).toContainText('2 UV groups')
  await expect(item(page,'uv-map')).toHaveValue('')
  const groups=await page.evaluate(()=>viewer.parts.map((_,i)=>viewer.getUV(i,0).textureGroup))
  expect(groups.every(Number.isSafeInteger)).toBe(true)
  expect(groups[0]).not.toBe(groups[1])
  await item(page,'uv-part').selectOption('0')
  await expect(stats).toHaveText(['100%','0%','0','0'])
  const layout = item(page,'layout')
  await expect(layout).toBeVisible()
  await expect(item(page,'texture')).toBeChecked()
  const pixel = ()=>layout.evaluate(async canvas=>{
    await new Promise(requestAnimationFrame)
    return [...canvas.getContext('2d').getImageData(124,256,1,1).data]
  })
  const texture=await pixel()
  await expect(item(page,'uv-map')).toHaveValue('baseColor')
  await item(page,'uv-map').selectOption('roughness')
  expect(await pixel()).not.toEqual(texture)
  await item(page,'uv-map').selectOption('normalRGB')
  await expect(stats).toHaveText(['100%','0%','0','0'])
  await item(page,'texture').uncheck()
  expect(await pixel()).not.toEqual(texture)
  await layout.press('+')
  await layout.press('ArrowDown')
  await layout.press('Home')
  await inspector(page).getByLabel('UV checker').last().check()
  expect(await page.evaluate(()=>viewer.inspection.checker)).toBe(true)
  await tab(page,'Model').click()
  await expect(layout).toHaveAttribute('width','1')
  await expect(inspector(page).getByLabel('UV checker').first()).toBeChecked()
  await page.evaluate(()=>viewer.destroy())
})

test('all parts pool area by image and placement, retaining untextured parts on channel changes',async ({page})=>{
  await open(page)
  await load(page,panel({edit(j,p) {
    j.extensionsUsed.push('KHR_texture_transform')
    const source=j.textures[0].source
    j.images[source].name='undisclosed-input.png'
    const alias=j.textures.push({source})-1
    const placed=index=>({index,extensions:{KHR_texture_transform:{offset:[.25,.25],scale:[.5,.5]}}})
    j.materials[0].pbrMetallicRoughness.baseColorTexture=placed(0)
    for (const baseColorTexture of [placed(alias),{index:0}]) {
      const material=j.materials.push({pbrMetallicRoughness:{baseColorTexture}})-1
      j.meshes[0].primitives.push({...p,material})
    }
  }}))
  const ids=await page.evaluate(()=>{
    const layouts=viewer.parts.map((_,i)=>viewer.getUV(i,0))
    const group=(i,channel)=>viewer.getUV(i,0,false,channel).textureGroup
    return {groups:layouts.map(l=>l.textureGroup),roughness:group(0,'roughness'),normal:group(0,'normalRGB'),
      withPreview:viewer.getUV(1,0,true,'baseColor').textureGroup,metadata:JSON.stringify(layouts)}
  })
  expect(ids.groups[0]).toBe(ids.withPreview)
  expect(ids.groups[0]).toBe(ids.groups[1])
  expect(ids.groups[0]).not.toBe(ids.groups[2])
  expect(ids.groups[2]).toBe(ids.roughness)
  expect(ids.groups[2]).not.toBe(ids.normal)
  expect(ids.metadata).not.toMatch(/undisclosed-input|uri|source|preview/)
  await trigger(page).click()
  await tab(page,'UV').click()
  const stats=item(page,'uv-stats').locator('dd')
  const note=item(page,'uv-note')
  const highlight=()=>item(page,'layout').evaluate(async canvas=>{
    await new Promise(requestAnimationFrame)
    const [r,g]=canvas.getContext('2d').getImageData(240,321,1,1).data
    return r>g
  })
  await expect(stats).toHaveText(['62.5%','20%','0','0'])
  await expect(note).toContainText('2 UV groups')
  expect(await highlight()).toBe(true)
  await item(page,'transform').uncheck()
  await expect(stats).toHaveText(['100%','50%','0','0'])
  await item(page,'transform').check()
  await item(page,'uv-map').selectOption('roughness')
  await expect(note).toContainText('2 parts without a map')
  await expect(stats).toHaveText(['100%','0%','0','0'])
  expect(await highlight()).toBe(false)
  await item(page,'uv-map').selectOption('baseColor')
  await expect(stats).toHaveText(['62.5%','20%','0','0'])
  await item(page,'uv-part').selectOption('1')
  await expect(stats).toHaveText(['25%','0%','0','0'])
  await page.evaluate(()=>viewer.destroy())
})

test('the UV inspector can pan without pointer capture and stops on interruption',async ({page})=>{
  const errors=[]
  page.on('pageerror',error=>errors.push(error.name))
  await open(page)
  await load(page,panel())
  await trigger(page).click()
  await tab(page,'UV').click()
  const samples=await item(page,'layout').evaluate(async canvas=>{
    canvas.setPointerCapture=()=>{ throw new DOMException('Unavailable','NotFoundError') }
    const x=async ()=>{
      await new Promise(requestAnimationFrame)
      return canvas.getContext('2d').getTransform().e
    }
    const send=(type,clientX)=>canvas.dispatchEvent(new PointerEvent('pointer'+type,{
      pointerId:31,pointerType:'touch',isPrimary:true,clientX,clientY:80,bubbles:true,buttons:1,
    }))
    const result=[]
    for (const end of ['up','cancel','leave','blur']) {
      const start=await x()
      send('down',80)
      send('move',96)
      const moved=await x()
      if (end==='blur') window.dispatchEvent(new Event('blur'))
      else send(end,96)
      send('move',120)
      result.push(moved>start && await x()===moved)
    }
    return result
  })
  expect(errors).toEqual([])
  expect(samples).toEqual([true,true,true,true])
})

test('UV preview measures the selected map transform and can hide interior edges', async ({page})=>{
  await open(page)
  await load(page,panel({edit(j) {
    j.extensionsUsed.push('KHR_texture_transform')
    j.materials[0].pbrMetallicRoughness.baseColorTexture.extensions={
      KHR_texture_transform:{offset:[.25,.25],scale:[.5,.5]},
    }
  }}))
  await trigger(page).click()
  await tab(page,'UV').click()
  const coverage=item(page,'uv-stats').locator('dd').first()
  await expect(item(page,'transform')).toBeChecked()
  await expect(coverage).toHaveText('25%')
  const diagonal = ()=>item(page,'layout').evaluate(async canvas=>{
    await new Promise(requestAnimationFrame)
    return [...canvas.getContext('2d').getImageData(383,384,1,1).data]
  })
  const before=await diagonal()
  await item(page,'outline').check()
  expect(await diagonal()).not.toEqual(before)
  await expect(coverage).toHaveText('25%')
  await item(page,'uv-map').selectOption('roughness')
  await expect(item(page,'transform')).toBeHidden()
  await expect(coverage).toHaveText('100%')
  await item(page,'uv-map').selectOption('baseColor')
  await expect(coverage).toHaveText('25%')
  await item(page,'transform').uncheck()
  await expect(coverage).toHaveText('100%')
  expect(await page.evaluate(()=>{
    const {transform,uv,preview}=viewer.getUV(0,0,false,'baseColor')
    return [transform.map(n=>n || 0),Array.from(uv),!!preview]
  })).toEqual([[.5,0,0,.5,.25,.25],[0,1,1,1,1,0,0,0],false])
  await page.evaluate(()=>viewer.destroy())
})

test('UV channels report out-of-tile and degenerate triangles independently', async ({page})=>{
  await open(page)
  await load(page,panel({edit(j,p,w) {
    p.attributes.TEXCOORD_1 = w.accessor(new Float32Array([0,0, 1,0, 1,1, 2,2]),'VEC2')
  }}))
  await trigger(page).click()
  await tab(page,'UV').click()
  await item(page,'uv-set').selectOption('1')
  const stats = item(page,'uv-stats').locator('dd')
  expect(parseFloat(await stats.first().textContent())).toBeCloseTo(50,0)
  await expect(stats.nth(1)).toHaveText('0%')
  await expect(stats.nth(2)).toHaveText('1')
  await expect(stats.nth(3)).toHaveText('1')
  await item(page,'uv-set').selectOption('0')
  await expect(stats).toHaveText(['100%','0%','0','0'])
  await page.evaluate(()=>viewer.destroy())
})

test.describe('compact dock',()=>{
  test.use({viewport:{width:320,height:460},hasTouch:true,reducedMotion:'reduce'})
  test('touch, settings, scoped keyboard shortcuts and teardown', async ({page})=>{
    await open(page)
    await load(page,animated())
    await trigger(page).tap()
    await item(page,'page').selectOption('morphs')
    await expect(item(page,'shapes')).toBeVisible()
    expect(await inspector(page).evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true)
    await expect.poll(()=>page.locator('.kfv').evaluate(root=>
      root.querySelector('.kf-tools').getBoundingClientRect().right <=
      root.querySelector('.kf-rail').getBoundingClientRect().left)).toBe(true)
    await page.getByRole('button',{name:'Settings',exact:true}).tap()
    await expect(inspector(page)).toBeHidden()
    await page.locator('.kf-canvas').press('i')
    await expect(page.getByRole('region',{name:'Settings'})).toBeHidden()
    await expect(inspector(page)).toBeVisible()
    await page.evaluate(async encoded=>{
      const host = document.createElement('main')
      document.body.append(host)
      window.second = mount(host)
      await second.load(unpack(encoded))
      second.canvas.focus({preventScroll:true})
    },split().toString('base64'))
    await page.keyboard.press('i')
    await expect(inspector(page)).toHaveCount(2)
    const ids = await inspector(page).evaluateAll(els=>els.map(el=>el.id))
    expect(new Set(ids).size).toBe(2)
    await page.keyboard.press('Escape')
    await expect(inspector(page)).toHaveCount(1)
    expect(await page.evaluate(()=>document.activeElement===second.canvas.parentElement.querySelector('[data-action=inspect]'))).toBe(true)
    await page.evaluate(()=>{ viewer.destroy(); second.destroy() })
    await expect(page.locator('.kf-inspector')).toHaveCount(0)
  })
})

test.describe('portrait touch controls',()=>{
  test.use({viewport:{width:402,height:714},deviceScaleFactor:2,hasTouch:true,reducedMotion:'reduce'})
  test('tapping both filtered blink sliders and resetting Eyes preserves the camera',async ({page})=>{
    await open(page)
    await load(page,await readFile('dist/expression-study.glb'))
    await trigger(page).tap()
    if (await item(page,'page').isVisible()) await item(page,'page').selectOption('morphs')
    else await tab(page,'Shapes').tap()
    await item(page,'shapes').fill('blink')
    const dock=inspector(page)
    await expect(dock.locator('.ki-target')).toHaveCount(2)
    const snapshot=()=>page.evaluate(()=>({
      camera:viewer.camera, blink:viewer.morphs.filter(x=>/^eyeBlink/.test(x.name)).map(m=>m.value),
    }))
    const before=await snapshot()
    expect(before.blink).toHaveLength(2)
    for (const name of ['eyeBlinkLeft','eyeBlinkRight']) {
      const control=dock.getByRole('slider',{name,exact:true})
      await control.scrollIntoViewIfNeeded()
      const box=await control.boundingBox()
      expect(box.width).toBeGreaterThan(64)
      await control.tap({position:{x:box.width-5,y:box.height/2}})
      await expect.poll(()=>page.evaluate(key=>viewer.morphs.find(m=>m.name===key).value,name)).toBeGreaterThan(.9)
    }
    const closed=await snapshot()
    expect(closed.blink.every(value=>value>.9)).toBe(true)
    expect(closed.camera).toEqual(before.camera)
    await dock.getByRole('button',{name:'Reset Eyes group'}).tap()
    expect(await snapshot()).toEqual(before)
    await page.evaluate(()=>viewer.destroy())
  })
})
