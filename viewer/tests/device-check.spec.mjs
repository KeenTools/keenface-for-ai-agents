// SPDX-License-Identifier: Apache-2.0
import { test, expect } from '@playwright/test'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { clips } from './multi-clip-fixture.mjs'
import { panel } from './fixture.mjs'

async function open(page) {
  // Three motion intervals plus nine rendered stills and GPU readbacks.
  // Slow software rendering needs a longer test envelope than the samples.
  test.setTimeout(240_000)
  const url=pathToFileURL(resolve('dist/KeenFace-Check.html')).href
  const issues=[]
  await page.route('**/*',route=>{
    const location=route.request().url()
    if (location===url || location.startsWith('blob:')) return route.continue()
    issues.push(location)
    return route.abort()
  })
  page.on('pageerror',error=>issues.push(error.message))
  await page.setViewportSize({width:390,height:844})
  await page.goto(url)
  await expect(page.getByRole('button',{name:'Run check'})).toBeEnabled({timeout:45_000})
  return issues
}

async function measure(page) {
  await page.getByRole('button',{name:'Run check'}).click()
  const save=page.getByRole('button',{name:'Save JSON'})
  await expect(save).toBeEnabled({timeout:180_000})
  const pending=page.waitForEvent('download')
  await save.click()
  const download=await pending
  expect(download.suggestedFilename()).toBe('keenface-device-check.json')
  let text=''
  for await (const part of await download.createReadStream()) text+=part
  return JSON.parse(text)
}

test('offline device check samples a visible portrait, counts motion and resets the view',async({page})=>{
  const issues=await open(page)
  await expect(page.locator('#duration option[value="30000"]')).toHaveCount(1)
  const data=await measure(page)
  expect(data).toMatchObject({source:'generated',complete:true,webglFault:false,
    poses:['neutral','blink','jaw'],motion:'clip',clipIndex:0,requestedMs:4000,baseColor:{result:'visible'}})
  expect(data.clipDurationSeconds).toBeCloseTo(4.1)
  expect(data.loadToReadyMs).toBeGreaterThan(0)
  expect(data.views.map(row=>row.mode)).toEqual(['textured','solid','wireframe'])
  for (const {motion,idle,images} of data.views) {
    expect(motion.frames).toBeGreaterThan(0)
    expect(motion.elapsedMs).toBeGreaterThanOrEqual(4000)
    expect(motion.p95FrameMs).toBeGreaterThan(0)
    expect(motion.minWidth).toBeGreaterThan(0)
    expect(motion.minHeight).toBeGreaterThan(0)
    expect(motion.maxWidth).toBeGreaterThanOrEqual(motion.minWidth)
    expect(motion.maxHeight).toBeGreaterThanOrEqual(motion.minHeight)
    expect(idle.frames).toBe(0)
    expect(idle.width*idle.height).toBeGreaterThan(0)
    for (const image of Object.values(images)) expect(image.result).toBe('visible')
  }
  expect(data.views[0].images.neutral.meanLuma).toBeGreaterThan(16)
  await expect(page.locator('#shading')).toHaveValue('textured')
  await expect(page.locator('#pose')).toHaveValue('neutral')
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
  const loss=await page.locator('.kf-canvas').evaluate(canvas=>{
    const extension=canvas.getContext('webgl2').getExtension('WEBGL_lose_context')
    extension?.loseContext()
    return !!extension
  })
  if (loss) {
    await expect(page.locator('#status')).toContainText('context was lost')
    await expect(page.locator('#run')).toBeDisabled()
    await expect(page.locator('#save')).toBeDisabled()
    await expect(page.locator('#sample')).toBeVisible()
  }
  expect(issues).toEqual([])
})

test('device check keeps file and clip names local and discards results on replacement or resize',async({page})=>{
  const issues=await open(page)
  const input=page.locator('input[type=file]')
  await input.setInputFiles({name:'private-asset-17.glb',mimeType:'model/gltf-binary',
    buffer:clips([['private-first',1,[0]],['private-motion-29',2,[1]]])})
  const clip=page.locator('#clip')
  await expect(clip).toContainText('private-motion-29')
  await clip.selectOption('1')
  const data=await measure(page)
  expect(data).toMatchObject({source:'local',complete:true,motion:'clip',clipIndex:1,clipDurationSeconds:2,webglFault:false})
  expect(JSON.stringify(data)).not.toMatch(/private|\.glb|userAgent|renderer|data:|base64|eyeLookUpLeft/i)
  await input.setInputFiles({name:'still.glb',mimeType:'model/gltf-binary',buffer:panel()})
  await expect(clip).toHaveValue('-1')
  await expect(page.locator('#save')).toBeDisabled()
  await page.getByRole('button',{name:'Run check'}).click()
  await expect(page.locator('#status')).toContainText('Measuring motion')
  await page.setViewportSize({width:844,height:390})
  await expect(page.locator('#status')).toContainText('changed size')
  await expect(page.locator('#save')).toBeDisabled()
  expect(issues).toEqual([])
})
