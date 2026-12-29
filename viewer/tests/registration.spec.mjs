// SPDX-License-Identifier: Apache-2.0
import { test, expect } from '@playwright/test'
import { panel } from './fixture.mjs'
import { png } from '../model/pack.mjs'

// A colored square and a photograph of the same target. Generate the photo
// independently by intersecting pixel rays with z = 0 in original GLB units.
const c = Math.cos(.39), s = Math.sin(.39)
const lens = {
  photo:0,image_size:[600,400],intrinsics:{fx:351,fy:388,cx:328,cy:171},
  camera_to_world:[[c,-s,0,.17],[s,c,0,-.11],[0,0,1,4],[0,0,0,1]],
}
const reference = png(600,400,(x,y)=>{
  const u = 4*(x+.5-328)/351, v = 4*(171-y-.5)/388
  const X = .17+c*u-s*v, Y = -.11+s*u+c*v
  return Math.abs(X-.12)<1.07 && Math.abs(Y+.09)<.84 ? [255,255,255] : [18,50,79]
},3)
const glb = panel({maps:false,edit(json,primitive){
  json.nodes[0].translation=[.12,-.09,0]
  json.nodes[0].scale=[1.07,.84,1]
  json.extensionsUsed=['KHR_materials_unlit']
  json.materials=[{extensions:{KHR_materials_unlit:{}},pbrMetallicRoughness:{baseColorFactor:[1,0,0,1]}}]
  primitive.material=0
}})

async function target(page,options={},embedded=false) {
  await page.goto('/frame.html')
  if (embedded) await page.locator('main').evaluate(el=>{el.style.width='640px';el.style.marginLeft='80px'})
  await page.addStyleTag({url:'/photo.css'})
  await page.evaluate(async ([model,photo,lens,options])=>{
    const {createPhotoViewer} = await import('./photo.js')
    const unpack = s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0)).buffer
    const viewer = window.viewer = createPhotoViewer(document.querySelector('main'),{
      view:'2d',transitions:false,wheel:'always',onFrame:b=>{ window.bounds=b },...options,
    })
    await viewer.load(unpack(model))
    window.draw = ()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
    window.lens = lens
    window.reference = unpack(photo)
    const reference = unpack(photo)
    const pending = viewer.setPhotos({items:[lens,null,{...lens,photo:2}]},[reference,null,new Blob([reference])])
    new Uint8Array(reference).fill(0)
    await pending
    window.webgl = viewer.canvas
  },[glb.toString('base64'),reference.toString('base64'),lens,options])
}

test('changing only framing never changes the material, relief, edges or maps at a fixed camera', async ({page})=>{
  await target(page)
  const result = await page.evaluate(async encoded=>{
    const bytes=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0)).buffer
    const gl=viewer.canvas.getContext('webgl2')
    const images=new Map(), samples={}
    for (const profile of ['object','portrait']) {
      const info=await viewer.load(bytes,{profile})
      if (viewer.mode!=='textured' || info.profile!==profile) throw Error('Wrong initial view')
      await viewer.setPhotos({items:[lens]},[reference])
      viewer.setWipe(1)
      for (const mode of info.modes) {
        viewer.setMode(mode)
        viewer.resize()
        await new Promise(requestAnimationFrame)
        const w=gl.drawingBufferWidth, h=gl.drawingBufferHeight
        const frame=new Uint8Array(w*h*4)
        gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,frame)
        if (gl.getError() || !frame.some((v,i)=>i%4===3 && v>0)) throw Error('Missing '+mode)
        if (profile==='object') images.set(mode,frame)
        else {
          const expected=images.get(mode)
          let worst=0
          for(let i=0;i<frame.length;i++) worst=Math.max(worst,Math.abs(expected[i]-frame[i]))
          samples[mode]=worst
        }
      }
    }
    return samples
  },panel().toString('base64'))
  expect(result).toHaveProperty('wireframe')
  expect(result).toHaveProperty('normal')
  expect(result).toHaveProperty('textured')
  expect(result).toHaveProperty('solid')
  for (const [mode,delta] of Object.entries(result)) expect(delta,mode).toBeLessThanOrEqual(1)
})

async function screenshot(page,wipe) {
  await page.evaluate(async value=>{ viewer.setWipe(value); await draw() },wipe)
  return (await page.screenshot()).toString('base64')
}

async function checkRegistration(page) {
  const data = [await screenshot(page,0),await screenshot(page,1),await screenshot(page,.47)]
  const result = await page.evaluate(async sources=>{
    const bitmaps = await Promise.all(sources.map(s=>createImageBitmap(
      new Blob([Uint8Array.from(atob(s),c=>c.charCodeAt(0))],{type:'image/png'}))))
    const canvas = document.createElement('canvas')
    const w = canvas.width = bitmaps[0].width, h = canvas.height = bitmaps[0].height
    const ctx = canvas.getContext('2d',{willReadFrequently:true})
    const [photo,full,split]=bitmaps.map(bitmap=>{
      ctx.drawImage(bitmap,0,0)
      bitmap.close()
      return ctx.getImageData(0,0,w,h).data
    })
    let overlap=0,union=0,different=0
    const sum=[[0,0,0],[0,0,0]]
    for(let y=0;y<h;y++) for(let x=0;x<w;x++) {
      const p=4*(y*w+x)
      const white=photo[p]>136,red=full[p]>136&&full[p+1]<125
      if(white||red)union++
      if(white&&red)overlap++
      for(const [point,match] of [[sum[0],white],[sum[1],red]]) if(match) {
        point[0]+=x;point[1]+=y;point[2]++
      }
      // Verify the actual composited pixels, including the photo outside
      // the model silhouette and the entire unmodified right-hand side.
      if(Math.abs(x-.47*w)<2)continue
      const expected=x<.47*w?full:photo
      for(let i=p;i<p+3;i++) if(Math.abs(expected[i]-split[i])>2)different++
    }
    const center=sum.map(([x,y,n])=>[x/n,y/n])
    return {overlap:overlap/union,area:overlap/(w*h),different,
      delta:Math.hypot(center[0][0]-center[1][0],center[0][1]-center[1][1])}
  },data)
  expect(result.area).toBeGreaterThan(.035)
  expect(result.overlap).toBeGreaterThan(.982)
  expect(result.delta).toBeLessThan(1.3)
  expect(result.different).toBe(0)
}

for(const ratio of [1,2])test.describe('DPR '+ratio,()=>{
  test.use({deviceScaleFactor:ratio})
  test('WebGL and photo agree after crop, off-axis projection, pan, zoom and resize',async ({page})=>{
    await target(page,{controls:false})
    await page.setViewportSize({width:800,height:480})
    await checkRegistration(page)
    await page.setViewportSize({width:390,height:540})
    await page.evaluate(async()=>{viewer.zoom(1.34,.06,.03);viewer.pan(-.052,.075);await draw()})
    await checkRegistration(page)
    expect(await page.evaluate(()=>viewer.canvas===webgl&&webgl.getContext('webgl2').getError()===0)).toBe(true)
  })
})

test('drag and keyboard wipe span both edges without GPU work or lost pointer input',async ({page})=>{
  // Capture outside the embedded viewer but still inside the browser
  // viewport. Firefox automation drops events outside the native window.
  await page.setViewportSize({width:800,height:560})
  await target(page,{},true)
  const wipe = page.getByRole('slider',{name:'Model coverage'})
  const before=await page.evaluate(async()=>{await draw();return viewer.frames})
  await expect(wipe).toHaveAttribute('aria-valuenow','50')
  await page.mouse.move(412,235)
  await page.mouse.down()
  await page.mouse.move(783,249)
  await page.mouse.up()
  await expect(wipe).toHaveAttribute('aria-valuenow','100')
  await page.mouse.move(716,275)
  await page.mouse.down()
  await page.mouse.move(20,331)
  await page.mouse.up()
  await expect(wipe).toHaveAttribute('aria-valuenow','0')
  await wipe.press('ArrowRight')
  await wipe.press('PageUp')
  await expect(wipe).toHaveAttribute('aria-valuenow','11')
  await wipe.press('End')
  await wipe.press('Shift+ArrowLeft')
  await expect(wipe).toHaveAttribute('aria-valuenow','90')
  await wipe.press('Home')
  expect(await page.evaluate(async()=>{await draw();return viewer.frames})).toBe(before)
  // Even a fully masked WebGL layer must continue accepting input.
  await page.mouse.move(360,300)
  await page.mouse.down()
  await page.mouse.move(410,268)
  await page.mouse.up()
  const pose=await page.evaluate(()=>viewer.photoState)
  expect(pose.panX).toBeCloseTo(50/640,4)
  expect(pose.panY).toBeCloseTo(-32/560,4)
  await page.mouse.wheel(0,-100)
  await expect.poll(()=>page.evaluate(()=>viewer.photoState.zoom)).toBeGreaterThan(1)
  await page.keyboard.press('Home')
  expect(await page.evaluate(()=>viewer.photoState)).toMatchObject({zoom:1,panX:0,panY:0})
})

test('navigation changes a whole pair and restores the original free camera on the same canvas',async ({page})=>{
  await target(page)
  const two = page.getByRole('radio',{name:'2D photo'}),three=page.getByRole('radio',{name:'3D orbit'})
  await expect(two).toBeChecked()
  await two.press('ArrowRight')
  await expect(three).toBeChecked()
  await expect(three).toBeFocused()
  await expect(page.locator('.kf-wipe')).toBeHidden()
  const pose=await page.evaluate(()=>{ viewer.rotate(42,-9);viewer.zoom(1.4);return viewer.camera })
  await three.press('ArrowLeft')
  await expect(two).toBeChecked()
  await page.evaluate(()=>{viewer.pan(.04,.03);viewer.zoom(2);viewer.setWipe(.66)})
  await page.locator('.kf-strip button').last().press('Enter')
  await expect.poll(()=>page.evaluate(()=>viewer.photoState.photo)).toBe(2)
  expect(await page.evaluate(()=>viewer.photoState)).toMatchObject({photos:[0,2],panX:0,panY:0,zoom:1,wipe:.66})
  await page.locator('.kf-strip button').last().press('ArrowLeft')
  await expect.poll(()=>page.evaluate(()=>viewer.photoState.photo)).toBe(0)
  await page.locator('.kf-canvas').press('w')
  await expect(page.locator('.kf-wipe')).toBeFocused()
  await page.keyboard.press('Escape')
  await page.keyboard.press('v')
  expect(await page.evaluate(()=>viewer.camera)).toEqual(pose)
  await expect(three).toBeChecked()
  expect(await page.evaluate(()=>viewer.canvas===webgl)).toBe(true)
})

test('changing the free pivot leaves the calibrated pixels, crop, wipe and presets alone',async({page})=>{
  await target(page,{controls:false})
  const result=await page.evaluate(async()=>{
    await viewer.setView('3d')
    viewer.rotate(12,-5)
    viewer.zoom(1.25)
    await draw()
    const camera=viewer.camera, settings=viewer.exportSettings()
    await viewer.setView('2d')
    viewer.setWipe(.42)
    viewer.zoom(1.3,.04,.05)
    viewer.pan(-.02,.08)
    await draw()
    const state=viewer.photoState, count=viewer.frames
    const photo=viewer.canvas.parentElement.querySelector('.kf-source')
    const transform=photo.style.transform
    viewer.setCenter([.34,-.16,.5])
    await draw()
    const quiet=viewer.frames===count && !('pivot' in bounds)
    const preserved=JSON.stringify(viewer.photoState)===JSON.stringify(state) &&
      photo.isConnected && photo.style.transform===transform && viewer.exportSettings()===settings
    viewer.reset()
    await viewer.setView('3d')
    const resumed=JSON.stringify(camera)===JSON.stringify(viewer.camera) && !!bounds.pivot
    viewer.rotate(22,5)
    await draw()
    const pivot=bounds.pivot
    await viewer.setView('2d')
    const flat=!('pivot' in bounds)
    await viewer.setView('3d')
    return {quiet,preserved,resumed,flat,center:viewer.center,point:viewer.centerPoint,
      stable:JSON.stringify(pivot)===JSON.stringify(bounds.pivot),wipe:viewer.photoState.wipe}
  })
  expect(result).toEqual({quiet:true,preserved:true,resumed:true,flat:true,stable:true,
    center:[.34,-.16,.5],point:[.34,-.16,.5],wipe:.42})
  await page.evaluate(async()=>{ await viewer.setView('2d');await draw() })
  await checkRegistration(page)
})

test('photo strokes use the photo zoom and leave the plate, divider and free orbit alone',async ({page})=>{
  await target(page,{appearance:{wireframeColor:'#e54c13',wireframeWidth:2,wireframeOpacity:.48}})
  const out=await page.evaluate(async()=>{
    await viewer.setView('3d')
    viewer.zoom(2)
    viewer.setMode('wireframe')
    await viewer.setView('2d')
    viewer.setWipe(.42)
    const gl=viewer.canvas.getContext('webgl2')
    const pixels=new Uint8Array(gl.drawingBufferWidth*gl.drawingBufferHeight*4)
    const read=async patch=>{
      viewer.setSettings(patch)
      viewer.resize()
      await new Promise(requestAnimationFrame)
      gl.readPixels(0,0,gl.drawingBufferWidth,gl.drawingBufferHeight,gl.RGBA,gl.UNSIGNED_BYTE,pixels)
      return pixels.reduce((sum,c,i)=>sum+(i%4===3?c:0),0)
    }
    const home=await read({wireframeAdaptive:true}), base=await read({wireframeAdaptive:false})
    viewer.zoom(.5)
    const fixed=await read({}), adaptive=await read({wireframeAdaptive:true})
    const plate=document.querySelector('.kf-source'), transform=plate.style.transform
    const hidden=await read({wireframeOpacity:0})
    const stable=plate.isConnected && plate.style.transform===transform
    viewer.reset()
    const reset=await read({wireframeOpacity:.48})
    return {home,base,fixed,adaptive,hidden,reset,stable,zoom:viewer.camera.zoom,photo:viewer.photoState}
  })
  expect(out).toMatchObject({hidden:0,stable:true,zoom:2,photo:{zoom:1,wipe:.42,photo:0}})
  expect(out.home).toBeGreaterThan(0)
  expect(out.base/out.home).toBeCloseTo(1,3)
  expect(out.reset/out.home).toBeCloseTo(1,3)
  expect(out.adaptive).toBeGreaterThan(0)
  expect(out.adaptive).toBeLessThan(out.fixed*.6)
})

test('a divider without pointer capture releases a local drag at the edge',async ({page})=>{
  const errors=[]
  page.on('pageerror',error=>errors.push(error.name))
  await target(page)
  const result=await page.locator('.kf-wipe').evaluate(divider=>{
    divider.setPointerCapture=()=>{ throw new DOMException('Unavailable','NotFoundError') }
    const send=(type,id,x)=>divider.dispatchEvent(new PointerEvent('pointer'+type,{
      pointerId:id,pointerType:'touch',isPrimary:true,bubbles:true,clientX:x,clientY:280,buttons:1,
    }))
    send('down',7,320)
    send('move',7,336)
    const moved=viewer.photoState.wipe
    send('leave',7,370)
    send('move',7,430)
    const stopped=viewer.photoState.wipe
    send('down',8,336)
    send('move',8,310)
    send('up',8,308)
    return {moved,stopped,next:viewer.photoState.wipe,held:divider.hasAttribute('data-dragging')}
  })
  expect(errors).toEqual([])
  expect(result).toEqual({moved:336/640,stopped:336/640,next:308/640,held:false})
})

test('the wipe survives touch cancel, subsequent dragging and a two-finger pan and zoom',async ({page,browserName})=>{
  test.skip(browserName!=='chromium','Real touch injection requires Chromium CDP.')
  await target(page)
  const cdp=await page.context().newCDPSession(page)
  await cdp.send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:5})
  const send=(type,points)=>cdp.send('Input.dispatchTouchEvent',{
    type,touchPoints:points.map(([x,y],i)=>({x,y,id:i+1})),
  })
  await send('touchStart',[[310,290]])
  await send('touchMove',[[514,270]])
  await send('touchCancel',[])
  const wipe=page.locator('.kf-wipe')
  await expect(wipe).not.toHaveAttribute('data-dragging','')
  await send('touchStart',[[514,270]])
  await send('touchMove',[[2,302]])
  await send('touchEnd',[])
  await expect.poll(()=>page.evaluate(()=>viewer.photoState.wipe)).toBeLessThan(.01)
  await send('touchStart',[[220,300],[330,300]])
  await send('touchMove',[[180,320],[412,320]])
  await send('touchEnd',[])
  const pose=await page.evaluate(()=>viewer.photoState)
  expect(pose.zoom).toBeGreaterThan(1.55)
  expect(pose.panY).not.toBe(0)
  for (const zoom of [8,.5]) {
    await page.evaluate(z=>{viewer.reset(); viewer.zoom(z)},zoom)
    const dx=zoom===8?30:-30
    await send('touchStart',[[161,200],[430,200]])
    await send('touchMove',[[161+dx,221],[430+dx,221]])
    await send('touchEnd',[])
    const moved=await page.evaluate(()=>viewer.photoState)
    expect(moved.zoom).toBeCloseTo(zoom,6)
    expect(moved.panX).toBeCloseTo(dx/640,4)
    expect(moved.panY).toBeCloseTo(21/560,4)
  }
})

test('context recovery resumes the same photo, mask, crop, surface and camera',async ({page})=>{
  await target(page)
  const state=await page.evaluate(async()=>{
    await viewer.selectPhoto(2)
    viewer.setWipe(.42)
    viewer.zoom(1.3)
    viewer.setCenter([.1,.2,.3])
    viewer.setSettings({wireframeOpacity:.37,wireframeWidth:2,wireframeAdaptive:false})
    viewer.setMode('wireframe')
    await draw()
    window.loss=viewer.canvas.getContext('webgl2').getExtension('WEBGL_lose_context')
    const saved=viewer.photoState
    loss.loseContext()
    return saved
  })
  await expect.poll(()=>page.evaluate(()=>viewer.error?.code)).toBe('lost')
  await page.evaluate(()=>loss.restoreContext())
  await expect.poll(()=>page.evaluate(()=>!viewer.error&&!viewer.loading&&viewer.mode==='wireframe')).toBe(true)
  expect(await page.evaluate(()=>viewer.photoState)).toEqual(state)
  expect(await page.evaluate(()=>viewer.settings)).toMatchObject({wireframeOpacity:.37,wireframeWidth:2,wireframeAdaptive:false})
  expect(await page.evaluate(()=>viewer.center)).toEqual([.1,.2,.3])
  await expect(page.locator('.kf-source')).toHaveCount(1)
})

test('only keyboard navigation accents the rule and its 50px target stays invisible',async ({page})=>{
  await target(page)
  const rule=page.locator('.kf-wipe')
  const canvas=page.locator('.kf-canvas')
  const check=async keyboard=>{
    const style=await rule.evaluate(el=>{
      const css=getComputedStyle(el)
      return [css.outlineStyle,css.backgroundColor,css.boxShadow,css.borderWidth,css.color,
        css.webkitTapHighlightColor||null]
    })
    expect(style.slice(0,5)).toEqual(['none','rgba(0, 0, 0, 0)','none','0px',
      keyboard?'rgb(255, 255, 255)':'rgb(162, 202, 240)'])
    if (style[5]) expect(style[5]).toBe('rgba(0, 0, 0, 0)')
  }
  await rule.focus()
  await check(false)
  await canvas.press('w')
  await expect(rule).toBeFocused()
  await check(true)
  await page.keyboard.press('Shift+Tab')
  await page.keyboard.press('Tab')
  await expect(rule).toBeFocused()
  await check(true)
  const before=await page.evaluate(()=>viewer.frames)
  for(const [key,x] of [['Home',2],['End',638]]) {
    await rule.press(key)
    await check(true)
    await page.mouse.move(x,230)
    await page.mouse.down()
    await check(false)
    await page.mouse.move(320,270)
    await check(false)
    await page.mouse.up()
    await expect(rule).toBeFocused()
    await check(false)
    await rule.press('ArrowLeft')
    await check(true)
    await rule.press('Escape')
    await rule.focus()
    await check(false)
  }
  expect(await page.evaluate(()=>viewer.frames)).toBe(before)
  await rule.press('ArrowLeft')
  await rule.hover()
  await page.mouse.wheel(0,-70)
  await expect.poll(()=>page.evaluate(()=>viewer.photoState.zoom)).toBeGreaterThan(1)
  await check(false)
})

test('camera travel releases its temporary surfaces on input, model replacement and destruction',async ({page})=>{
  await page.emulateMedia({reducedMotion:'no-preference'})
  await target(page,{transitions:true})
  const state=await page.evaluate(async data=>{
    const root=viewer.canvas.parentElement
    viewer.setWipe(.38)
    viewer.reset()
    await viewer.selectPhoto(2)
    const surfaces=()=>[...root.querySelectorAll('.kf-source,.kf-snapshot')]
    const outgoing=surfaces()
    viewer.pan(.01,0)
    await draw()
    const resumed=!root.hasAttribute('data-transition') && !root.querySelector('.kf-source').hidden
    const mask=root.style.getPropertyValue('--kf-wipe')
    await viewer.setView('3d')
    const back=root.hasAttribute('data-transition')
    viewer.rotate(3,0)
    await draw()
    const stopped=!root.hasAttribute('data-transition') && root.querySelector('.kf-source').hidden
    const n=viewer.frames
    await draw()
    const quiet=viewer.frames===n
    await viewer.setView('2d')
    viewer.reset()
    await viewer.selectPhoto(0)
    const old=surfaces()
    await viewer.load(Uint8Array.from(atob(data),c=>c.charCodeAt(0)).buffer)
    const replaced=!root.hasAttribute('data-transition') && !surfaces().length
    await viewer.setPhotos({items:[window.lens]},[window.reference])
    viewer.reset()
    await viewer.setView('3d')
    const plates=[...outgoing,...old,...surfaces()]
    viewer.destroy()
    const end=viewer.frames
    await draw()
    return {back,stopped,resumed,mask,quiet,replaced,
      clean:!root.isConnected && plates.length>=6 &&
        plates.every(el=>!el.isConnected && !el.width && !el.height) && end===viewer.frames}
  },glb.toString('base64'))
  expect(state).toEqual({back:true,stopped:true,resumed:true,mask:'38%',quiet:true,replaced:true,clean:true})
})

test('reduced motion skips the reveal and every camera transition',async ({page})=>{
  await page.emulateMedia({reducedMotion:'reduce'})
  await target(page,{transitions:true})
  const trace=await page.evaluate(async()=>{
    const root=viewer.canvas.parentElement
    const value=()=>[root.hasAttribute('data-transition'),root.style.getPropertyValue('--kf-wipe'),
      root.querySelectorAll('.kf-source:not([hidden])').length]
    const result=[value()]
    await viewer.selectPhoto(2)
    result.push(value())
    await viewer.setView('3d')
    result.push(value())
    await viewer.setView('2d')
    result.push(value())
    return result
  })
  expect(trace).toEqual([[false,'50%',1],[false,'50%',1],[false,'',0],[false,'50%',1]])
})

test('a pinch crossing the wipe takes over in either order and releases the next edge drag',async ({page,browserName})=>{
  test.skip(browserName!=='chromium','Real touch injection requires Chromium CDP.')
  await page.setViewportSize({width:320,height:600})
  await target(page)
  const cdp=await page.context().newCDPSession(page)
  await cdp.send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:5})
  const send=(type,xs)=>cdp.send('Input.dispatchTouchEvent',{
    type,touchPoints:xs.map((x,i)=>({x,y:356,id:i+1})),
  })
  for (const [start,finish] of [[[92,184],[48,228]],[[184,92],[228,48]],[[145,175],[100,220]]]) {
    await page.evaluate(()=>{viewer.reset();viewer.setWipe(.5)})
    await page.locator('.kf-canvas').press('w')
    const rule=page.locator('.kf-wipe')
    await expect(rule).toHaveAttribute('data-keyboard','')
    await send('touchStart',[start[0]])
    await expect(rule).not.toHaveAttribute('data-keyboard','')
    await expect(rule).toHaveCSS('outline-style','none')
    await send('touchStart',start)
    await send('touchMove',finish)
    await send('touchEnd',[])
    await expect(rule).toHaveCSS('color','rgb(162, 202, 240)')
    const pose=await page.evaluate(()=>viewer.photoState)
    expect(pose.zoom).toBeCloseTo(Math.abs((finish[1]-finish[0])/(start[1]-start[0])),2)
    expect(pose.wipe).toBe(.5)
    await send('touchStart',[160])
    await send('touchMove',[0])
    await send('touchEnd',[])
    expect(await page.evaluate(()=>viewer.photoState.wipe)).toBe(0)
    await send('touchStart',[6])
    await send('touchMove',[160])
    await send('touchEnd',[])
    expect(await page.evaluate(()=>viewer.photoState.wipe)).toBe(.5)
    expect(await page.evaluate(()=>viewer.photoState.zoom)).toBe(pose.zoom)
  }
})

test('the wheel zooms over the rule and focus mode still preserves page scrolling',async ({page})=>{
  await target(page,{wheel:'focus'})
  const rule=page.locator('.kf-wipe')
  await rule.hover()
  await page.mouse.wheel(0,-100)
  await page.evaluate(()=>draw())
  expect(await page.evaluate(()=>viewer.photoState.zoom)).toBe(1)
  await rule.focus()
  await page.mouse.wheel(0,-100)
  await expect.poll(()=>page.evaluate(()=>viewer.photoState.zoom)).toBeGreaterThan(1)
  expect(await page.evaluate(()=>viewer.photoState.wipe)).toBe(.5)
})
