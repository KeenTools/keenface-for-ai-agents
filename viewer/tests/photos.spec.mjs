// SPDX-License-Identifier: Apache-2.0
import { test, expect } from '@playwright/test'
import { png } from '../model/pack.mjs'
import { panel } from './fixture.mjs'

// No model textures. Any ImageBitmap created during these tests is a photo.
const model = panel({maps:false})
const picture = red => png(8,6,()=>[red,64,80],3)
const inputs = [model,picture(40),picture(200)].map(data=>data.toString('base64'))

test.beforeEach(async ({page}) => {
  await page.goto('/frame.html')
  await page.addStyleTag({url:'/photo.css'})
  await page.evaluate(async inputs => {
    const [glb,first,second] = inputs.map(s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0)).buffer)
    Object.assign(window,{glb,first,second,api:await import('./photo.js')})
    window.cameras = (...slots) => {
      const items = Array(Math.max(-1,...slots)+1).fill(null)
      for (const photo of slots) items[photo] = {
        photo, image_size:[8,6], intrinsics:{fx:8,fy:8,cx:4,cy:3},
        camera_to_world:[[1,0,0,0],[0,1,0,0],[0,0,1,4],[0,0,0,1]],
      }
      return {items}
    }
    window.frame = () => new Promise(requestAnimationFrame)
    window.failures = []
    window.code = async action => {
      try { await action(); return 'success' } catch (error) {
        failures.push(String(error),error.stack,String(error.cause))
        if (error.name==='AbortError') return error.name
        if (error instanceof api.PhotoError || error instanceof api.CalibrationError ||
          error instanceof api.ViewerError) return error.code
        throw error
      }
    }
    window.pixel = () => {
      const canvas = document.querySelector('canvas.kf-source')
      return canvas && !canvas.hidden ? canvas.getContext('2d').getImageData(0,0,1,1).data[0] : null
    }
    window.changes = []
    window.viewer = api.createPhotoViewer(document.querySelector('main'), {
      view:'2d', transitions:false, onPhotoChange:state=>changes.push(state),
    })
  },inputs)
})

test('minimal embed starts in orbit, advertises only usable pairs and never opens files', async ({page})=>{
  const result = await page.evaluate(async ()=>{
    viewer.destroy()
    const v = api.createPhotoViewer(document.querySelector('main'),{transitions:false})
    const root = v.canvas.parentElement
    const hidden = () => ['.kf-dim','.kf-wipe','.kf-strip','.kf-status'].every(key=>!root.querySelector(key).getClientRects().length)
    const checks = [hidden()]
    const event = new Event('drop',{cancelable:true,bubbles:true})
    root.dispatchEvent(event)
    checks.push(!event.defaultPrevented,!root.querySelector('input[type=file],[data-action=open],[data-action=settings]'))
    await v.load(glb)
    for (const [set,images] of [[null,[first]],[cameras(0)], [cameras(0),[]], [cameras(0),[new Blob()]],
      [cameras(1),[second]], [{items:[]},[first]], [{items:[null]},[first]]]) {
      await v.setPhotos(set,images)
      checks.push(hidden(),v.photoState.view==='3d')
    }
    const reads=[]
    await v.setPhotos(cameras(0,2,3),i=>{ reads.push(i); return first },{available:[3,2]})
    checks.push(!hidden(),v.photoState.view==='3d',v.photoState.photos.join()==='2,3',!reads.length)
    await v.setView('2d')
    checks.push(v.photoState.photo===2,reads.join()==='2')
    await v.setPhotos(cameras(1),[])
    checks.push(hidden(),!root.querySelector('.kf-source'))
    await v.setPhotos(cameras(0,1),[null,second],{view:'2d'})
    checks.push(v.photoState.view==='2d',v.photoState.photo===1)
    await v.load(glb)
    checks.push(hidden(),!v.photoState.photos.length,!root.querySelector('.kf-source'))
    v.destroy()
    return checks
  })
  expect(result.every(Boolean),JSON.stringify(result)).toBe(true)
})

test('defers the provider, preserves original slot indexes and keeps the free orbit', async ({page}) => {
  const result = await page.evaluate(async () => {
    await viewer.load(glb)
    const canvas = viewer.canvas
    viewer.rotate(24,-8)
    viewer.zoom(1.3)
    viewer.pan(.08,-.1)
    viewer.setMode('solid')
    const orbit = viewer.camera
    const ids = Array.from({length:21},(_,i)=>i+1).filter(i=>i!==5)
    const calls = []
    await viewer.setPhotos(cameras(...ids),(photo,signal)=>{
      calls.push([photo,signal instanceof AbortSignal])
      return photo===19 ? first : new Blob([second])
    },{view:'3d',photo:19})
    await frame()
    const deferred = {state:viewer.photoState, count:calls.length}
    const skipped = await code(()=>viewer.selectPhoto(5))
    await viewer.setView('2d')
    viewer.zoom(2)
    viewer.pan(.1,.2)
    viewer.rotate(40,0)
    const original = pixel()
    await viewer.selectPhoto(21)
    const selected = viewer.photoState, current = pixel()
    await viewer.setView('3d')
    await viewer.setView('2d')
    await viewer.setView('3d')
    return {deferred, skipped, calls, original, selected, current, orbit, after:viewer.camera,
      mode:viewer.mode, same:canvas===viewer.canvas, hidden:pixel(), frozen:changes.every(s=>
        Object.isFrozen(s) && Object.isFrozen(s.photos))}
  })
  expect(result.deferred.count).toBe(0)
  expect(result.deferred.state).toMatchObject({view:'3d',photo:19,loading:false,pending:null})
  expect(result.deferred.state.photos).toEqual([1,2,3,4,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21])
  expect(result.skipped).toBe('selection')
  expect(result.calls).toEqual([[19,true],[21,true]])
  expect(result.selected).toMatchObject({view:'2d',photo:21,zoom:1,panX:0,panY:0,error:null})
  expect(result).toMatchObject({original:40,current:200,hidden:null,after:result.orbit,mode:'solid',same:true,frozen:true})
})

test('switching to a delayed photo stops inertia before decode and restores that exact orbit',async({page})=>{
  const result=await page.evaluate(async()=>{
    await viewer.load(glb)
    let provide
    const pending=new Promise(resolve=>{provide=resolve})
    await viewer.setPhotos(cameras(0),()=>pending,{view:'3d'})
    const canvas=viewer.canvas
    canvas.setPointerCapture=()=>{}
    let t=1000
    Object.defineProperty(performance,'now',{value:()=>t})
    function point(type,x,ms) {
      t+=ms
      const e=new PointerEvent('pointer'+type,{pointerId:1,pointerType:'touch',clientX:x,clientY:120})
      Object.defineProperty(e,'timeStamp',{value:t})
      canvas.dispatchEvent(e)
    }
    point('down',137,0)
    point('move',201,38)
    point('up',201,1)
    const release=viewer.camera
    t+=40
    await frame()
    const turning=viewer.camera
    const photo=viewer.setView('2d')
    const before=viewer.frames
    t+=400
    await frame()
    const extra=viewer.frames-before
    provide(first)
    await photo
    point('down',137,20)
    point('move',201,38)
    point('up',201,1)
    await frame()
    const pan=viewer.photoState.panX
    t+=400
    await frame()
    const settled=viewer.photoState.panX
    await viewer.setView('3d')
    return {release,turning,extra,pan,settled,restored:viewer.camera}
  })
  expect(result.turning.yaw).toBeLessThan(result.release.yaw)
  expect(result.extra).toBe(0)
  expect(result.pan).toBeGreaterThan(0)
  expect(result.settled).toBe(result.pan)
  expect(result.restored).toEqual(result.turning)
})

test('filters absent array entries and rejects invalid settings without displacing the active pair', async ({page}) => {
  const result = await page.evaluate(async () => {
    const missing = await code(()=>viewer.setPhotos(cameras(0),[first]))
    await viewer.load(glb)
    await viewer.setPhotos(cameras(0,2,3,4),[null,first,,second,undefined])
    const saved = viewer.photoState
    const errors = []
    for (const edit of [
      c=>c.photo++, c=>c.image_size[0]=0, c=>c.intrinsics.fx=NaN, c=>c.camera_to_world[0][0]=-1,
      c=>c.camera_to_world[1]=[0,1,0], c=>c.camera_to_world[3][3]=0,
    ]) {
      const calibration = cameras(0)
      edit(calibration.items[0])
      errors.push(await code(()=>viewer.setPhotos(calibration,[first])))
    }
    errors.push(await code(()=>viewer.setView('unknown')),await code(()=>viewer.setWipe(1.01)),
      await code(()=>viewer.setPhotos(cameras(0),[first],{photo:1})))
    const after = viewer.photoState, red = pixel()
    await viewer.setPhotos(null)
    const empty = viewer.photoState
    await viewer.setPhotos(cameras(0),[first])
    await viewer.setPhotos({items:[null]})
    return {missing,saved,errors,after,red,empty,none:viewer.photoState,blocked:await code(()=>viewer.setView('2d'))}
  })
  expect(result).toMatchObject({missing:'unavailable',saved:{photo:3,photos:[3]},red:200,blocked:'unavailable'})
  expect(result.errors).toEqual([...Array(6).fill('calibration'),'view','wipe','selection'])
  expect(result.after).toEqual(result.saved)
  expect(result.empty).toMatchObject({view:'3d',photo:null,photos:[],error:null})
  expect(result.none).toEqual(result.empty)
})

test('keeps the previous photo, camera and controls on failure without exposing provider data', async ({page}) => {
  const requests = [], log = []
  page.on('request',r=>requests.push(r.url()))
  page.on('console',m=>log.push(m.text()))
  page.on('pageerror',e=>log.push(e.message))
  const result = await page.evaluate(async () => {
    await viewer.load(glb)
    await viewer.setPhotos(cameras(0,2),[first,null,second],{thumbnails:false})
    viewer.setWipe(.27)
    viewer.zoom(2)
    viewer.pan(.1,.2)
    const saved = viewer.photoState
    const secret = 'https://invalid.example/private-photo?value=private-test'
    const gate = Promise.withResolvers()
    const loading = code(()=>viewer.setPhotos(cameras(1),()=>gate.promise))
    const pending = viewer.photoState, old = pixel()
    gate.reject(new Error(secret))
    const errors = [await loading]
    errors.push(await code(()=>viewer.setPhotos(cameras(1),[null,secret])))
    errors.push(await code(()=>viewer.setPhotos(cameras(1),()=>secret)))
    errors.push(await code(()=>viewer.setPhotos(cameras(1),()=>new File(['!'],'private-test.jpg'))))
    const mismatch = cameras(1)
    mismatch.items[1].image_size = [6,8]
    errors.push(await code(()=>viewer.setPhotos(mismatch,()=>second)))
    const after = {...viewer.photoState,error:null}, retained = pixel()
    const messages = failures.concat(changes.flatMap(s=>s.error ? [String(s.error),s.error.stack] : []))
    const text = document.body.innerText
    await viewer.selectPhoto(2)
    return {saved,pending,old,errors,after,retained,messages,text,recovered:viewer.photoState,updated:pixel()}
  })
  expect(result.pending).toEqual({...result.saved,pending:1,loading:true})
  expect(result.errors).toEqual(['source','source','photo-input','photo-input','photo-aspect'])
  expect(result.after).toEqual(result.saved)
  expect(result).toMatchObject({old:40,retained:40,updated:200,recovered:{photo:2,error:null,loading:false}})
  expect(requests).toEqual([])
  expect([...log,...result.messages,result.text].join(' ')).not.toMatch(/private-test|invalid\.example/)
})

test('a superseded provider can ignore cancellation and finish late without changing the winner', async ({page}) => {
  const outcomes = await page.evaluate(async () => {
    await viewer.load(glb)
    const outcomes = []
    const actions = [
      ()=>viewer.selectPhoto(2), ()=>viewer.setPhotos(cameras(1),()=>second),
      ()=>viewer.setView('3d'), ()=>viewer.clearPhotos(), ()=>viewer.load(glb), ()=>viewer.destroy(),
    ]
    for (const act of actions) {
      const gate = Promise.withResolvers()
      let signal
      await viewer.setPhotos(cameras(0,1,2),(i,s)=>{
        if (i!==1) return i===0 ? first : second
        signal = s
        return gate.promise
      })
      const waiting = code(()=>viewer.selectPhoto(1))
      await act()
      const status = await Promise.race([waiting,frame().then(()=>'blocked')])
      const count = changes.length
      gate.resolve(first)
      await frame()
      const {view,photo,loading,error,photos} = viewer.photoState
      outcomes.push([status,signal.aborted,changes.length===count,view,photo,photos.length,pixel(),loading,error])
    }
    return outcomes
  })
  const expected = (view,index,count,red) => ['AbortError',true,true,view,index,count,red,false,null]
  expect(outcomes).toEqual([
    expected('2d',2,3,200),expected('2d',1,1,200),expected('3d',0,3,null),
    ...Array(3).fill(expected('3d',null,0,null)),
  ])
})

test('a rejected GLB keeps the photo, a successful replacement releases it', async ({page}) => {
  const result = await page.evaluate(async () => {
    const model = await viewer.load(glb)
    const gate = Promise.withResolvers()
    let retry
    await viewer.setPhotos(cameras(0,1,2),(i,signal)=>{
      if (!i) return first
      // A host may retry from its synchronous abort listener. No old pair
      // may cross the boundary into the newly loaded model.
      if (i===1) signal.addEventListener('abort',()=>{ retry = code(()=>viewer.selectPhoto(2)) })
      return gate.promise
    })
    const canvas = document.querySelector('canvas.kf-source')
    const failed = await code(()=>viewer.load(new ArrayBuffer(3)))
    const retained = [viewer.model===model,viewer.photoState.view,pixel()]
    const waiting = code(()=>viewer.selectPhoto(1))
    await viewer.load(glb)
    gate.resolve(second)
    const stopped = await waiting, retried = await retry
    return {failed,retained,stopped,retried,changed:viewer.model!==model,
      old:[canvas.width,canvas.height,canvas.isConnected],state:viewer.photoState}
  })
  expect(result).toMatchObject({failed:'format',retained:[true,'2d',40],stopped:'AbortError',changed:true,old:[0,0,false],
    state:{view:'3d',photos:[],photo:null,pending:null,error:null}})
  expect(['unavailable','AbortError']).toContain(result.retried)
})

test('serializes native work and closes bitmaps on replacement and destroy', async ({page}) => {
  const result = await page.evaluate(async () => {
    await viewer.load(glb)
    const native = window.createImageBitmap, images = []
    let active = 0, peak = 0, hold
    const delay = () => hold = {started:Promise.withResolvers(),release:Promise.withResolvers()}
    window.createImageBitmap = async (...args) => {
      const gate = hold
      hold = null
      peak = Math.max(peak,++active)
      const image = await native(...args)
      images.push(image)
      gate?.started.resolve()
      if (gate) await gate.release.promise
      active--
      return image
    }
    const a = delay()
    const stale = code(()=>viewer.setPhotos(cameras(0),[first]))
    await a.started.promise
    const winner = viewer.setPhotos(cameras(0),[second])
    const firstStatus = await Promise.race([stale,frame().then(()=>'blocked')])
    a.release.resolve()
    await winner
    const red = pixel()
    const b = delay()
    const pending = code(()=>viewer.setPhotos(cameras(0),[first]))
    await b.started.promise
    viewer.destroy()
    viewer.destroy()
    const finalStatus = await Promise.race([pending,frame().then(()=>'blocked')])
    b.release.resolve()
    await frame()
    return {peak,firstStatus,finalStatus,red,widths:images.map(i=>i.width),
      disposed:await code(()=>viewer.setPhotos(cameras(0),[first])),canvases:document.querySelectorAll('canvas').length}
  })
  expect(result).toEqual({peak:1,firstStatus:'AbortError',finalStatus:'AbortError',red:200,
    widths:[0,0,0],disposed:'disposed',canvases:0})
})

test('only visible thumbnails use the preview provider, without opening other originals', async ({page}) => {
  await page.evaluate(async () => {
    await viewer.load(glb)
    window.originals = []
    window.previews = []
    await viewer.setPhotos(cameras(...Array.from({length:100},(_,i)=>i)),i=>{
      originals.push(i)
      return first
    },{thumbnails:i=>{ previews.push(i); return second }})
  })
  async function checkVisible() {
    await page.waitForFunction(()=>previews.length && !document.querySelector('.kf-strip button:not(:has(canvas))'))
    const result = await page.evaluate(() => {
      const strip = document.querySelector('.kf-strip'), rect = strip.getBoundingClientRect()
      const visible = Array.from(strip.querySelectorAll('button')).filter(b=>{
        const r = b.getBoundingClientRect()
        return r.right>rect.left && r.left<rect.right
      }).map(b=>Number(b.getAttribute('aria-label').split(' ').at(-1))-1)
      return {originals,previews:previews.splice(0),visible}
    })
    expect(result.originals).toEqual([0])
    expect(result.visible.length).toBeLessThan(100)
    expect(result.previews.sort((a,b)=>a-b)).toEqual(result.visible.filter(i=>i!==0))
  }
  await checkVisible()
  // Jump more than one screen and leave the viewport edge in the gap between two tiles.
  await page.evaluate(() => {
    const strip = document.querySelector('.kf-strip')
    const [a,b] = strip.querySelectorAll('button')
    const step = b.offsetLeft - a.offsetLeft
    strip.scrollLeft = (Math.ceil(strip.clientWidth/step)+3)*step + (step+a.offsetWidth)/2
  })
  await checkVisible()
})

test('late providers skip byte copies, and resetting a photo needs one draw',async ({page})=>{
  const result = await page.evaluate(async()=>{
    await viewer.load(glb)
    const gate=Promise.withResolvers()
    const late=second.slice(0)
    let copies=0
    late.slice=(...args)=>{copies++;return second.slice(...args)}
    await viewer.setPhotos(cameras(0,1),i=>i?gate.promise:first)
    const pending=code(()=>viewer.selectPhoto(1))
    await viewer.setView('3d')
    gate.resolve(late)
    await viewer.setView('2d')
    viewer.zoom(1.5)
    await frame()
    const before=viewer.frames
    viewer.reset()
    await frame()
    await new Promise(r=>setTimeout(r,180))
    return {copies,delta:viewer.frames-before,status:await pending}
  })
  expect(result).toEqual({copies:0,delta:1,status:'AbortError'})
})
