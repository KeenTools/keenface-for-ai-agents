// SPDX-License-Identifier: Apache-2.0
import { test, expect } from '@playwright/test'
import { sandbox, load } from './browser.mjs'
import { panel } from './fixture.mjs'

// Keep real WebGL, the input listeners and the animation frame scheduler.
// Only the gesture timestamps are synthetic. Real pointer capture and pinch
// are covered separately in ui.spec and registration.spec.
async function setup(page, options={}) {
  await sandbox(page,options)
  await load(page,panel())
  await page.evaluate(async () => {
    const canvas=viewer.canvas
    canvas.setPointerCapture=()=>{}
    let t=1000
    Object.defineProperty(performance,'now',{value:()=>t})
    window.advance=async ms=>{ t+=ms; await frame() }
    window.pointer=(type,x,y,delay=0,pointerType='mouse')=>{
      t+=delay
      const event=new PointerEvent('pointer'+type,{clientX:x,clientY:y,pointerId:1,pointerType,
        buttons:type==='up'?0:1,bubbles:true})
      Object.defineProperty(event,'timeStamp',{value:t})
      canvas.dispatchEvent(event)
    }
    window.flick=async (delay=3,kind='mouse',end='up')=>{
      pointer('down',200,210,10,kind)
      pointer('move',230,222,22,kind)
      pointer('move',265,236,23,kind)
      await frame()
      pointer(end,265,236,delay,kind)
      return viewer.camera
    }
    await frame()
  })
}

test('a host that denies pointer capture still permits dragging and interruption clears the gesture',async ({page})=>{
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  await setup(page,{inertia:false})
  const result=await page.evaluate(async ()=>{
    const canvas=viewer.canvas
    canvas.setPointerCapture=()=>{ throw new DOMException('Unavailable','NotFoundError') }
    const held=()=>canvas.hasAttribute('data-dragging')
    const yaw=()=>viewer.camera.yaw
    const turns=[]
    for (const type of ['blur','pointerleave','pointercancel','lostpointercapture']) {
      viewer.reset()
      pointer('down',130,120,2,'touch')
      pointer('move',180,120,10,'touch')
      const turned=yaw(), dragging=held()
      if (type==='blur') window.dispatchEvent(new Event('blur'))
      else canvas.dispatchEvent(new PointerEvent(type,{pointerId:1,pointerType:'touch'}))
      pointer('move',220,120,10,'touch')
      turns.push(dragging && turned!==0 && !held() && yaw()===turned)
    }
    pointer('down',80,120)
    pointer('move',130,120,12)
    pointer('up',130,120,8)
    await advance(50)
    const frames=viewer.frames
    await advance(500)
    return {turns,dragging:held(),idle:viewer.frames===frames}
  })
  expect(errors).toEqual([])
  expect(result).toEqual({turns:[true,true,true,true],dragging:false,idle:true})
})

test('a quick release decelerates at the same rate on uneven clocks and stops drawing',async ({page})=>{
  await setup(page)
  const [steady,uneven,touch]=await page.evaluate(async ()=>{
    async function turn(intervals,kind) {
      viewer.reset()
      const start=await flick(3,kind)
      const poses=[]
      for (const ms of intervals) {
        await advance(ms)
        poses.push(viewer.camera)
      }
      const end=viewer.frames
      await advance(500)
      await advance(500)
      return {start,poses,idle:viewer.frames-end,gl:gl.getError()}
    }
    return [await turn([80,80,80,80]),await turn([11,37,9,119,150]),await turn([16,111,200],'touch')]
  })
  expect(steady.start.yaw).toBeCloseTo(-65*210/560,5)
  const last=steady.poses.at(-1)
  const travel=Math.hypot(last.yaw-steady.start.yaw,last.pitch-steady.start.pitch)
  expect(travel).toBeGreaterThan(3)
  expect(travel).toBeLessThanOrEqual(24.001)
  let pose=steady.start, step=Infinity
  for (const next of steady.poses) {
    const change=pose.yaw-next.yaw
    expect(change).toBeGreaterThan(0)
    expect(change).toBeLessThan(step)
    expect(next.pitch).toBeGreaterThan(pose.pitch)
    expect(next).toMatchObject({panX:0,panY:0,zoom:1})
    pose=next
    step=change
  }
  for (const run of [steady,uneven,touch]) {
    expect(run.poses.at(-1).yaw).toBeCloseTo(last.yaw,5)
    expect(run.poses.at(-1).pitch).toBeCloseTo(last.pitch,5)
    expect(run.idle).toBe(0)
    expect(run.gl).toBe(0)
  }
})

test('hold, cancellation, focus loss, input and explicit changes end the glide',async ({page})=>{
  await setup(page)
  const result=await page.evaluate(async glb=>{
    const checks={}
    async function still(name) {
      const before=viewer.camera, start=viewer.frames
      await advance(50)
      await advance(400)
      checks[name]=[viewer.frames-start,JSON.stringify(before)===JSON.stringify(viewer.camera)]
    }
    await flick(130)
    await still('held')
    pointer('down',200,210)
    pointer('move',280,210,35)
    await frame()
    pointer('move',280,210,105)
    pointer('up',280,210,2)
    await still('duplicate move after holding')
    await flick(1,'touch','cancel')
    await still('cancelled')
    for (const [name,fn] of Object.entries({
      down:()=>{pointer('down',200,210);pointer('up',200,210)},
      blur:()=>window.dispatchEvent(new Event('blur')),
      reset:()=>viewer.reset(),
      arrow:()=>viewer.canvas.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight'})),
      zoom:()=>viewer.zoom(1.1),
      wheel:()=>viewer.canvas.dispatchEvent(new WheelEvent('wheel',{clientX:24,clientY:75,deltaY:-150})),
      style:()=>viewer.setMode('solid'),
      center:()=>viewer.setCenter('origin'),
      api:()=>viewer.rotate(4,5),
      replace:()=>viewer.load(unpack(glb)),
    })) {
      viewer.reset()
      const release=await flick()
      await advance(60)
      if (viewer.camera.yaw>=release.yaw) throw Error('Missing motion before '+name)
      const at=viewer.frames
      await fn()
      await advance(25)
      if ((name==='down'||name==='blur') && at!==viewer.frames) throw Error('Redundant frame')
      if (viewer.camera.panX || viewer.camera.panY) throw Error('Slipped on '+name)
      await still(name)
    }
    await flick()
    viewer.destroy()
    await still('destroy')
    return checks
  },panel().toString('base64'))
  for (const [name,value] of Object.entries(result)) expect(value,name).toEqual([0,true])
})

test('the 3D camera cannot roll or cross the poles and motion preferences take effect immediately',async ({page})=>{
  await setup(page)
  await page.evaluate(async ()=>{
    pointer('down',180,100)
    pointer('move',180,500,40)
    pointer('up',180,500,2)
    await advance(60)
  })
  expect(await page.evaluate(()=>viewer.camera)).toEqual({yaw:0,pitch:89.9,zoom:1,panX:0,panY:0})
  const released=await page.evaluate(()=>{viewer.reset();return flick()})
  await page.emulateMedia({reducedMotion:'reduce'})
  await page.evaluate(async()=>{await advance(12);await advance(120)})
  expect(await page.evaluate(()=>viewer.camera)).toEqual(released)
  const check=()=>page.evaluate(async()=>{
    const before=await flick()
    const frames=viewer.frames
    await advance(64)
    await advance(400)
    return [viewer.frames-frames,before,viewer.camera]
  })
  const [extra,a,b]=await check()
  expect(extra).toBe(0)
  expect(a).toEqual(b)
  await page.emulateMedia({reducedMotion:'no-preference'})
  await setup(page,{inertia:false})
  const [idle,c,d]=await check()
  expect(idle).toBe(0)
  expect(c).toEqual(d)
})
