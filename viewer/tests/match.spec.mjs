// SPDX-License-Identifier: Apache-2.0
import { test, expect } from '@playwright/test'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { panel } from './fixture.mjs'
import { png } from '../model/pack.mjs'

async function match(page) {
  const requests=[]
  const url=pathToFileURL(resolve('dist/KeenFace-Match.html')).href
  // WebKit exposes local object URLs to request interception. An imported
  // texture can use a blob without contacting a server or reading another file.
  await page.context().route('**/*',route=>{
    const request=route.request()
    if (request.url()===url || /^(blob|data):/.test(request.url())) return route.continue()
    requests.push(request.resourceType())
    return route.abort()
  })
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  await page.addInitScript(()=>{
    window.violations=[]
    document.addEventListener('securitypolicyviolation',e=>violations.push(e.violatedDirective))
    window.framesSeen=0
    const prototype=WebGL2RenderingContext.prototype
    for (const name of ['drawElements','drawArrays','drawArraysInstanced']) {
      const draw=prototype[name]
      prototype[name]=function(...args){framesSeen++;return draw.apply(this,args)}
    }
  })
  await page.emulateMedia({reducedMotion:'reduce'})
  await page.goto(url)
  await expect(page.locator('.kf-strip canvas')).toHaveCount(3)
  return async ()=>{
    expect(requests).toEqual([])
    expect(errors).toEqual([])
    expect(await page.evaluate(()=>violations)).toEqual([])
    expect(await page.evaluate(()=>document.querySelector('.kf-canvas').getContext('webgl2').getError())).toBe(0)
  }
}

test('Match opens locally, switches synthetic views and keeps all controls within reach',async ({page})=>{
  const clean=await match(page)
  const caption=page.locator('.kf-wipe')
  await expect(caption).toHaveAttribute('aria-valuenow','50')
  await expect(page.locator('select:visible')).toHaveCount(0)
  const before=await page.evaluate(()=>framesSeen)
  await caption.press('End')
  await caption.press('Home')
  await caption.press('ArrowRight')
  expect(await page.evaluate(()=>framesSeen)).toBe(before)
  for (const [width,height] of [[1366,768],[800,640],[390,640],[320,480]]) {
    await page.setViewportSize({width,height})
    const dim=page.locator('.kf-dim')
    await expect(dim).toHaveCSS('height',width>=1080?'58px':'48px')
    const pill=await dim.boundingBox()
    expect(Math.abs(pill.x+pill.width/2-width/2)).toBeLessThan(1)
    expect(pill.y).toBe(width>=1080?16:12)
    const strip=page.locator('.kf-strip')
    const tile=strip.locator('button').nth(1)
    await expect(tile).toHaveCSS('width',width>=1024?'72px':'40px')
    expect(Math.abs((await tile.boundingBox()).height-(width>=1024?86.4:48))).toBeLessThan(.1)
    const light=page.getByRole('button',{name:'Settings',exact:true})
    const reset=page.getByRole('button',{name:/center and reset view/i})
    await expect(reset).toHaveCount(1)
    await expect(reset).toBeVisible()
    const rail=await page.locator('.kf-rail').boundingBox()
    expect(Math.abs(rail.y+rail.height/2-height/2)).toBeLessThan(.6)
    const bar=await strip.boundingBox(), toggle=await light.boundingBox()
    expect(bar.x+bar.width).toBeLessThan(toggle.x)
    await tile.click()
    await expect(tile).toHaveAttribute('aria-pressed','true')
    await page.locator('.kf-canvas').press('+')
    await reset.click()
    await expect(tile).toHaveAttribute('aria-pressed','true')
    await expect(caption).toHaveAttribute('aria-valuenow','1')
    await light.click()
    await expect(page.getByRole('radiogroup',{name:'Light source'})).toBeVisible()
    await expect(page.getByRole('radio',{name:'Key'})).toBeChecked()
    await page.keyboard.press('Escape')
    await expect(light).toBeVisible()
  }
  await page.setViewportSize({width:240,height:180})
  const light=page.locator('[data-action=settings]')
  await expect.poll(async()=>{
    const sun=await light.boundingBox(), rail=await page.locator('.kf-rail').boundingBox()
    return sun.x+sun.width<=rail.x && sun.y+sun.height<=180
  }).toBe(true)
  await page.setViewportSize({width:375,height:640})
  await page.getByRole('radio',{name:'3D orbit'}).click()
  await expect(page.locator('.kf-strip')).toBeHidden()
  await page.getByRole('radio',{name:'2D photo'}).click()
  await expect(page.locator('.kf-strip canvas')).toHaveCount(3)
  await clean()
})

const file=(name,mimeType,buffer)=>({name,mimeType,buffer})
const object=file('plane.glb','model/gltf-binary',panel({maps:false}))
const calibration=slots=>file('cameras.json','application/json',Buffer.from(JSON.stringify({cameras:{items:slots.map(photo=>({
  photo,image_size:[20,20],intrinsics:{fx:20,fy:20,cx:10,cy:10},
  camera_to_world:[[1,0,0,0],[0,1,0,0],[0,0,1,4],[0,0,0,1]],
}))}})))
const cameras=calibration([0,1,2])
const photo=(name,r)=>file(name,'image/png',png(20,20,()=>[r,40,50],3))

test('Match opens OBJ, MTL and a local texture before attaching a calibrated photo set',async({page})=>{
  const clean=await match(page)
  const input=page.locator('.kfv > input[type=file]')
  const obj=file('quad.obj','text/plain',Buffer.from([
    'mtllib paint.mtl','v -1 -1 0','v 1 -1 0','v 1 1 0','v -1 1 0',
    'vt 0 0','vt 1 0','vt 1 1','vt 0 1','usemtl Paint','f 1/1 2/2 3/3 4/4','',
  ].join('\n')))
  const material=file('paint.mtl','text/plain',Buffer.from('newmtl Paint\nKd 1 1 1\nmap_Kd base.png\n'))
  await input.setInputFiles([material,photo('base.png',195),obj])
  await expect(page.locator('.kf-caption b')).toHaveText('quad.obj')
  await expect(page.locator('button[data-mode=baseColor]')).toBeVisible()
  await expect(page.locator('.kf-dim')).toBeHidden()
  await input.setInputFiles([photo('photo-1.png',80),calibration([0,1]),photo('photo-0.png',125)])
  await expect(page.locator('.kf-strip canvas')).toHaveCount(2)
  await page.getByRole('button',{name:'Photo 2',exact:true}).click()
  await page.locator('.kf-canvas').press('w')
  await expect(page.locator('.kf-wipe')).toBeFocused()
  await clean()
})

test('six photos and the reset fit side by side on a narrow phone',async({page})=>{
  const clean=await match(page)
  const slots=[0,1,2,3,4,5]
  await page.setViewportSize({width:374,height:660})
  const files=slots.map(i=>photo('photo-'+i+'.png',30*i))
  await page.locator('input[type=file]').setInputFiles([object,calibration(slots),...files])
  const strip=page.locator('.kf-strip')
  await expect(strip.locator('canvas')).toHaveCount(6)
  expect(await strip.evaluate(el=>el.scrollWidth-el.clientWidth)).toBe(0)
  await strip.locator('button').last().click()
  await page.locator('.kf-wipe').press('End')
  await page.locator('[data-action=reset]').click()
  await expect(strip.locator('button').last()).toHaveAttribute('aria-pressed','true')
  await expect(page.locator('.kf-wipe')).toHaveAttribute('aria-valuenow','100')
  await clean()
})

test('one direct picker rejects ambiguous numbering, preserves the scene and supports gaps',async ({page})=>{
  const clean=await match(page)
  await page.locator('.kf-wipe').press('End')
  const input=page.locator('input[type=file]')
  const button=page.getByRole('button',{name:'Open local files'})
  await expect(button).toHaveText('')
  const chooser=page.waitForEvent('filechooser')
  await button.click()
  await (await chooser).setFiles([object,cameras,photo('1.png',60),photo('2.png',130),photo('3.png',210)])
  const alert=page.getByRole('alert')
  await expect(alert).toContainText('photo-0')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.locator('.kf-strip canvas')).toHaveCount(3)
  for (const bad of ['photo-1.old.png','photo-1.0.png','1.old.png','0.2.png']) {
    await page.locator('[data-action=dismiss]').click()
    await input.setInputFiles([object,cameras,photo(bad,32),photo(bad.startsWith('photo')?'photo-0.png':'0.png',55)])
    await expect(alert).toContainText('photo-0')
    await expect(page.locator('.kf-strip canvas')).toHaveCount(3)
  }
  await input.setInputFiles([object,cameras,photo('2.png',60),photo('0.png',210)])
  await expect(alert).toBeHidden()
  const check=async value=>{
    await expect.poll(()=>page.locator('.kf-source').evaluateAll(els=>
      els.length===1?els[0].getContext('2d').getImageData(0,0,1,1).data[0]:null)).toBe(value)
    await expect(page.locator('.kf-wipe')).toHaveAttribute('aria-valuenow','100')
  }
  await check(210)
  await page.getByRole('button',{name:'Photo 3',exact:true}).click()
  await check(60)
  await input.setInputFiles([cameras,photo('photo-2.png',119),photo('photo-0.png',95)])
  await check(95)
  await expect(page.locator('.kf-strip button')).toHaveCount(2)
  await input.setInputFiles([object])
  await expect(page.locator('.kf-dim')).toBeHidden()
  await expect(page.locator('.kf-source')).toHaveCount(0)
  await input.setInputFiles([cameras,photo('photo-0.png',20),photo('photo_0.png',30)])
  await expect(alert).toContainText('unique matching names')
  await clean()
})

test('camera-only selection during a GLB swap cannot attach old photos to a different model',async ({page})=>{
  const clean=await match(page)
  const input=page.locator('input[type=file]')
  await input.setInputFiles([object])
  await expect(page.locator('.kf-dim')).toBeHidden()
  await page.evaluate(()=>{
    const original=FileReader.prototype.readAsArrayBuffer
    FileReader.prototype.readAsArrayBuffer=function(blob){
      FileReader.prototype.readAsArrayBuffer=original
      window.resume=()=>original.call(this,blob)
    }
  })
  await input.setInputFiles([object])
  await page.waitForFunction(()=>!!window.resume)
  await input.setInputFiles([cameras,photo('1.png',81)])
  const alert=page.getByRole('alert')
  await expect(alert).toContainText('Wait for the model')
  await page.evaluate(()=>resume())
  await expect(page.locator('.kf-status[data-busy]')).toHaveCount(0)
  await expect(alert).toBeVisible()
  await expect(page.locator('.match-list input')).toHaveCount(0)
  await expect(page.locator('.kf-source')).toHaveCount(0)
  await clean()
})
