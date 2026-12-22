// SPDX-License-Identifier: Apache-2.0
import { test, expect } from '@playwright/test'
import { cards } from './fixture.mjs'
import { png } from '../model/pack.mjs'

// A real WebGL render and the browser's own compositor. Step the animation
// clock independently of the GPU without replacing requestAnimationFrame.
async function setup(page, controls=true, options={}) {
  await page.setViewportSize({width:500,height:400})
  await page.emulateMedia({reducedMotion:'no-preference'})
  await page.goto('/frame.html')
  await page.addStyleTag({url:'/photo.css'})
  const photos = [0,1,2].map(i=>png(160,200,(x,y)=>[25+100*i,205-i*50,40+((x>>3)^(y>>3))],3))
  await page.evaluate(async ({model,photos,controls,options})=>{
    const {createPhotoViewer} = await import('./photo.js')
    const bytes = s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0)).buffer
    const host = document.querySelector('main')
    host.style.setProperty('--kf-background','#563776')
    window.clock = 30
    Object.defineProperty(performance,'now',{value:()=>clock, configurable:true})
    window.wait = () => new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
    window.step = async ms=>{ clock+=ms; await wait() }
    const camera = (photo,yaw,x=0) => {
      const c=Math.cos(yaw),s=Math.sin(yaw)
      return {photo,image_size:[160,200],intrinsics:{fx:362,fy:374,cx:80+x,cy:93},
        camera_to_world:[[c,0,s,4*s],[0,1,0,0],[-s,0,c,4*c],[0,0,0,1]]}
    }
    window.set = {items:[camera(0,0),null,camera(2,.48,6),camera(3,-.4,-12)]}
    window.files = [bytes(photos[0]),null,bytes(photos[1]),bytes(photos[2])]
    const viewer = window.viewer = createPhotoViewer(host,{view:'2d',controls,...options})
    window.root = viewer.canvas.parentElement
    window.handle = root.querySelector('.kf-wipe')
    window.gl = viewer.canvas.getContext('webgl2')
    window.sample = () => {
      const rect=handle.getBoundingClientRect()
      const fade=root.querySelector('.kf-fade')
      return {
        opacity:+getComputedStyle(handle).opacity,
        x:rect.x+rect.width/2,
        raw:viewer.photoState.wipe, left:root.style.getPropertyValue('--kf-wipe'),
        label:handle.getAttribute('aria-valuenow'),
        fade:fade?+getComputedStyle(fade).opacity:null,
        active:root.hasAttribute('data-transition'),
        plates:root.querySelectorAll('.kf-source:not([hidden])').length,
        frames:viewer.frames,
      }
    }
    await viewer.load(bytes(model),{profile:'portrait',primitives:[
      {mesh:0,primitive:0,surface:'skin'},{mesh:0,primitive:1,surface:'eye'},{mesh:0,primitive:2,surface:'eye'},
    ]})
    await wait()
  },{model:cards().toString('base64'),photos:photos.map(p=>p.toString('base64')),controls,options})
}

test('photo, handle and mask fade together at the selected coordinate, including on entry and exit',async ({page})=>{
  await setup(page)
  const trace = await page.evaluate(async()=>{
    const log=[]
    for (const x of [0,.23,.79,1,.123456789]) {
      viewer.setWipe(x)
      const part = async (ms,alpha) => {
        await step(ms)
        log.push({alpha,...sample(),expected:x})
      }
      if (!viewer.photoState.photos.length) await viewer.setPhotos(set,files)
      else await viewer.setView('2d')
      await part(0,0)
      await part(320,0)
      await part(80,.5)
      await part(80,1)
      const old=root.querySelector('.kf-source')
      await viewer.selectPhoto(viewer.photoState.photo===0?2:0)
      await part(0,1)
      const layer=root.querySelector('.kf-snapshot')
      await part(40,.84375)
      await part(40,.5)
      await part(40,.15625)
      await part(40,0)
      if (old.width || old.isConnected || layer.width || layer.isConnected) throw Error('Fade retained a buffer')
      await part(160,0)
      await part(160,0)
      await part(80,.5)
      await part(80,1)
      await viewer.setView('3d')
      await part(0,1)
      await part(80,.5)
      await step(400)
      if (!handle.hidden || viewer.photoState.wipe!==x || sample().active) throw Error('Bad exit')
    }
    return log
  })
  for (const s of trace) {
    expect(s.raw).toBe(s.expected)
    expect(s.label).toBe(String(Math.round(s.raw*10000)/100))
    expect(s.x).toBeCloseTo(s.expected*500,1)
    expect(parseFloat(s.left)).toBeCloseTo(s.raw*100,9)
    expect(s.opacity).toBeCloseTo(.9*s.alpha,5)
    expect(s.fade ?? s.plates).toBeCloseTo(s.alpha,6)
    expect(s.plates).toBeLessThanOrEqual(1)
  }
})

// Compare the complete browser pixels to a linear crossfade of its two
// endpoints. This catches a moving edge, a double-exposed photo background,
// a dark fringe, uncovered side fields and a late wire color switch.
async function checkMix(page,images) {
  const result=await page.evaluate(async frames=>{
    const canvas=document.createElement('canvas'), ctx=canvas.getContext('2d',{willReadFrequently:true})
    const data=[]
    for (const b64 of frames) {
      const shot=await createImageBitmap(new Blob([Uint8Array.from(atob(b64),c=>c.charCodeAt(0))],{type:'image/png'}))
      canvas.width=shot.width
      canvas.height=shot.height
      ctx.drawImage(shot,0,0)
      shot.close()
      data.push(ctx.getImageData(0,0,canvas.width,canvas.height).data)
    }
    const delta=(a,m,b)=>{
      let peak=0,changes=0,outliers=0
      for (let i=0;i<m.length;i++) {
        const d=Math.abs(m[i]-(a[i]+b[i])*.5)
        peak=Math.max(peak,d)
        if (d>2) outliers++
        if (Math.abs(a[i]-b[i])>30) changes++
      }
      return {peak,outliers,changes}
    }
    return [delta(...data.slice(0,3)),delta(...data.slice(3,6))]
  },images)
  for (const row of result) {
    expect(row.changes).toBeGreaterThan(10000)
    expect(row.peak,JSON.stringify(row)).toBeLessThanOrEqual(3)
  }
}

for (const mode of ['textured','wireframe']) test('stationary endpoint pixels blend once on a custom background in '+mode,async ({page})=>{
  await setup(page,false)
  await page.evaluate(async mode=>{
    viewer.setMode(mode)
    await viewer.setPhotos(set,files)
    await step(480)
  },mode)
  for (const [x,background] of [[0,'#563776'],[.23,'transparent'],[.79,'#4371ac88'],[1,'linear-gradient(#115174,#9d5011)']]) {
    const images=[]
    await page.evaluate(async ([x,color])=>{
      document.body.style.backgroundColor='#572673'
      root.style.setProperty('--kf-background',color)
      viewer.setWipe(x)
      // The departing comparison must retain its own zoom through the fade.
      if (viewer.mode==='wireframe') viewer.zoom(.65)
      await wait()
    },[x,background])
    const capture=async (ms=0)=>{
      await page.evaluate(ms=>step(ms),ms)
      images.push((await page.screenshot()).toString('base64'))
    }
    await capture()
    await page.evaluate(()=>viewer.selectPhoto(viewer.photoState.photo===0?2:0))
    await capture(80)
    await capture(80)
    await capture(320)
    await capture(80)
    await capture(80)
    await checkMix(page,images)
  }
  expect(await page.evaluate(()=>gl.getError())).toBe(0)
})

test('interruption uses the displayed pose and alpha, errors and stale loaders keep the winning pair',async ({page})=>{
  await setup(page)
  const result=await page.evaluate(async()=>{
    viewer.setWipe(.79)
    const gate=Promise.withResolvers()
    let provider=i=>files[i]
    await viewer.setPhotos(set,(i,s)=>provider(i,s))
    await step(480)
    await viewer.selectPhoto(2)
    await step(80)
    const halfway=sample()
    await viewer.selectPhoto(3)
    const restarted=sample()
    await step(200)
    const turning=sample()
    const active=viewer.canvas
    await viewer.selectPhoto(2)
    const resumed=sample()
    await step(320+80)
    const incoming=sample()
    await viewer.setView('3d')
    const reversed=sample()
    await step(40)
    const outgoing=sample()
    await viewer.setView('2d')
    const back=sample()
    await step(160)
    provider=i=>i===0?gate.promise:Promise.reject(Error('camera unavailable'))
    const slow=viewer.selectPhoto(0).catch(e=>e.name)
    const error=await viewer.selectPhoto(3).catch(e=>e.code)
    gate.resolve(files[0])
    await step(900)
    const saved=viewer.photoState, end=sample()
    return {halfway,restarted,turning,resumed,incoming,reversed,outgoing,back,end,
      aborted:await slow,error,selected:saved.photo,wipe:saved.wipe,same:active===viewer.canvas,
      clean:!root.querySelector('.kf-snapshot,.kf-fade') && !gl.getError()}
  })
  expect(result).toMatchObject({aborted:'AbortError',error:'source',selected:2,wipe:.79,same:true,clean:true})
  for (const key of ['halfway','restarted','incoming','reversed']) expect(result[key].opacity,key).toBeCloseTo(.45,4)
  for (const key of ['outgoing','back']) expect(result[key].opacity,key).toBeCloseTo(.225,4)
  for (const key of ['turning','resumed']) expect(result[key]).toMatchObject({opacity:0,plates:0,raw:.79})
  expect(result.end).toMatchObject({opacity:.9,plates:1,active:false,raw:.79})
})

test('returning to a zoomed photo during its fade does not move the departing image or model',async ({page})=>{
  await setup(page,false)
  await page.evaluate(async()=>{
    await viewer.setPhotos(set,files)
    await step(480)
    viewer.setWipe(.79)
    viewer.zoom(1.7,-.12,.02)
    viewer.pan(.028,-.052)
    await wait()
    await viewer.selectPhoto(2)
    await step(80)
  })
  const first=await page.screenshot()
  await page.evaluate(async()=>{ await viewer.selectPhoto(0); await wait() })
  expect((await page.screenshot()).equals(first)).toBe(true)
  const end=await page.evaluate(async()=>{
    await step(600)
    return viewer.photoState
  })
  expect(end).toMatchObject({photo:0,wipe:.79,zoom:1,panX:0,panY:0})
})

test('divider motion during a fade and after settling only changes the DOM',async ({page})=>{
  await setup(page)
  const result=await page.evaluate(async()=>{
    let decoded=0
    const make=window.createImageBitmap
    window.createImageBitmap=(...args)=>{decoded++;return make(...args)}
    await viewer.setPhotos(set,files,{thumbnails:false})
    await step(480)
    await viewer.selectPhoto(2)
    const check=async()=>{
      const current=viewer.frames
      for (let i=0;i<=1000;i++) viewer.setWipe(i/1000)
      await step(70)
      return viewer.frames-current
    }
    const out=await check()
    await step(410)
    const into=await check()
    await step(90)
    const end=await check()
    return {decoded,out,into,end,state:sample(),error:gl.getError()}
  })
  expect(result).toMatchObject({decoded:2,out:0,into:0,end:0,error:0,state:{active:false,raw:1,opacity:.9}})
})

test('a change in motion preference, resize or missing snapshot immediately restores the real canvas',async ({page})=>{
  await setup(page)
  await page.evaluate(async()=>{
    viewer.setWipe(.23)
    await viewer.setPhotos(set,files)
    await step(480)
    await viewer.selectPhoto(3)
    await step(80)
  })
  const restored=async()=>{
    await expect(page.locator('.kfv')).not.toHaveAttribute('data-transition','')
    await expect(page.locator('.kf-canvas')).toHaveCSS('opacity','1')
    await expect(page.locator('.kf-fade,.kf-snapshot')).toHaveCount(0)
    expect(await page.evaluate(()=>sample())).toMatchObject({active:false,plates:1,raw:.23,opacity:.9})
  }
  await page.emulateMedia({reducedMotion:'reduce'})
  await restored()
  await page.emulateMedia({reducedMotion:'no-preference'})
  await page.evaluate(async()=>{await wait(); await viewer.selectPhoto(2); await step(250)})
  await page.setViewportSize({width:413,height:319})
  await restored()
  const fallback=await page.evaluate(async()=>{
    const get=HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext=function(...args){
      return this.classList.contains('kf-snapshot') ? null : get.apply(this,args)
    }
    const rgba=()=>{
      const pixels=new Uint8Array(128*128*4)
      gl.readPixels(140,90,128,128,gl.RGBA,gl.UNSIGNED_BYTE,pixels)
      return pixels
    }
    const before=viewer.frames
    await viewer.selectPhoto(0)
    const immediate=rgba()
    await wait()
    const frames=viewer.frames-before
    viewer.resize()
    await new Promise(resolve=>requestAnimationFrame(resolve))
    const reference=rgba()
    return {frames,visible:immediate.some(x=>x>50),aligned:reference.every((x,i)=>Math.abs(immediate[i]-x)<=1)}
  })
  expect(fallback).toEqual({frames:1,visible:true,aligned:true})
  await restored()
  expect(await page.evaluate(()=>viewer.photoState)).toMatchObject({photo:0,error:null})
})
