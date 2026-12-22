// SPDX-License-Identifier: Apache-2.0
import { expect, test } from '@playwright/test'
import { gray } from './fixture.mjs'
import { denseSPZ4, examples, image, sky, splat, spz } from './media-fixtures.mjs'
import { png } from '../model/pack.mjs'

async function open(page) {
  await page.goto('/frame.html')
  await page.evaluate(async () => {
    const {createMediaViewer,identifyMedia} = await import('./media.js')
    const canvas = document.createElement('canvas')
    canvas.width=320
    canvas.height=240
    document.querySelector('main').append(canvas)
    window.events=[]
    window.canvas=canvas
    window.asset=(encoded,name)=>new File([Uint8Array.from(atob(encoded),c=>c.charCodeAt(0))],name)
    window.media=createMediaViewer(canvas,{wheel:'always',onChange:state=>events.push(state)})
    window.identifyMedia=identifyMedia
    window.gl=canvas.getContext('webgl2')
    window.pixel=(x=.5,y=.5)=>{
      const p=new Uint8Array(4)
      gl.readPixels(Math.floor(x*canvas.width),Math.floor(y*canvas.height),1,1,gl.RGBA,gl.UNSIGNED_BYTE,p)
      if (gl.getError()!==gl.NO_ERROR) throw new Error('Media draw failed')
      return [...p]
    }
    window.frame=()=>new Promise(requestAnimationFrame)
    window.key=name=>canvas.dispatchEvent(new KeyboardEvent('keydown',{key:name,cancelable:true}))
    window.violations=[]
    document.addEventListener('securitypolicyviolation',e=>violations.push(e.blockedURI))
  })
}

test('displays local panoramas, all SPZ revisions, raw SPLAT and Gaussian PLY in WebGL 2',async({page})=>{
  await open(page)
  const requests=[]
  page.on('request',req=>requests.push(req.url()))
  const result=await page.evaluate(async files=>{
    const images={}
    for (const [name,encoded] of Object.entries(files)) {
      const file=asset(encoded,name)
      const input=await identifyMedia([file])
      const info=await media.load(input)
      images[name]={kind:info.kind,count:info.count,center:pixel(),side:pixel(.7),top:pixel(.5,.8)}
    }
    media.setAppearance({performance:false})
    await frame()
    const direct= pixel()
    for (let i=0;i<15;i++) key('ArrowRight')
    await frame()
    const reverse=pixel()
    media.destroy()
    return {images,direct,reverse,violations}
  },examples)
  for (const [name,{kind,count,center,side,top}] of Object.entries(result.images)) {
    const panorama=name.startsWith('sky.')
    expect(kind,name).toBe(panorama?'panorama':'splat')
    expect(count,name).toBe(panorama?0:1)
    expect(center[0],name).toBeGreaterThan(180)
    expect(center[1],name).toBeLessThan(90)
    if (!panorama) expect(side[0],name).toBeGreaterThan(top[0]+25)
  }
  expect(result.reverse[0]).toBeGreaterThan(result.direct[0]+90)
  expect(requests).toEqual([])
  expect(result.violations).toEqual([])
})

test('AVIF surfaces and panoramas use native still decoding with an explicit unsupported-format error',async({page})=>{
  await open(page)
  const result=await page.evaluate(async encoded=>{
    const tile=asset(encoded,'tile.avif')
    const input=await identifyMedia([tile])
    let native=false
    try {
      const bitmap=await createImageBitmap(new Blob([tile],{type:'image/avif'}))
      bitmap.close()
      native=true
    } catch { /* AVIF availability depends on the browser and operating system. */ }
    try {
      const material=await media.load(input)
      const panorama=await media.load(tile)
      return {native,material,panorama,center:pixel()}
    } catch (e) { return {native,error:e.code} }
    finally { media.destroy() }
  },gray)
  if (!result.native) {
    expect(result.error).toBe('avif')
    return
  }
  expect(result.material).toMatchObject({kind:'material',maps:['baseColor'],width:4,height:4})
  expect(result.panorama).toMatchObject({kind:'panorama',format:'avif',width:4,height:4})
  for (const value of result.center.slice(0,3)) expect(Math.abs(value-128)).toBeLessThan(4)
})

test('a large SPZ reports the original count and keeps only a bounded preview',async({page})=>{
  await open(page)
  // Transparent records avoid overdraw from half a million coincident points.
  const result=await page.evaluate(async ({large,small})=>{
    const model=await media.load(asset(large,'large.spz'))
    media.setAppearance({performance:false})
    const active=media.state.appearance.performance
    const after=await media.load(asset(small,'small.spz'))
    const full=media.state.appearance.performance
    media.destroy()
    return {model,active,after,full}
  },{large:denseSPZ4(2_281_943,0).toString('base64'),small:examples['v3.spz']})
  expect(result.model).toMatchObject({count:2_281_943,visible:500_000,previewOnly:true})
  expect(result.active).toBe(true)
  expect(result.after).toMatchObject({count:1,visible:1,previewOnly:false})
  expect(result.full).toBe(false)
})

test('orbit sorts Gaussian layers back to front and a reset restores the original pixel',async({page})=>{
  await open(page)
  const data = Buffer.concat([splat(.15),splat(-.15,[3,10,240])]).toString('base64')
  const result=await page.evaluate(async encoded=>{
    await media.load(asset(encoded,'layers.splat'))
    const front=pixel()
    for (let i=0;i<15;i++) key('ArrowLeft')
    await frame()
    const back=pixel()
    key('Home')
    await frame()
    const reset=pixel()
    media.destroy()
    return {front,back,reset}
  },data)
  expect(result.front[0]).toBeGreaterThan(220)
  expect(result.back[2]).toBeGreaterThan(220)
  expect(result.reset).toEqual(result.front)
})

test('a splat pivot uses capture coordinates and horizon lock resets camera roll',async({page})=>{
  await open(page)
  const data = Buffer.concat([splat(.15),splat(-.15,[3,10,240])]).toString('base64')
  const result=await page.evaluate(async ({data,sky})=>{
    await media.load(asset(data,'layers.splat'))
    const start=media.state.camera
    const hit=media.pickPivot(.5,.5)
    const miss=media.pickPivot(0,0)
    const front=media.state.camera
    media.setPivot([.1,.05,0])
    const manual=media.state.camera
    media.setPivot(null)
    const cleared=media.state.camera.pivot
    const failures=[]
    function error(fn) { try { fn() } catch (e) { failures.push(e.code) } }
    error(()=>media.setPivot([NaN,0,0]))
    error(()=>media.pickPivot(1,1.1))
    error(()=>media.setRoll(45))
    media.reset()
    media.setAppearance({horizonLock:false})
    media.setRoll(90)
    const banked=media.state.camera.roll
    await frame()
    const wide=pixel(.7), tall=pixel(.5,.8)
    media.setAppearance({horizonLock:true})
    const level=media.state.camera.roll
    media.setPivot([0,.05,0])
    media.setAppearance({cameraMode:'fly'})
    const fly=media.state.camera
    media.reset()
    const reset=media.state.camera
    const mode=media.state.appearance.cameraMode
    await media.load(asset(sky,'sky.png'))
    error(()=>media.setPivot(null))
    const panorama=media.state.camera
    media.destroy()
    return {start,hit,miss,front,manual,cleared,failures,banked,wide,tall,level,fly,reset,mode,panorama}
  },{data,sky:examples['sky.png']})
  expect(result.hit).toBe(true)
  expect(result.miss).toBe(false)
  expect(result.front.pivot[2]).toBeCloseTo(.15)
  expect(result.manual.pivot[0]).toBeCloseTo(.1)
  expect(result.manual.direction[0]).toBeGreaterThan(0)
  expect(result.manual.position[2]).toBeCloseTo(result.start.position[2])
  expect(result.cleared).toBeNull()
  expect(result.failures).toEqual(['camera','camera','camera','camera'])
  expect(result.banked).toBe(90)
  expect(result.tall[0]).toBeGreaterThan(result.wide[0]+25)
  expect(result.level).toBe(0)
  expect(result.fly.pivot[1]).toBeCloseTo(.05)
  expect(result.fly.position[2]).toBeCloseTo(result.start.position[2])
  expect(result.reset).toEqual(result.start)
  expect(result.mode).toBe('fly')
  expect(result.panorama).toBeNull()
})

test('a splat pose opens on the correct side, resets and stays local to the capture',async({page})=>{
  await open(page)
  const data=Buffer.concat([splat(.4),splat(-.4,[4,15,230])]).toString('base64')
  const result=await page.evaluate(async({data,sky})=>{
    const file=asset(data,'room.splat')
    const camera={position:[0,0,0],direction:[0,0,20],fov:83}
    const pending=media.load(file,{camera})
    camera.position[0]=100
    camera.direction[2]=-1
    const model=await pending
    const initial={...media.state.camera,mode:media.state.appearance.cameraMode,color:pixel()}
    media.setAppearance({horizonLock:false})
    media.setRoll(45)
    media.setPivot([.1,0,0])
    media.setCamera('center')
    await frame()
    const inside={...media.state.camera,locked:media.state.appearance.horizonLock,color:pixel()}
    const failures=[]
    try { media.setCamera({...camera,position:[0,0,0],direction:[0,0,0]}) } catch(e) { failures.push(e.code) }
    try { media.setCamera(camera) } catch(e) { failures.push(e.code) }
    try { await media.load(file,{camera}) } catch(e) { failures.push(e.code) }
    try { await media.load(asset(sky,'sky.png'),{camera:'center'}) } catch(e) { failures.push(e.code) }
    const intact=media.state.model===model && media.state.camera.fov===75
    const hit=media.pickPivot(.5,.5)
    const pivot=media.state.camera.pivot
    media.setAppearance({cameraMode:'orbit'})
    const orbit=media.state.camera
    media.setCamera({position:[0,0,0],direction:[1,0,0]})
    const custom=media.state.camera
    media.reset()
    const reset={...media.state.camera,mode:media.state.appearance.cameraMode}
    await media.load(file,{camera:'center'})
    const center=media.state.camera
    await media.load(file)
    const replacement={...media.state.camera,mode:media.state.appearance.cameraMode}
    await media.load(asset(sky,'sky.png'))
    try { media.setCamera('center') } catch(e) { failures.push(e.code) }
    media.destroy()
    return {initial,inside,intact,failures,hit,pivot,orbit,custom,reset,center,replacement}
  },{data,sky:examples['sky.png']})
  expect(result.initial).toMatchObject({position:[0,0,0],fov:83,mode:'fly'})
  expect(result.initial.direction[2]).toBeCloseTo(1)
  expect(result.initial.color[0]).toBeGreaterThan(180)
  expect(result.inside).toMatchObject({position:[0,0,0],fov:75,pivot:null,roll:0,locked:false})
  expect(result.inside.color[2]).toBeGreaterThan(180)
  expect(result.intact).toBe(true)
  expect(result.failures).toEqual(Array(5).fill('camera'))
  expect(result.hit).toBe(true)
  expect(result.pivot[2]).toBeCloseTo(-.4)
  expect(result.orbit.fov).toBe(38)
  expect(result.orbit.position[2]).toBeCloseTo(0)
  expect(result.custom.direction[0]).toBeCloseTo(1)
  expect(result.reset).toMatchObject({fov:38,pivot:null,roll:0,mode:'orbit'})
  expect(result.reset.position[2]).toBeGreaterThan(.4)
  expect(result.center).toMatchObject({position:[0,0,0],fov:75})
  expect(result.replacement).toEqual(result.reset)
})

test('a splat up axis corrects the first draw and controls without rolling the camera',async({page})=>{
  await open(page)
  const red=splat(-1), blue=splat(-1,[4,15,230])
  red.writeFloatLE(.32,4)
  blue.writeFloatLE(-.32,4)
  const result=await page.evaluate(async data=>{
    const file=asset(data,'vertical.splat')
    const up=[0,-2,0]
    const pending=media.load(file,{camera:{position:[0,0,0],direction:[0,0,-1],up,fov:90}})
    up[1]=1
    await pending
    const first={camera:media.state.camera,locked:media.state.appearance.horizonLock,top:pixel(.5,.66)}
    media.setCameraUp([0,1,0])
    await frame()
    const corrected={camera:media.state.camera,top:pixel(.5,.66)}
    media.setCameraUp([0,-1,0])
    canvas.focus()
    for (const type of ['keydown','keyup']) canvas.dispatchEvent(new KeyboardEvent(type,{code:'Space'}))
    key('ArrowRight')
    key('ArrowUp')
    const moved=media.state.camera
    media.reset()
    const reset={...media.state.camera,mode:media.state.appearance.cameraMode}
    media.setCamera('center')
    const center=media.state.camera
    await media.load(file)
    const replacement=media.state.camera
    media.destroy()
    return {first,corrected,moved,reset,center,replacement}
  },Buffer.concat([red,blue]).toString('base64'))
  expect(result.first.locked).toBe(true)
  expect(result.first.camera).toMatchObject({up:[0,-1,0],roll:0,fov:90})
  expect(result.first.top[2]).toBeGreaterThan(180)
  expect(result.corrected.top[0]).toBeGreaterThan(180)
  expect(result.corrected.camera).toMatchObject({up:[0,1,0],position:[0,0,0],roll:0,fov:90})
  expect(result.moved.position[1]).toBeLessThan(0)
  expect(result.moved.direction[0]).toBeLessThan(0)
  expect(result.moved.direction[1]).toBeLessThan(0)
  expect(result.reset).toMatchObject({mode:'orbit',up:[0,-1,0],roll:0})
  expect(result.center.up).toEqual([0,-1,0])
  expect(result.replacement.up).toEqual([0,1,0])
})

test('fly keys require focus and stop on release, blur, replacement and teardown',async({page})=>{
  await open(page)
  const start=await page.evaluate(async encoded=>{
    window.capture=asset(encoded,'flight.splat')
    await media.load(capture)
    media.setAppearance({cameraMode:'fly'})
    const draw=gl.drawElementsInstanced.bind(gl)
    window.draws=0
    gl.drawElementsInstanced=(...args)=>{ draws++;return draw(...args) }
    canvas.blur()
    return media.state.camera
  },examples['red.splat'])
  const camera=()=>page.evaluate(()=>media.state.camera)
  const assertIdle=async()=>{
    const [before,after]=await page.evaluate(async()=>{
      await frame()
      const before=draws
      await frame()
      await frame()
      return [before,draws]
    })
    expect(after).toBe(before)
  }
  await page.keyboard.press('w')
  expect(await camera()).toEqual(start)
  await page.evaluate(()=>canvas.focus())
  await page.keyboard.press('q')
  expect((await camera()).roll).toBe(0)
  await page.keyboard.down('w')
  const moving=await page.evaluate(async()=>{
    const first=media.state.camera.position[2], n=draws
    await frame()
    await frame()
    return {first,last:media.state.camera.position[2],frames:draws-n}
  })
  expect(moving.first).toBeLessThan(start.position[2])
  expect(moving.last).toBeLessThan(moving.first)
  expect(moving.frames).toBeGreaterThanOrEqual(2)
  await page.keyboard.up('w')
  await assertIdle()
  await page.keyboard.press('Space')
  expect((await camera()).position[1]).toBeGreaterThan(0)
  await page.evaluate(()=>media.setAppearance({horizonLock:false}))
  await page.keyboard.press('q')
  expect((await camera()).roll).toBeGreaterThan(0)
  await page.keyboard.down('a')
  await page.evaluate(()=>canvas.blur())
  expect((await camera()).position[0]).toBeLessThan(0)
  await assertIdle()
  await page.keyboard.up('a')
  await page.evaluate(()=>canvas.focus())
  await page.keyboard.down('s')
  await page.evaluate(async()=>{ await media.load(capture) })
  expect(await camera()).toEqual(start)
  await assertIdle()
  await page.keyboard.up('s')
  await page.keyboard.down('d')
  await page.evaluate(()=>media.destroy())
  await page.keyboard.up('d')
  await assertIdle()
  expect(await camera()).toBeNull()
  expect(await page.evaluate(()=>canvas.getAttribute('tabindex'))).toBeNull()
})

test('a custom title preserves the splat format and a blur releases pointer capture',async({page})=>{
  await open(page)
  const info=await page.evaluate(async encoded=>{
    canvas.addEventListener('pointerdown',e=>{window.pointer=e.pointerId},{once:true})
    return media.load(asset(encoded,'sample.splat'),{name:'Capture'})
  },examples['red.splat'])
  expect(info).toMatchObject({name:'Capture',format:'splat',kind:'splat'})
  await page.locator('canvas').hover()
  await page.mouse.down()
  expect(await page.evaluate(()=>canvas.hasPointerCapture(pointer))).toBe(true)
  const released=await page.evaluate(()=>{
    canvas.blur()
    return {held:canvas.hasPointerCapture(pointer),dragging:'dragging' in canvas.dataset,pose:media.state.camera}
  })
  expect(released.held).toBe(false)
  expect(released.dragging).toBe(false)
  await page.mouse.move(80,60)
  await page.mouse.up()
  expect(await page.evaluate(()=>media.state.camera)).toEqual(released.pose)
  await page.evaluate(()=>media.destroy())
})

test('material maps, four shapes, exposure, panorama rotation and event-driven redraw',async({page})=>{
  await open(page)
  const result=await page.evaluate(async ({texture,sky,orm})=>{
    const tile=asset(texture,'oak_albedo.png'), room=asset(sky,'room.png')
    await media.load(await identifyMedia([tile,asset(orm,'oak_ORM.png')]))
    const defaults=media.state.appearance
    const names=media.state.model.maps
    const shapes=[]
    for (const shape of ['sphere','box','cylinder','plane']) {
      media.setAppearance({shape,tiling:2,metallic:.15,roughness:.7,occlusion:.8,environment:1.5})
      await frame()
      shapes.push(pixel())
    }
    await media.load(room)
    const center=pixel()
    for (let i=0;i<7;i++) key('ArrowLeft')
    await frame()
    const side=pixel()
    media.reset()
    media.setAppearance({exposure:.25})
    await frame()
    const dark=pixel()
    const draw=gl.drawElements.bind(gl)
    let draws=0
    gl.drawElements=(...args)=>{ draws++;return draw(...args) }
    for (let i=0;i<10;i++) media.setAppearance({exposure:1+i/10})
    await frame()
    const changed=draws
    await frame()
    await frame()
    const idle=draws
    media.destroy()
    return {defaults,names,shapes,center,side,dark,changed,idle}
  },{texture:image.toString('base64'),sky:sky.toString('base64'),
    orm:png(4,4,()=>[255,160,20],3).toString('base64')})
  expect(result.defaults.metallic).toBe(1)
  expect(result.defaults.roughness).toBe(1)
  expect(result.names).toEqual(['baseColor','orm'])
  for (const [r,g,b] of result.shapes) expect(r).toBeGreaterThan(Math.max(g,b)+50)
  expect(result.center[0]).toBeGreaterThan(200)
  expect(result.side[2]).toBeGreaterThan(180)
  expect(result.dark[0]).toBeLessThan(160)
  expect(result.changed).toBe(1)
  expect(result.idle).toBe(result.changed)
})

test('failed and superseded loads preserve the previous model, teardown closes its bitmaps',async({page})=>{
  await open(page)
  const result=await page.evaluate(async encoded=>{
    const close=ImageBitmap.prototype.close
    let released=0
    ImageBitmap.prototype.close=function(){ released++; return close.call(this) }
    const good=asset(encoded,'sky.png')
    await media.load(good)
    const before=media.state
    const failures=[]
    try { await media.load(new Blob(['bad media'])) } catch (e) { failures.push(e.name) }
    try { media.setAppearance({exposure:Infinity}) } catch (e) { failures.push(e.code) }
    const intact=media.state.model===before.model && media.state.appearance===before.appearance
    const upload=media.load(good).catch(e=>e.name)
    await media.load(good,{name:'replacement'})
    failures.push(await upload)
    const abort=new AbortController()
    abort.abort()
    try { await media.load(good,{signal:abort.signal}) } catch (e) { failures.push(e.name) }
    const last=media.state.model.name
    media.destroy()
    media.destroy()
    try { await media.load(good) } catch (e) { failures.push(e.code) }
    return {intact,failures,last,released,final:events.at(-1),tab:canvas.getAttribute('tabindex')}
  },sky.toString('base64'))
  expect(result.failures).toEqual(['MediaError','settings','AbortError','AbortError','disposed'])
  expect(result.intact).toBe(true)
  expect(result.last).toBe('replacement')
  expect(result.released).toBeGreaterThanOrEqual(2)
  expect(result.tab).toBeNull()
  expect(result.final).toMatchObject({model:null,loading:false,destroyed:true})
})

for (const name of ['KeenFace-Viewer.html','KeenFace-Match.html']) {
  test(name+' opens SPZ locally and returns to the existing model',async({page})=>{
    await page.goto('/'+name)
    await expect(page.locator('.kfv')).toBeVisible()
    const requests=[]
    page.on('request',req=>requests.push(req.url()))
    const upload=page.locator('.kfv input[type=file]').first()
    await upload.setInputFiles({name:'one.spz',mimeType:'application/octet-stream',buffer:spz(4)})
    const dialog=page.getByRole('dialog',{name:'Media preview'})
    await expect(dialog.getByRole('heading')).toHaveText('Gaussian splats')
    await expect(dialog.locator('header span')).toHaveText('1 of 1 splats')
    await dialog.locator('[name=performance]').uncheck()
    const pick=dialog.getByRole('button',{name:'Pick pivot'})
    const clear=dialog.getByRole('button',{name:'Clear pivot'})
    await pick.click()
    await expect(dialog.getByRole('status')).toContainText('Escape cancels')
    await page.keyboard.press('Escape')
    await expect(pick).toBeVisible()
    await pick.click()
    if (name==='KeenFace-Viewer.html') await dialog.locator('canvas').click()
    else await page.keyboard.press('Enter')
    await expect(clear).toBeVisible()
    await clear.click()
    await expect(clear).toBeHidden()
    const axis=dialog.getByRole('combobox',{name:'Up axis'})
    await axis.selectOption('0,-1,0')
    await expect(dialog.locator('[name=cameraMode]')).toHaveValue('orbit')
    const inside=dialog.getByRole('button',{name:'Fly from center'})
    await inside.click()
    await expect(dialog.locator('[name=cameraMode]')).toHaveValue('fly')
    await expect(dialog.locator('canvas')).toBeFocused()
    await page.keyboard.press('Home')
    await expect(dialog.locator('[name=cameraMode]')).toHaveValue('orbit')
    await expect(axis).toHaveValue('0,-1,0')
    await axis.selectOption('0,0,1')
    await expect(axis).toHaveValue('0,0,1')
    await dialog.locator('[name=horizonLock]').uncheck()
    await expect(dialog.locator('[name=roll]')).toBeVisible()
    await dialog.locator('[name=cameraMode]').selectOption('fly')
    await expect(dialog.locator('section p')).toContainText('WASD')
    await dialog.locator('canvas').focus()
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    // Hold the first material read to exercise the loading state even for a tiny PNG.
    await page.evaluate(()=>{
      const read=File.prototype.arrayBuffer
      const gate=new Promise(resolve=>{ window.resumeMedia=resolve })
      File.prototype.arrayBuffer=function(){
        if (this.name!=='tile_roughness.png') return read.call(this)
        File.prototype.arrayBuffer=read
        return gate.then(()=>read.call(this))
      }
    })
    await upload.setInputFiles({name:'tile_roughness.png',mimeType:'image/png',buffer:image})
    const display=dialog.getByRole('button',{name:'Display'})
    await expect(display).toBeDisabled()
    await expect(dialog.locator('section')).toBeHidden()
    await page.evaluate(()=>window.resumeMedia())
    await expect(display).toBeEnabled()
    await expect(dialog.getByRole('heading')).toHaveText('Material')
    await expect(inside).toBeHidden()
    await expect(axis).toBeHidden()
    await expect(dialog.locator('section p')).toHaveText('Maps · roughness')
    await dialog.getByRole('button',{name:'View as panorama'}).click()
    await expect(dialog.getByRole('heading')).toHaveText('360° panorama')
    await dialog.getByRole('button',{name:'View as material'}).click()
    await expect(dialog.locator('section p')).toHaveText('Maps · roughness')
    await dialog.locator('[data-do=back]').click()
    await expect(dialog).toHaveCount(0)
    await expect(page.locator('.kfv')).toBeVisible()
    expect(requests).toEqual([])
  })
}
