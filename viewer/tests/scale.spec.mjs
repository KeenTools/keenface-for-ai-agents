// SPDX-License-Identifier: Apache-2.0
import { test, expect } from '@playwright/test'
import { panel } from './fixture.mjs'
import { png } from '../model/pack.mjs'

const model = panel().toString('base64')
const plain = panel({maps:false}).toString('base64')
const image = png(8,8,()=>[42,62,81],3).toString('base64')

async function mount(page,options={}) {
  await page.goto('/frame.html')
  for (const url of ['/photo.css','/settings.css']) await page.addStyleTag({url})
  await page.evaluate(async ([model,plain,image,options])=>{
    const {createPhotoViewer}=await import('./photo.js')
    const {mountSettings}=await import('./settings.js')
    const host=document.querySelector('main')
    host.hidden=true
    const v=createPhotoViewer(host,{openFile:true,settingsPanel:mountSettings,pixelRatio:.5,transitions:false,...options})
    const root=v.canvas.parentElement
    const unpack=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0)).buffer
    const next=()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))
    const resize=async(w,h)=>{
      host.hidden=!w||!h
      host.style.width=w+'px'
      host.style.height=h+'px'
      await next()
      return parseFloat(getComputedStyle(root).getPropertyValue('--unit'))
    }
    const pairs=(thumbnails)=>v.setPhotos({items:[0,1,2].map(photo=>({photo,image_size:[8,8],
      intrinsics:{fx:5,fy:6,cx:4,cy:4},camera_to_world:[[1,0,0,0],[0,1,0,0],[0,0,1,5],[0,0,0,1]]}))},
      [0,1,2].map(()=>new Blob([unpack(image)])),{view:'2d',thumbnails})
    await v.load(unpack(model))
    Object.assign(window,{v,root,resize,next,pairs,model:unpack(model),plain:unpack(plain)})
  },[model,plain,image,options])
}

test('external content box controls discrete sizes, including hidden mounts and very asymmetric hosts',async({page})=>{
  test.setTimeout(60_000)
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  await mount(page)
  const sizes=[
    [240,180,32],[320,240,32],[375,667,40],[712,568,40],[800,640,40],[1366,768,48],
    [1920,1080,48],[2560,1440,56],[3840,2160,68],[3840,300,40],[320,2560,40],[4096,240,32],
  ]
  const results=await page.evaluate(async sizes=>{
    const result=[]
    const rect=s=>root.querySelector(s).getBoundingClientRect()
    const gear=root.querySelector('[data-action=settings]')
    await pairs()
    for(const [w,h] of sizes) {
      const unit=await resize(w,h)
      const before=rect('[data-mode=solid]'), rail=rect('.kf-rail')
      const svg=rect('[data-action=settings] svg')
      const strip=rect('.kf-strip'),wipe=rect('.kf-wipe')
      const font=parseFloat(getComputedStyle(root.querySelector('[data-view="3d"]')).fontSize)
      gear.click()
      await next()
      const split=rect('.kf-settings'), canvas=rect('.kf-canvas')
      const gearSize=parseFloat(getComputedStyle(root).getPropertyValue('--unit'))
      const footerWidth=rect('[data-do=Export]').width
      const clipped=root.querySelector('.kf-settings').scrollWidth>split.width+1
      root.querySelector('[data-do=close]').click()
      await next()
      result.push({unit,gearSize,footerWidth,clipped,font,icon:svg.width,button:before.width===unit &&
        before.height===unit,ok:rail.x>=0 && rail.right<=w && Math.abs(rail.y+rail.height/2-h/2)<.6 &&
        strip.width>=unit && wipe.width>=49.9 && split.right<=w+1 && split.bottom<=h+1 &&
        canvas.width>0 && canvas.height>0 && (canvas.right<=split.x+1 || canvas.bottom<=split.y+1)})
    }
    return result
  },sizes)
  for(const [i,s] of results.entries()) {
    const [, ,unit]=sizes[i]
    expect(s,JSON.stringify([sizes[i],s])).toMatchObject({unit,gearSize:unit,button:true,ok:true,clipped:false})
    expect(s.footerWidth).toBeGreaterThanOrEqual(40)
    expect(s.icon).toBeGreaterThanOrEqual(unit*.49)
    expect(s.font).toBeGreaterThanOrEqual(unit*.32)
  }
  expect(errors).toEqual([])
})

test('small resize noise, adding maps, photos or a settings dock never flip control size',async({page})=>{
  test.setTimeout(60_000)
  await mount(page)
  const result=await page.evaluate(async()=>{
    const observations=[]
    for(const [threshold,small,large] of [[260,32,40],[700,40,48],[1200,48,56],[1800,56,68]]) {
      for(const [start,expected] of [[threshold-44,small],[threshold+44,large]]) {
        const readings=[]
        for(const h of [start,threshold-.25,threshold+1,threshold-3,threshold+4])
          readings.push(await resize(threshold+120,h))
        observations.push(readings.every(x=>x===expected))
      }
    }
    for (const [h,expected] of [[250,32],[260,40]]) {
      await resize(0,0)
      observations.push(await resize(340,h)===expected)
    }
    await resize(1366,768)
    await v.load(plain)
    await pairs()
    await v.setView('3d')
    await v.load(model)
    await pairs()
    root.querySelector('[data-action=settings]').click()
    await next()
    observations.push(root.querySelector('[data-mode=solid]').offsetWidth===48)
    return observations
  })
  expect(result.every(Boolean),JSON.stringify(result)).toBe(true)
})

for (const touch of [false,true]) test.describe(touch?'coarse input':'fine input',()=>{
  test.use({hasTouch:touch,deviceScaleFactor:1.25})
  test('folded maps and the settings footer stay reachable on short photo stages',async({page})=>{
    await mount(page)
    await page.evaluate(async()=>{ await resize(240,180); await pairs() })
    for (const [w,h] of [[240,180],[256,192],[320,240],[375,290]]) {
      await page.evaluate(([w,h])=>resize(w,h),[w,h])
      const click=loc=>touch?loc.tap():loc.click()
      const maps=page.locator('[data-action=maps]')
      await click(maps)
      const missed=await page.locator('.kf-maps button:visible').evaluateAll(nodes=>nodes.filter(b=>{
        const r=b.getBoundingClientRect()
        return !b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))
      }).map(b=>b.ariaLabel))
      expect(missed,w+'×'+h).toEqual([])
      await click(page.locator('[data-mode=normal]'))
      await click(page.locator('[data-action=settings]'))
      const button=page.locator('[data-do=Import]')
      await button.scrollIntoViewIfNeeded()
      expect(await button.evaluate(b=>{
        const r=b.getBoundingClientRect()
        return b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))
      })).toBe(true)
      await click(page.locator('[data-do=close]'))
    }
  })
})

test('a same-size parent window can host an independently sized frame',async ({page})=>{
  await page.setViewportSize({width:1366,height:768})
  await page.goto('/iframe.html')
  const frame=page.frameLocator('iframe')
  await expect(frame.locator('[data-mode=textured]')).toHaveCSS('width','48px')
  for (const [width,height,size] of [[320,240,32],[712,568,40],[1366,768,48]]) {
    await page.locator('iframe').evaluate((el,[w,h])=>{el.style.width=w+'px';el.style.height=h+'px'},[width,height])
    await expect(frame.locator('[data-mode=textured]')).toHaveCSS('width',size+'px')
  }
})

test('host form data, validity and submission stay independent of all viewer controls',async({page})=>{
  await page.goto('/frame.html')
  for (const url of ['/photo.css','/settings.css']) await page.addStyleTag({url})
  await page.evaluate(async()=>{
    const {createPhotoViewer}=await import('./photo.js')
    const {mountSettings}=await import('./settings.js')
    const form=document.createElement('form'),host=document.querySelector('main')
    form.innerHTML='<input name="outside" required value="A"><button>Submit</button>'
    host.before(form)
    form.append(host)
    host.style.height='500px'
    window.submits=0
    form.addEventListener('submit',e=>{ e.preventDefault(); submits++ })
    window.inspectHost=()=>[form.elements.length,form.checkValidity(),[...new FormData(form)],submits]
    window.events=[]
    window.v=createPhotoViewer(host,{openFile:true,settingsPanel:mountSettings,
      onSettingsChange:settings=>events.push(settings.lighting.exposure)})
  })
  const check=async()=>expect(await page.evaluate(()=>inspectHost())).toEqual([2,true,[['outside','A']],0])
  await check()
  await page.locator('[data-action=settings]').click()
  const exposure=page.locator('[data-field=exposure] input[type=number]')
  await exposure.fill('1')
  await exposure.press('Enter')
  await check()
  await exposure.fill('9')
  await check()
  await page.getByRole('radio',{name:'Scene'}).check()
  await page.getByRole('radio',{name:'Custom'}).check()
  await page.locator('[data-field=wireframeColor] input[type=text]').press('Enter')
  await check()
  const choose=page.waitForEvent('filechooser')
  await page.locator('[data-do=Import]').click()
  const picker=await choose
  await check()
  await picker.setFiles([])
  await page.locator('[data-do=close]').click()
  await check()
  expect(await page.evaluate(()=>events)).toEqual([1,1])
  await page.evaluate(()=>v.destroy())
  await check()
})

test('the texture gallery leaves the photo, wipe and navigation unchanged',async({page})=>{
  await mount(page,{wheel:'always'})
  await page.evaluate(async()=>{ await resize(375,290); await pairs(); v.setWipe(.42); await next() })
  const trigger=page.locator('[data-action=maps]'), tip=page.locator('.kf-sources')
  const state=()=>page.evaluate(()=>[v.camera,v.photoState,v.mode,v.frames])
  const before=await state()
  await trigger.click()
  await page.locator('[data-mode=baseColor]').hover()
  await tip.locator('[data-source="0"]').click()
  const row=tip.locator('.kf-source-row')
  await row.hover()
  await page.mouse.wheel(0,200)
  await page.mouse.down()
  await page.mouse.move(230,110,{steps:5})
  await page.mouse.up()
  await page.keyboard.press('ArrowRight')
  await expect(tip).toHaveAttribute('data-detail','0')
  expect(await state()).toEqual(before)
  await tip.locator('[data-close]').click()
  await tip.locator('[data-close]').click()
  await page.keyboard.press('Escape')
  await page.locator('.kf-wipe').press('ArrowRight')
  expect(await page.evaluate(()=>v.photoState.wipe)).toBeCloseTo(.43)
  await page.locator('[data-view="3d"]').click()
  await expect(page.locator('.kf-wipe')).toBeHidden()
})

test('expanding a nine-map stage never folds it twice or replaces focused Normal',async({page})=>{
  await mount(page)
  const bytes=panel({edit(j){
    j.materials[0].occlusionTexture={index:0}
    j.materials[0].emissiveTexture={index:0}
  }})
  const results=await page.evaluate(async text=>{
    await resize(960,840)
    await v.load(Uint8Array.from(atob(text),c=>c.charCodeAt(0)).buffer)
    const normal=root.querySelector('[data-mode=normal]')
    normal.focus()
    const readings=[]
    for(const h of [600,680,699,710,715,716,717,750,777,778,810]) {
      await resize(960,h)
      readings.push(root.hasAttribute('data-fold'))
    }
    return {readings,focus:normal===document.activeElement,count:root.querySelectorAll('.kf-maps button:not([hidden])').length}
  },bytes.toString('base64'))
  expect(results.count).toBe(9)
  expect(results.readings.map(Number).join('')).toMatch(/^1+0+$/)
  expect(results.focus).toBe(true)
  await page.evaluate(async()=>{ await resize(620,520); root.querySelector('[data-action=settings]').click();await next() })
  const maps=page.locator('[data-action=maps]')
  await maps.click()
  await expect(page.locator('.kf-maps')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(maps).toBeFocused()
  await expect(page.locator('.kf-settings')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('.kf-settings')).toBeHidden()
})

const anchors=['top-left','top','top-right','right','bottom-right','bottom','bottom-left','left']
test('live anchors preserve the scene and keyboard focus and reset only the view',async({page})=>{
  await page.setViewportSize({width:980,height:780})
  await mount(page,{positions:{reset:'top-left',open:'bottom-left'}})
  const result=await page.evaluate(async anchors=>{
    await resize(960,740)
    await next() // settle the resize paint before counting placement changes
    const reset=root.querySelector('[data-action=reset]')
    reset.focus()
    const saved=v.exportSettings(), frames=v.frames, model=v.model
    const first=v.positions.reset
    const missed=[]
    for (const point of anchors) {
      const other=point.startsWith('bottom')?'top':'bottom'
      const config={reset:point,open:other,info:other,shading:other,fullscreen:other,help:other,settings:other}
      v.setPositions(config)
      config.reset='changed'
      const {x,y,width,height}=reset.getBoundingClientRect()
      const cx=x+width/2,cy=y+height/2
      const okX=point.endsWith('left')?cx<55:point.endsWith('right')?cx>905:Math.abs(cx-480)<1
      const okY=point.startsWith('top')?cy<55:point.startsWith('bottom')?cy>685:Math.abs(cy-370)<1
      if (!okX||!okY||v.positions.reset!==point||reset!==document.activeElement||
          !reset.contains(document.elementFromPoint(cx,cy))) missed.push(point)
    }
    const before=v.positions
    const bad=[{reset:'center'},{wipe:'left'},{open:3},{reset:null},[],false,{__proto__:{},open:'top'},
      {get reset(){throw Error('must not evaluate getters')}}]
    let rejected=0
    for (const p of bad) {
      try { v.setPositions(p) } catch (e) { if (e.code==='positions'&&v.positions===before) rejected++ }
    }
    await next()
    const preserved=model===v.model&&v.frames===frames&&saved===v.exportSettings()
    v.setPositions(null)
    const clean=!root.hasAttribute('data-positioned')&&!root.querySelector('[data-placed],.kf-bases')&&
      !root.querySelector('.kf-caption').style.visibility&&!Object.keys(v.positions).length
    window.homeCamera=v.camera
    v.rotate(25,-10)
    v.zoom(1.7)
    return {first,missed,preserved,clean,rejected,frozen:Object.isFrozen(before),zoom:v.camera.zoom}
  },anchors)
  expect(result).toMatchObject({first:'top-left',missed:[],preserved:true,clean:true,rejected:8,frozen:true})
  expect(result.zoom).toBeGreaterThan(1)
  await page.locator('[data-action=reset]').press('Enter')
  expect(await page.evaluate(()=>[JSON.stringify(v.camera)===JSON.stringify(homeCamera),!!document.fullscreenElement])).toEqual([true,false])
})

for(const hasTouch of [true,false]) test.describe(hasTouch?'touch anchors':'mouse anchors',()=>{
  test.use({hasTouch,deviceScaleFactor:1.25,viewport:{width:980,height:820}})
  test('a shared anchor keeps all tools reachable across dock, fold and photo changes',async({page})=>{
    test.setTimeout(60_000)
    await mount(page)
    const misses=await page.evaluate(async anchors=>{
      const errors=[]
      const keys='open settings reset help fullscreen view photos shading wireframe solid textured maps info'.split(' ')
      const hit=(el)=>{
        const b=el.getBoundingClientRect()
        return el.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2))
      }
      const check=(point)=>{
        const items=root.querySelectorAll('.kf-tools>button,[data-action=open],.kf-rail>button,.kf-maps button,.kf-dim,.kf-strip,.kf-photos')
        for(const el of items) if(el.offsetWidth&&!hit(el)) errors.push([root.clientWidth,point,el.ariaLabel])
        if(!root.hasAttribute('data-positioned') || !hit(root.querySelector('.kf-wipe'))) errors.push([root.clientWidth,point,'handle'])
      }
      await pairs()
      for (const [w,h] of [[960,780],[320,240],[240,180],[375,667],[462,371],[712,568]]) {
        await resize(w,h)
        for(const point of anchors) {
          v.setPositions(Object.fromEntries(keys.map(k=>[k,point])))
          check(point)
        }
        v.setPositions({reset:'top-right',settings:'bottom-left',shading:'left',maps:'right'})
        check('spread')
        root.querySelector('[data-action=settings]').click()
        await next()
        for (const button of root.querySelectorAll('.kf-rail>button')) if(button.offsetWidth&&!hit(button)) errors.push([w,'panel',button.ariaLabel])
        root.querySelector('[data-do=close]').click()
        await next()
        v.setPositions({})
        if(root.querySelector('.kf-strip').style.getPropertyValue('--length')) errors.push([w,'length'])
      }
      await resize(320,240)
      v.setPositions({reset:'top-right',maps:'left'})
      v.setWipe(.23)
      v.zoom(2)
      v.pan(30,40)
      return errors
    },anchors)
    expect(misses).toEqual([])
    const click=loc=>hasTouch?loc.tap():loc.click()
    await click(page.locator('[data-action=reset]'))
    expect(await page.evaluate(()=>v.photoState)).toMatchObject({zoom:1,panX:0,panY:0,wipe:.23,view:'2d'})
    await click(page.locator('[data-action=maps]'))
    await click(page.locator('[data-mode=normal]'))
    expect(await page.evaluate(()=>v.mode)).toBe('normal')
    await expect(page.locator('.kf-maps')).toBeHidden()
  })
  test('a short settings dock never clips the folded rail or the index picker',async({page})=>{
    await mount(page)
    const clipped=await page.evaluate(async()=>{
      const failures=[]
      await resize(712,568)
      await pairs(false)
      for (const [w,h] of [[462,371],[532,374],[440,368],[440,316],[240,180],[250,259],[320,240]]) {
        await resize(w,h)
        const gear=root.querySelector('[data-action=settings]')
        for(const open of [false,true]) {
          if(open){gear.click();await next()}
          for(const el of root.querySelectorAll('.kf-rail>button,.kf-dim button,.kf-photos button,[data-action=open],.kf-wipe')){
            if(!el.offsetWidth)continue
            const r=el.getBoundingClientRect()
            if(r.top<-.5||r.bottom>root.clientHeight+.5||
                !el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))) failures.push([w,h,open,el.ariaLabel])
          }
        }
        root.querySelector('[data-do=close]').click()
        await next()
      }
      return failures
    })
    expect(clipped).toEqual([])
  })
})

test.describe('a photo stage with an open settings dock',()=>{
  test.use({hasTouch:true,viewport:{width:920,height:780}})
  test('the toolbar and photo controls follow the final inner height after consecutive resizes',async({page})=>{
    test.setTimeout(60_000)
    await mount(page)
    const overlaps=await page.evaluate(async()=>{
      const missed=[]
      window.addEventListener('error',e=>missed.push(e.message))
      for (const thumbnails of [undefined,false]) {
        await resize(712,568)
        await pairs(thumbnails)
        root.querySelector('[data-action=settings]').click()
        await next()
        for (const [w,h] of [[462,371],[512,512],[334,624],[512,310],[512,512],[712,568],[440,455],
          [420,640],[439,316],[320,850],[420,200],[900,630],[240,180],[0,0],[420,640]]) {
          await resize(w,h)
          await next()
          if (root.offsetHeight!==h || root.offsetWidth!==w) missed.push([w,h,'outer size'])
          if (w && w<560 && Math.abs(root.clientHeight-h*.49)>1) missed.push([w,h,'inner size'])
          if(root.clientHeight<210) continue
          const targets=root.querySelectorAll('.kf-tools>button,.kf-rail>button,.kf-strip,.kf-photos')
          const boxes=[]
          for(const el of targets){
            if (!el.offsetWidth) continue
            const r=el.getBoundingClientRect()
            if (!el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))||
              boxes.some(b=>Math.min(r.right,b.right)-Math.max(r.left,b.left)>.5&&
                Math.min(r.bottom,b.bottom)-Math.max(r.top,b.top)>.5)) missed.push([w,h,thumbnails,el.ariaLabel])
            boxes.push(r)
          }
        }
        root.querySelector('[data-do=close]').click()
        await next()
      }
      return missed
    })
    expect(overlaps).toEqual([])
  })
})

test('fullscreen with a dock follows the viewport and returns to the host',async({page})=>{
  await page.setViewportSize({width:1280,height:800})
  await mount(page,{positions:{reset:'top-right',fullscreen:'bottom-left'}})
  await page.evaluate(()=>resize(440,640))
  if (!await page.evaluate(()=>document.fullscreenEnabled)) {
    await expect(page.locator('[data-action=fullscreen]')).toBeHidden()
    return
  }
  await page.locator('[data-action=settings]').click()
  const dock=()=>page.evaluate(()=>root.dataset.settings)
  const toggle=page.locator('[data-action=fullscreen]')
  await expect.poll(dock).toBe('bottom')
  await toggle.click()
  await expect.poll(dock).toBe('side')
  await expect(toggle).toHaveAccessibleName('Exit fullscreen')
  expect(await page.evaluate(()=>root.offsetWidth===innerWidth&&root.offsetHeight===innerHeight)).toBe(true)
  await toggle.click()
  await expect.poll(dock).toBe('bottom')
  await expect(toggle).toHaveAccessibleName('Enter fullscreen')
  expect(await page.evaluate(()=>[root.offsetWidth,root.offsetHeight,root.clientHeight])).toEqual([440,640,314])
})
