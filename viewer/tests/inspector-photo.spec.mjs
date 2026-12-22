// SPDX-License-Identifier: Apache-2.0
import { test, expect } from '@playwright/test'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

test.use({hasTouch:true,reducedMotion:'reduce'})

test('Match keeps the photo strip and both docks usable in a small touch frame',async ({page})=>{
  await page.goto(pathToFileURL(resolve('dist/KeenFace-Match.html')).href)
  const strip=page.locator('.kf-strip')
  const visibleControls=async () => {
    await expect(strip.locator('canvas')).toHaveCount(3)
    await expect.poll(()=>page.locator('.kfv').evaluate(root=>{
      const stage=root.getBoundingClientRect()
      const strip=root.querySelector('.kf-strip')
      const row=strip.getBoundingClientRect()
      const tools=root.querySelector('.kf-tools').getBoundingClientRect()
      const problems=[]
      if (strip.scrollWidth>strip.clientWidth+1) problems.push('clipped thumbnails')
      if (tools.x<row.right && row.x<tools.right && tools.y<row.bottom && row.y<tools.bottom)
        problems.push('toolbar overlaps the strip')
      for (const button of root.querySelectorAll('.kf-tools>button,.kf-rail>button,.kf-dim button,.kf-strip button,[data-action=open]')) {
        const rect=button.getBoundingClientRect()
        if (!rect.width) continue
        if (rect.left<stage.left || rect.top<stage.top || rect.right>stage.right+.5 || rect.bottom>stage.bottom+.5 ||
            !button.contains(document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2)))
          problems.push(button.getAttribute('aria-label'))
      }
      return problems
    })).toEqual([])
  }
  for (const [width,height] of [[320,480],[240,180]]) {
    await page.setViewportSize({width,height})
    await visibleControls()
    for (const [action,dock,control,close] of [
      ['inspect','.kf-inspector','[data-ki=isolate]','[data-ki=close]'],
      ['settings','.kf-settings','[data-do=Export]','[data-do=close]'],
    ]) {
      await page.locator('[data-action='+action+']').tap()
      const panel=page.locator(dock)
      await expect(panel).toBeVisible()
      if (action==='inspect') await expect(panel.locator('.ki-camera')).toBeHidden()
      if (width===320) await visibleControls()
      else await expect(strip).toBeHidden()
      const last=panel.locator(control).last()
      await last.scrollIntoViewIfNeeded()
      await last.tap({trial:true})
      expect(await panel.evaluate(el=>{
        const body=el.querySelector('.ki-scroll,.ks-scroll')
        return (el.scrollTop>0 || body.scrollTop>0) && el.scrollWidth<=el.clientWidth+1
      })).toBe(true)
      await panel.locator(close).tap()
      await expect(panel).toBeHidden()
      await visibleControls()
    }
  }
})
