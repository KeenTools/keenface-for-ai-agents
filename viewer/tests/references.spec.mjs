// SPDX-License-Identifier: Apache-2.0
import { test, expect } from '@playwright/test'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { png, pngChunk } from '../model/pack.mjs'
import { panel } from './fixture.mjs'
import { file, load, sandbox } from './browser.mjs'

const sizes = [[80,60],[31,123],[137,17],[2151,307],...[4,5,6,7,8,9].map(n=>[n*10,74])]
const images = sizes.map(([w,h],i)=>png(w,h,(x,y)=>[25+i*21,60+x%120,90+y%80],3))
const encoded = images.map(p=>p.toString('base64'))
const anchors = ['top-left','top','top-right','right','bottom-right','bottom','bottom-left','left']
const controls = page=>({
  button:page.getByRole('button',{name:'References',exact:true}),
  tip:page.getByRole('group',{name:'References',exact:true}),
  tile:i=>page.locator('[data-source="'+i+'"]'),
  row:page.locator('.kf-source-row'),
})

async function setup(page,options={},photo=false) {
  await sandbox(page)
  if (photo) await page.addStyleTag({url:'/photo.css'})
  await page.addStyleTag({url:'/settings.css'})
  await page.evaluate(async({data,options,photo})=>{
    viewer.destroy()
    const make = photo ? (await import('./photo.js')).createPhotoViewer : api.createViewer
    const {mountSettings} = await import('./settings.js')
    const files = data.map((s,i)=>new File([unpack(s)],'synthetic-'+i+'.png'))
    window.reads = []
    files.forEach((f,i)=>{
      const read=f.arrayBuffer.bind(f)
      f.arrayBuffer=()=>{ reads.push(i); return read() }
    })
    window.files = files
    viewer = make(document.querySelector('main'),{references:files.slice(),inertia:false,transitions:false,
      settingsPanel:mountSettings,...options})
    window.root = viewer.canvas.parentElement
    window.gl = viewer.canvas.getContext('webgl2')
    window.state = ()=>[viewer.frames,viewer.camera,viewer.mode,viewer.photoState,viewer.exportSettings(),gl.getError()]
  },{data:encoded,options,photo})
  const ui = controls(page)
  if (options.controls!==false) await expect(ui.button).toBeVisible()
  return ui
}

async function detail(tip,i) {
  const [w,h]=sizes[i]
  await expect(tip).toHaveAttribute('data-detail',String(i))
  const canvas=tip.getByRole('img',{name:'Reference '+(i+1),exact:true})
  await expect(canvas).toHaveAttribute('data-size',w+'×'+h)
  await expect(tip).toContainText(w+'×'+h)
  const box=await canvas.boundingBox()
  expect(Math.abs(box.width*h-box.height*w)/Math.max(w,h)).toBeLessThan(.06)
  expect(await canvas.evaluate(c=>Math.max(c.width,c.height))).toBeLessThanOrEqual(2048)
  expect(await canvas.evaluate(c=>c.getContext('2d').getImageData(0,0,1,1).data[0])).toBe(25+i*21)
}

test('only the cover is read before opening, even without a model, and browsing is local',async({page})=>{
  const {button,tip,tile,row} = await setup(page)
  const requests=[]
  page.on('request',req=>requests.push(req.resourceType()))
  await expect(button).toHaveAttribute('aria-expanded','false')
  expect(await page.evaluate(()=>[viewer.model,reads])).toEqual([null,[0]])
  const before=await page.evaluate(()=>state())
  await button.press('Enter')
  await expect(tile(0)).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(button).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(tile(0)).toBeFocused()
  await expect(button).toHaveAttribute('aria-expanded','true')
  const visible=await row.evaluate(el=>Math.round(el.clientWidth/el.firstChild.offsetWidth))
  expect(visible).toBeGreaterThan(1)
  expect(visible).toBeLessThanOrEqual(6)
  await expect(tip.locator('canvas')).toHaveCount(visible)
  expect(await page.evaluate(()=>reads)).toEqual(Array.from({length:visible},(_,i)=>i))
  await row.hover()
  await page.mouse.wheel(0,250)
  await expect.poll(()=>row.evaluate(el=>el.scrollLeft)).toBeGreaterThan(0)
  await page.keyboard.press('End')
  await expect(tile(9)).toBeFocused()
  await page.keyboard.press('Space')
  await detail(tip,9)
  await page.keyboard.press('Home')
  await detail(tip,0)
  await page.keyboard.press('ArrowRight')
  await detail(tip,1)
  await row.hover()
  await page.mouse.wheel(0,100)
  await detail(tip,2)
  await tip.locator('[data-step="1"]').click()
  await detail(tip,3)
  await page.keyboard.press('Escape')
  await expect(tile(3)).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(button).toBeFocused()
  await expect(tip).toHaveCount(0)
  await button.click()
  await button.click()
  await expect(tip).toHaveCount(0)
  await button.click()
  await page.evaluate(()=>document.body.appendChild(document.createElement('button')).focus())
  await expect(tip).toHaveCount(0)
  expect(await page.evaluate(()=>state())).toEqual(before)
  expect(await page.locator('.kfv').evaluate(r=>r.outerHTML)).not.toContain('synthetic-')
  expect(requests).toEqual([])
})

test('keeps the orbit usable behind the strip, shares one gallery with maps and never draws for browsing',async({page})=>{
  await page.setViewportSize({width:980,height:800})
  const {button,tip,tile}=await setup(page)
  await load(page,panel())
  await page.evaluate(async()=>{viewer.setMode('solid');await frame();await frame()})
  const before=await page.evaluate(()=>state())
  await button.click()
  await tile(1).click()
  await detail(tip,1)
  await page.keyboard.press('Escape')
  await page.evaluate(async()=>{ viewer.setPositions({references:'bottom-left'});await frame() })
  await expect(tile(1)).toBeFocused()
  expect(await page.evaluate(()=>state())).toEqual(before)
  await page.mouse.click(401,382)
  await page.mouse.move(411,380)
  await page.mouse.down()
  await page.mouse.move(490,408,{steps:5})
  await page.mouse.up()
  await expect(tip).toBeVisible()
  expect(await page.evaluate(()=>viewer.camera)).not.toEqual(before[1])
  await page.keyboard.press('Escape')
  await expect(button).toBeFocused()
  await page.locator('[data-mode=baseColor]').hover()
  await expect(page.locator('.kf-sources')).toHaveAccessibleName('Base color textures')
  await button.click()
  await expect(page.locator('.kf-sources')).toHaveAccessibleName('References')
  await load(page,panel({maps:false,edit:(_,p)=>delete p.attributes.TEXCOORD_0}))
  await expect(tip).toBeVisible()
  await expect(page.locator('.kf-maps canvas')).toHaveCount(0)
  await tile(2).click()
  await detail(tip,2)
  expect(await page.evaluate(()=>gl.getError())).toBe(0)
})

test('reserves an adjacent pair on all edges, follows hidden tools and validates a frozen snapshot',async({page})=>{
  await page.setViewportSize({width:980,height:800})
  const {button,tip,tile}=await setup(page,{openFile:true,positions:{references:{relativeTo:'reset',side:'left'}}})
  const fallback=await button.boundingBox()
  expect(fallback.x+fallback.width).toBeLessThan(150)
  expect(fallback.y).toBeLessThan(40)
  await load(page,panel())
  await button.click()
  await page.keyboard.press('End')
  const failures=await page.evaluate(anchors=>{
    const errors=[]
    const ref=root.querySelector('[data-action=references]')
    for (const point of anchors) {
      const other=point.startsWith('bottom')?'top':'bottom'
      viewer.setPositions({references:point,settings:other,reset:other,help:other,fullscreen:other,open:other,shading:other})
      const {x,y,width,height}=ref.getBoundingClientRect()
      const cx=x+width/2,cy=y+height/2
      if (!(point.endsWith('left')?cx<55:point.endsWith('right')?cx>925:Math.abs(cx-490)<1) ||
          !(point.startsWith('top')?cy<55:point.startsWith('bottom')?cy>745:Math.abs(cy-400)<1))
        errors.push(point)
    }
    for (const key of ['open','settings','reset','help','fullscreen','solid','textured','wireframe','maps']) {
      const tool= key==='maps' ? root.querySelector('.kf-maps button:not([hidden])') :
        root.querySelector('[data-action="'+key+'"],[data-mode="'+key+'"]')
      if (!tool.offsetWidth && key==='fullscreen') continue
      for (const point of key==='reset'?anchors:['right','bottom-left']) for (const side of ['left','right']) {
        const location={relativeTo:key,side}
        viewer.setPositions({[key]:point,references:location})
        location.side='changed'
        const a=tool.getBoundingClientRect(),b=ref.getBoundingClientRect()
        const dx=(b.x-a.x)*(side==='right'?1:-1)
        if (Math.abs(b.y-a.y)>.1 || dx<a.width || dx>a.width+8 ||
          viewer.positions.references.side!==side || !Object.isFrozen(viewer.positions.references))
          errors.push([key,point,side,dx,b.y-a.y])
      }
    }
    const before=viewer.positions
    for (const references of [null,undefined,'center',{}, {relativeTo:'reset',side:'top'},
      {relativeTo:'references',side:'left'}, {relativeTo:'view',side:'left'},
      {relativeTo:'reset',side:'left',extra:true},{get relativeTo(){throw Error()},side:'left'}]) {
      try { viewer.setPositions({references});errors.push('accepted') }
      catch(e) { if (e.code!=='positions'||viewer.positions!==before) errors.push('validation') }
    }
    viewer.setPositions(null)
    return errors
  },anchors)
  expect(failures).toEqual([])
  await expect(tile(9)).toBeFocused()
  await tile(9).click()
  await page.setViewportSize({width:375,height:304})
  await detail(tip,9)
  await page.keyboard.press('Escape')
  await expect(tile(9)).toBeFocused()
})

test('rejects bad lists and unsafe stills, isolates a broken later image and retains no old canvases',async({page})=>{
  const {button,tip,tile}=await setup(page)
  const header = Buffer.from(images[0].subarray(16,29))
  const huge = (w,h)=>{
    header.writeUInt32BE(w)
    header.writeUInt32BE(h,4)
    return Buffer.concat([images[0].subarray(0,8),pngChunk('IHDR',header),images[0].subarray(33)])
  }
  const malformed=[huge(8193,1),huge(4097,4096),
    Buffer.concat([images[0].subarray(0,33),pngChunk('acTL',Buffer.alloc(8)),images[0].subarray(33)])]
  const bad = await page.evaluate(async buffers=>{
    const mb=new Blob([new Uint8Array(1024**2)]), max=new Blob(Array(16).fill(mb))
    const invalid=[42,{},[null],['not a file'],[new Blob()],Array(65).fill(files[0]),
      Array(9).fill(max),[new Blob([max,'!'])],new Array(1),
      [new File(['<svg/>'],'synthetic.svg',{type:'image/png'})],
      ...buffers.map(s=>[new Blob([unpack(s)])])]
    const failed=[]
    const decode=window.createImageBitmap
    let calls=0
    window.createImageBitmap=(...args)=>{ calls++;return decode(...args) }
    for (const [i,list] of invalid.entries()) {
      try { await viewer.setReferences(list); failed.push(i) }
      catch(e) { if (e.code!=='references' || /synthetic|svg/i.test(e.message)) failed.push(i) }
    }
    try { viewer.setSettings({references:files}); failed.push('settings') }
    catch(e) { if (e.code!=='settings') failed.push('error') }
    window.createImageBitmap=decode
    return {calls,failed}
  },malformed.map(b=>b.toString('base64')))
  expect(bad).toEqual({calls:0,failed:[]})
  const old=await button.locator('canvas').elementHandle()
  await page.evaluate(async()=>{
    const refs=[files[0],new Blob(['corrupt']),files[2]]
    const promise=viewer.setReferences(refs)
    refs.length=0
    await promise
  })
  expect(await old.evaluate(c=>[c.isConnected,c.width,c.height])).toEqual([false,0,0])
  await button.click()
  await expect(tile(1)).toHaveAccessibleName('Reference 2 · Unavailable')
  await tile(1).click()
  await expect(tip).toContainText('Unavailable')
  await page.keyboard.press('ArrowRight')
  await detail(tip,2)
  const large=await tip.locator('canvas').elementHandle()
  await page.evaluate(()=>viewer.setReferences([]))
  expect(await large.evaluate(c=>[c.isConnected,c.width,c.height])).toEqual([false,0,0])
  await expect(tip).toHaveCount(0)
  await expect(button).toHaveCount(0)
  await page.evaluate(()=>viewer.setReferences([files[1]]))
  await button.click()
  await expect(tip.locator('[data-step]:visible')).toHaveCount(0)
  await tile(0).click()
  await expect(tip.locator('canvas')).toHaveAttribute('data-size','31×123')
  await page.evaluate(()=>viewer.setReferences(null))
  await expect(button).toHaveCount(0)
  expect(await page.locator('.kf-bases').count()).toBe(0)
})

test('recovers from a bad initial cover, supports 64 slots and respects hidden controls',async({page})=>{
  await sandbox(page,{references:['invalid']})
  const {button,tip,tile}=controls(page)
  await expect(page.getByRole('alert')).toContainText('64')
  await expect(button).toHaveCount(0)
  await page.evaluate(async data=>{
    window.blob=new Blob([unpack(data)])
    await viewer.setReferences(Array(64).fill(blob))
  },encoded[0])
  await expect(page.getByRole('alert')).toHaveCount(0)
  await button.click()
  await page.keyboard.press('End')
  await expect(tile(63)).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(tip).toContainText('64 / 64')
  await expect(tip.locator('canvas')).toHaveAttribute('data-size','80×60')
  await page.evaluate(async()=>{
    viewer.destroy()
    // A rejected initial list must not post its warning after a synchronous clear.
    viewer=api.createViewer(document.querySelector('main'),{controls:false,references:[new Blob()]})
    await viewer.setReferences(null)
  })
  await expect(page.getByRole('alert')).toHaveCount(0)
  await page.evaluate(()=>viewer.setReferences([blob]))
  await expect(button).toHaveCount(0)
  await expect(tip).toHaveCount(0)
})

test('superseded decodes finish in one slot, release bitmaps and cannot resurrect the gallery',async({page})=>{
  await setup(page)
  const result=await page.evaluate(async()=>{
    const decode=window.createImageBitmap, close=ImageBitmap.prototype.close
    let active=0, peak=0, opened=0, closed=0, release, begin
    let started=new Promise(resolve=>{begin=resolve})
    window.createImageBitmap=async(...args)=>{
      peak=Math.max(peak,++active)
      const bitmap=await decode(...args)
      opened++
      if (begin) {
        const notify=begin
        begin=null
        await new Promise(resolve=>{release=resolve;notify()})
      }
      active--
      return bitmap
    }
    ImageBitmap.prototype.close=function(){closed++;return close.call(this)}
    const change=refs=>viewer.setReferences(refs).then(()=>'ok',e=>e.code==='disposed'?e.code:e.name)
    const first=change([files[1]])
    await started
    const second=change([files[2]])
    const third=change([files[3]])
    release()
    const statuses=await Promise.all([first,second,third])
    const cover=root.querySelector('[data-action=references] canvas')
    const size=cover.dataset.size
    started=new Promise(resolve=>{begin=resolve})
    root.querySelector('[data-action=references]').click()
    root.querySelector('[data-source]').click()
    await started
    const pending=change([files[4]])
    viewer.destroy()
    release()
    statuses.push(await pending,await change(null))
    await frame()
    return {statuses,size,peak,opened,closed,cover:cover.width,attached:root.isConnected,
      remaining:root.querySelectorAll('.kf-sources,[data-action=references] canvas').length}
  })
  expect(result).toEqual({statuses:['AbortError','AbortError','ok','AbortError','disposed'],size:'2151×307',
    peak:1,opened:3,closed:3,cover:0,attached:false,remaining:0})
})

test.describe('reference strip on a touch screen',()=>{
  test.use({hasTouch:true,reducedMotion:'reduce'})
  for (const [width,height] of [[240,180],[256,192],[375,304],[728,326]]) test('keeps the stage usable at '+width+'×'+height,async({page,browserName})=>{
    await page.setViewportSize({width,height})
    const {button,tip,row,tile}=await setup(page,{openFile:true,showInfo:false},true)
    await load(page,panel())
    await button.tap()
    if (width>=375) {
      const box=await tip.boundingBox()
      expect(box.y+box.height).toBeLessThan(height*.3)
      for (const el of await page.locator('.kf-rail button:visible,.kf-tools button:visible').all()) {
        expect(await el.evaluate(b=>{
          const r=b.getBoundingClientRect()
          return b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))
        })).toBe(true)
      }
    }
    await button.tap()
    await page.evaluate(async()=>{
      const item={image_size:[80,60],intrinsics:{fx:80,fy:80,cx:40,cy:30},
        camera_to_world:[[1,0,0,0],[0,1,0,0],[0,0,1,4],[0,0,0,1]]}
      await viewer.setReferences(Array.from({length:64},(_,i)=>files[i%files.length]))
      await viewer.setPhotos({items:[0,1,2].map(photo=>({...item,photo}))},Array(3).fill(files[0]),{view:'2d'})
      viewer.setWipe(.42)
      viewer.zoom(1.3)
      viewer.pan(.1,.2)
      await frame();await frame()
    })
    const before=await page.evaluate(()=>state())
    await button.tap()
    const covered=await page.evaluate(()=>{
      const tools=root.querySelectorAll('.kf-rail button,.kf-tools button,.kf-dim button,.kf-strip,[data-action=open]')
      return [...tools].filter(el=>{
        const b=el.getBoundingClientRect()
        return b.width && !el.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2))
      }).map(el=>el.ariaLabel)
    })
    expect(covered).toEqual([])
    const swipe=async()=>{
      const cdp=await page.context().newCDPSession(page)
      const box=await row.boundingBox()
      const send=(type,t)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:t===undefined?[]:
        [{x:box.x+t*box.width,y:box.y+box.height/2}]})
      await send('touchStart',.95)
      for (let i=1;i<=9;i++) await send('touchMove',.95-.1*i)
      await send('touchEnd')
      await cdp.detach()
    }
    const prev=tip.locator('[data-step="-1"]')
    await tip.locator('[data-step="1"]').tap()
    await expect(prev).toHaveAttribute('aria-disabled','false')
    await prev.tap()
    await expect(prev).toHaveAttribute('aria-disabled','true')
    if (browserName==='chromium') {
      await swipe()
      await expect.poll(()=>row.evaluate(el=>el.scrollLeft)).toBeGreaterThan(0)
      await expect(tip).not.toHaveAttribute('data-detail')
      await expect(prev).toHaveAttribute('aria-disabled','false')
      await row.evaluate(el=>el.scrollLeft=0)
    }
    await tile(0).tap()
    await detail(tip,0)
    if (browserName==='chromium') await swipe()
    else await tip.locator('[data-step="1"]').tap()
    await detail(tip,1)
    await tip.locator('[data-close]').tap()
    await expect(tile(1)).toBeFocused()
    await tip.locator('[data-close]').tap()
    await expect(button).toBeFocused()
    expect(await page.evaluate(()=>state())).toEqual(before)
  })
})

for (const name of ['Viewer','Match']) test('offline '+name+' has a separate local picker and clears references on a new local GLB',async({page})=>{
  const network=[],errors=[]
  page.on('request',req=>{ if (/^https?:/.test(req.url())) network.push(req.resourceType()) })
  page.on('pageerror',e=>errors.push(e.name))
  await page.emulateMedia({reducedMotion:'reduce'})
  await page.goto(pathToFileURL(resolve('dist/KeenFace-'+name+'.html')).href)
  const {button,tip,tile}=controls(page)
  await expect(page.locator('.kfv[data-ready]')).toBeVisible()
  await expect(button).toHaveCount(0)
  if (name==='Match') await expect(page.locator('.kf-strip canvas')).toHaveCount(3)
  await page.locator('[data-action=settings]').click()
  await page.getByRole('radio',{name:'Scene'}).check()
  const choose=async()=>{
    const request=page.waitForEvent('filechooser')
    await page.getByRole('button',{name:'Choose references'}).click()
    const picker=await request
    expect(picker.isMultiple()).toBe(true)
    await picker.setFiles(images.slice(0,3).map((buffer,i)=>({name:'sample-'+i+'.png',mimeType:'image/png',buffer})))
    await expect(button).toHaveAttribute('data-count','3')
  }
  await choose()
  await page.getByRole('button',{name:'Remove references'}).click()
  await expect(button).toHaveCount(0)
  await choose()
  await page.locator('[data-do=close]').click()
  await button.click()
  await tile(1).click()
  await detail(tip,1)
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  if (name==='Match') await expect(page.locator('.kf-strip canvas')).toHaveCount(3)
  const input=page.locator('.kfv > input[type=file]')
  await input.setInputFiles(file(Buffer.from([0])))
  await expect(page.locator('.kf-error')).toBeVisible()
  await expect(button).toBeVisible()
  await input.setInputFiles(file(panel({maps:false})))
  await expect(button).toHaveCount(0)
  await expect(page.locator('.kf-error')).toBeHidden()
  expect({network,errors}).toEqual({network:[],errors:[]})
})
