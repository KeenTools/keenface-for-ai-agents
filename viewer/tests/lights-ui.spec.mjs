// SPDX-License-Identifier: Apache-2.0
import { test, expect } from '@playwright/test'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { readFile } from 'node:fs/promises'
import { png } from '../model/pack.mjs'

const toggle = page => page.getByRole('button',{ name:'Settings', exact:true })
const panel = page => page.getByRole('region',{ name:'Settings' })

test('lighting edits every source, copies its settings and resets all lights', async ({page}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator,'clipboard',{ value:{ async writeText(json) { window.copied = json } } })
  })
  await page.goto('/')
  await expect(page.locator('[data-example]')).toBeVisible()
  await toggle(page).press('Enter')
  await expect(toggle(page)).toHaveAttribute('aria-expanded','true')
  await expect(page.getByRole('button',{name:'Close settings'})).toBeFocused()
  const copy = async () => {
    await page.getByRole('button',{name:'Copy',exact:true}).click()
    await expect(panel(page).getByRole('status')).toHaveText('Copied')
    return page.evaluate(() => JSON.parse(window.copied).lighting)
  }
  const initial = await copy()
  expect(Object.keys(initial).sort()).toEqual(['ambient','exposure','fill','key','rim'])
  const number = name => panel(page).getByRole('spinbutton',{name})
  const slider = name => panel(page).getByRole('slider',{name})
  await slider('Exposure').press('ArrowRight')
  await number('Ambient').fill('0.28')
  await number('Intensity').fill('22.5')
  await panel(page).getByLabel('Color hex').fill('#ABCDEF')
  await panel(page).getByRole('radio',{name:'Key'}).press('ArrowRight')
  await expect(panel(page).getByRole('radio',{name:'Fill'})).toBeChecked()
  await expect(slider('Intensity')).toHaveValue(String(initial.fill.intensity))
  await number('Azimuth').fill('-48')
  await number('Elevation').fill('12')
  await number('Distance').fill('3.8')
  await panel(page).getByRole('radio',{name:'Rim'}).check()
  await slider('Shadow').press('Home')
  await slider('Size').press('End')
  await number('Intensity').fill('201')
  await number('Intensity').press('Tab')
  await expect(number('Intensity')).toHaveValue(String(initial.rim.intensity))
  expect(await copy()).toEqual({
    exposure:.1, ambient:.28,
    key:{ ...initial.key, intensity:22.5, color:'#abcdef' },
    fill:{ ...initial.fill, azimuth:-48, elevation:12, distance:3.8 },
    rim:{ ...initial.rim, shadow:0, size:90 },
  })
  await panel(page).getByRole('button',{name:'Reset settings'}).click()
  expect(await copy()).toEqual(initial)
  await page.keyboard.press('Escape')
  await expect(panel(page)).toBeHidden()
  await expect(toggle(page)).toBeFocused()
  await expect(page.locator('[data-example]')).toBeVisible()
})

test('offline manual copy survives a denied clipboard under the standalone CSP', async ({page}) => {
  const network = [], faults = []
  page.on('request', request => { if (/^https?:/.test(request.url())) network.push(request.url()) })
  page.on('pageerror', error => faults.push(error.message))
  await page.addInitScript(() => {
    window.violations = []
    document.addEventListener('securitypolicyviolation', event => window.violations.push(event.violatedDirective))
    Object.defineProperty(navigator,'clipboard',{ value:{ async writeText() { throw Error('Denied') } } })
  })
  await page.goto(pathToFileURL(resolve('dist/KeenFace-Viewer.html')).href)
  await toggle(page).click()
  await panel(page).getByRole('slider',{name:'Exposure'}).press('Home')
  await page.getByRole('button',{name:'Copy',exact:true}).click()
  const box = page.getByRole('textbox',{name:'Copy this settings JSON'})
  await expect(box).toBeFocused()
  expect(await box.evaluate(t => t.selectionStart === 0 && t.selectionEnd === t.value.length)).toBe(true)
  expect(JSON.parse(await box.inputValue()).lighting.exposure).toBe(-3)
  await panel(page).getByRole('slider',{name:'Exposure'}).press('End')
  await expect(box).toBeHidden()
  expect(await page.evaluate(() => window.violations)).toEqual([])
  expect(network).toEqual([])
  expect(faults).toEqual([])
})

test('paired clipboard and file controls move the same settings in the offline photo viewer',async({page})=>{
  const errors=[],network=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.on('request',req=>{ if (/^https?:/.test(req.url())) network.push(req.url()) })
  await page.addInitScript(()=>{
    window.violations=[]
    document.addEventListener('securitypolicyviolation',e=>violations.push(e.violatedDirective))
    window.operations=[]
    Object.defineProperty(navigator,'clipboard',{value:{
      async writeText(json){ window.operations.push('copy');window.copied=json },
      async readText(){ window.operations.push('paste');return window.copied },
    }})
  })
  await page.goto(pathToFileURL(resolve('dist/KeenFace-Match.html')).href)
  await expect(page.locator('.kf-strip canvas')).toHaveCount(3)
  await toggle(page).click()
  const ui=panel(page)
  const button=name=>ui.getByRole('button',{name,exact:true})
  const radio=name=>ui.getByRole('radio',{name,exact:true})
  const picker=async (name,file)=>{
    const request=page.waitForEvent('filechooser')
    await button(name).click()
    await (await request).setFiles(file)
  }
  await expect(ui.locator('footer button')).toHaveText(['Copy','Export','Paste','Import'])
  await radio('Color').check()
  await radio('Reinhard').check()
  await ui.getByRole('spinbutton',{name:'Saturation value'}).fill('1.43')
  const cube=Buffer.from('TITLE "private"\nLUT_1D_SIZE 2\n0 0 0\n.7 .9 1')
  await picker('Load .cube',{name:'private.cube',mimeType:'text/plain',buffer:cube})
  await expect(button('Remove LUT')).toBeVisible()
  await radio('Scene').check()
  await radio('Custom').check()
  await ui.getByLabel('Wire hex').fill('#ad3579')
  await expect(radio('Adaptive')).toBeChecked()
  await ui.getByRole('slider',{name:'Opacity'}).press('ArrowLeft')
  await ui.getByRole('spinbutton',{name:/Width value/}).fill('2.25')
  await radio('Fixed').check()
  await radio('Transparent').check()
  await picker('Choose image',{name:'private.png',mimeType:'image/png',buffer:png(12,12,()=>[20,110,120],3)})
  await expect(button('Remove image')).toBeVisible()
  await expect(page.locator('.kfv')).toHaveCSS('background-image',/blob:/)
  expect(await page.evaluate(()=>operations)).toEqual([])
  await button('Copy').click()
  const json=await page.evaluate(()=>window.copied)
  expect(json).not.toMatch(/private|blob:|file:|data:|http|camera|photo|\.glb/i)
  expect(JSON.parse(json)).toMatchObject({background:'transparent',wireframeColor:'#ad3579',
    wireframeOpacity:.71,wireframeWidth:2.25,wireframeAdaptive:false,
    lut:{dimension:1,size:2},toneMapping:'reinhard',saturation:1.43})
  const downloaded=page.waitForEvent('download')
  await button('Export').click()
  const file=await downloaded
  expect(file.suggestedFilename()).toMatch(/\.json$/)
  expect(await readFile(await file.path(),'utf8')).toBe(json)
  await button('Reset settings').click()
  await expect(radio('Auto')).toBeChecked()
  await expect(radio('Adaptive')).toBeChecked()
  await expect(ui.getByRole('slider',{name:'Width'})).toHaveValue('1')
  await expect(ui.getByLabel('Opacity value')).toHaveValue('0.72')
  await button('Paste').click()
  await expect(ui.getByLabel('Wire hex')).toHaveValue('#ad3579')
  await expect(radio('Fixed')).toBeChecked()
  await expect(ui.getByRole('slider',{name:'Width'})).toHaveValue('2.25')
  await expect(button('Remove image')).toBeHidden()
  await expect(page.locator('.kfv')).toHaveCSS('background-color','rgba(0, 0, 0, 0)')
  await picker('Import',{name:'unknown.json',mimeType:'application/json',buffer:Buffer.from('{"version":2}')})
  await expect(ui.getByRole('status')).toContainText('Invalid')
  await expect(radio('Transparent')).toBeChecked()
  await button('Reset settings').click()
  await picker('Import',{name:file.suggestedFilename(),mimeType:'application/json',buffer:Buffer.from(json)})
  await expect(ui.getByRole('status')).toHaveText('Settings imported')
  await expect(ui.getByLabel('Opacity value')).toHaveValue('0.71')
  await expect(radio('Fixed')).toBeChecked()
  await expect(radio('Transparent')).toBeChecked()
  await ui.getByRole('radiogroup',{name:'Settings section'}).getByRole('radio',{name:'Color'}).check()
  await expect(radio('Reinhard')).toBeChecked()
  await expect(button('Remove LUT')).toBeVisible()
  await expect(page.locator('.kf-wipe')).toHaveAttribute('aria-valuenow','50')
  expect(await page.evaluate(()=>operations)).toEqual(['copy','paste'])
  expect(await page.evaluate(()=>violations)).toEqual([])
  expect(errors).toEqual([])
  expect(network).toEqual([])
})

test('the settings dock reserves its own space and leaves diagnostic modes intact', async ({page}) => {
  await page.goto('/')
  await page.getByRole('button',{name:'Clay'}).click()
  await toggle(page).click()
  await expect(page.locator('[data-mode=solid]')).toHaveAttribute('aria-pressed','true')
  await panel(page).getByRole('button',{name:'Preview in Material'}).click()
  await expect(page.locator('[data-mode=textured]')).toHaveAttribute('aria-pressed','true')
  for (const [width,height] of [[240,180],[320,240],[390,844],[440,300],[560,390],[800,640],[1200,800]]) {
    await page.setViewportSize({width,height})
    const ok = await panel(page).evaluate(async dock => {
      await new Promise(requestAnimationFrame)
      await new Promise(requestAnimationFrame)
      const box = dock.getBoundingClientRect()
      const canvas = document.querySelector('.kf-canvas').getBoundingClientRect()
      return box.right <= innerWidth + 1 && box.bottom <= innerHeight + 1 &&
        dock.scrollWidth === dock.clientWidth && canvas.width > 0 && canvas.height > 0 &&
        (canvas.right <= box.left + 1 || canvas.bottom <= box.top + 1)
    })
    expect(ok,width + '×' + height).toBe(true)
  }
  if (await page.evaluate(() => document.fullscreenEnabled)) {
    const fullscreen = page.locator('[data-action=fullscreen]')
    await fullscreen.click()
    await expect(fullscreen).toHaveAccessibleName('Exit fullscreen')
    await expect(panel(page)).toBeInViewport()
    await fullscreen.click()
    await expect(fullscreen).toHaveAccessibleName('Enter fullscreen')
  }
  await page.getByRole('button',{name:'Close settings'}).click()
  await expect(toggle(page)).toHaveAttribute('aria-expanded','false')
  await page.goto('/direct.html')
  await expect(page.locator('.kfv[data-ready]')).toBeVisible()
  await expect(toggle(page)).toHaveCount(0)
})

test.describe('touch lighting', () => {
  test.use({ hasTouch:true, viewport:{ width:390, height:844 } })
  test('small screens keep the preview, reset and close actions reachable', async ({page}) => {
    await page.goto('/')
    // The local example adds the inspect and reset buttons when its model
    // is ready. Tap the final toolbar, not the pre-load position.
    await expect(page.locator('[data-example]')).toBeVisible()
    await toggle(page).tap()
    await panel(page).getByRole('radio',{name:'Rim'}).tap()
    const intensity = panel(page).getByRole('slider',{name:'Intensity'})
    const initial = await intensity.inputValue()
    await intensity.tap()
    await expect(intensity).not.toHaveValue(initial)
    await page.setViewportSize({width:440,height:300})
    await panel(page).getByRole('button',{name:'Reset settings'}).tap()
    await expect(intensity).toHaveValue(initial)
    await panel(page).getByRole('radio',{name:'Scene'}).tap()
    await panel(page).getByRole('radio',{name:'Fixed'}).tap()
    const opacity = panel(page).getByRole('slider',{name:'Opacity'})
    await opacity.tap()
    await expect(opacity).not.toHaveValue('0.72')
    await expect(panel(page).getByRole('radio',{name:'Fixed'})).toBeChecked()
    await page.setViewportSize({width:320,height:240})
    await expect(page.locator('.kf-canvas')).toBeInViewport()
    await panel(page).getByRole('button',{name:'Close settings'}).tap()
    await expect(toggle(page)).toBeInViewport()
  })
})
