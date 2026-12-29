// SPDX-License-Identifier: Apache-2.0
import { test, expect } from '@playwright/test'
import { sandbox } from './browser.mjs'
import { panel } from './fixture.mjs'
import { Writer } from '../model/pack.mjs'

// Keep the sample on the same long diagonal at every zoom. Measuring the
// middle excludes changes in the length of the projected boundary.
test('core strokes use the loaded zoom, coalesce edits and keep the topology report',async ({page})=>{
  await page.goto('/frame.html')
  const result = await page.evaluate(async encoded=>{
    const {createCore} = await import('./core.js')
    const canvas = document.createElement('canvas')
    canvas.style.width=canvas.style.height='320px'
    document.querySelector('main').append(canvas)
    const appearance = {wireframeColor:'#EA9512',wireframeWidth:1}
    const v = createCore(canvas,{appearance})
    appearance.wireframeWidth=3
    const gl = canvas.getContext('webgl2'), frame=()=>new Promise(requestAnimationFrame)
    const source=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0)).buffer
    await v.load(source,{view:{zoom:2},wireframe:'triangles'})
    const settings=v.settings
    const rejected=[]
    for (const bad of [null,[],{contrast:1},{wireframeOpacity:Infinity},{wireframeWidth:0},
      {wireframeColor:'#fff'},{wireframeAdaptive:'true'},{get wireframeWidth(){return 2}}]) {
      try { v.setSettings(bad); rejected.push(false) } catch(e) { rejected.push(e.code==='settings') }
    }
    const atomic=v.settings===settings && Object.isFrozen(settings)
    v.setMode('wireframe')
    const report=v.wireframe
    const sample=async()=>{
      await frame()
      const pixels=new Uint8Array(64*64*4)
      gl.readPixels(128,128,64,64,gl.RGBA,gl.UNSIGNED_BYTE,pixels)
      return pixels.reduce((sum,c,i)=>sum+(i%4===3?c:0),0)
    }
    const home=await sample()
    v.zoom(.5)
    const far=await sample()
    v.setSettings({wireframeAdaptive:false})
    const fixed=await sample()
    v.setSettings({wireframeAdaptive:true})
    v.zoom(4)
    const near=await sample()
    v.reset()
    const reset=await sample(), frames=v.frames
    for(let i=1;i<=20;i++) v.setSettings({wireframeOpacity:i/20})
    const full=await sample()
    v.setSettings({wireframeOpacity:1})
    await frame()
    const paints=v.frames-frames
    v.setSettings({wireframeOpacity:0})
    const hidden=await sample(), same=v.wireframe===report
    await v.load(source,{view:{zoom:.65},wireframe:'triangles'})
    v.setMode('wireframe')
    const replaced=await sample()
    v.resetSettings()
    const restored=await sample(), defaults=v.settings
    v.setMode('textured')
    v.setInspection({wireOverlay:true})
    await frame()
    const previous=v.frames
    v.setSettings({wireframeWidth:2})
    v.setSettings({wireframeOpacity:.5})
    await frame()
    const overlayPaints=v.frames-previous
    v.destroy()
    let disposed
    try { v.resetSettings() } catch(e) { disposed=e.code }
    return {settings,atomic,rejected,home,far,fixed,near,reset,full,paints,hidden,same,replaced,
      restored,defaults,disposed,overlayPaints,error:gl.getError()}
  },panel({maps:false}).toString('base64'))
  expect(result).toMatchObject({atomic:true,same:true,paints:1,overlayPaints:1,hidden:0,replaced:0,error:0,disposed:'disposed',
    settings:{wireframeColor:'#ea9512',wireframeOpacity:.72,wireframeWidth:1,wireframeAdaptive:true},
    defaults:{wireframeColor:null,wireframeOpacity:.72,wireframeWidth:1,wireframeAdaptive:true}})
  expect(result.rejected.every(Boolean)).toBe(true)
  expect(result.far).toBeGreaterThan(0)
  expect(result.far).toBeLessThan(result.fixed*.6)
  expect(result.near).toBeGreaterThan(result.home)
  expect(result.full).toBeGreaterThan(result.home)
  for (const key of ['reset','fixed','restored']) expect(result[key]/result.home,key).toBeCloseTo(1,2)
})

test('width, opacity and auto color work for antialiased, masked and blended edges',async ({page})=>{
  await sandbox(page,{controls:false,appearance:{wireframeAdaptive:false}})
  for (const alphaMode of ['OPAQUE','MASK','BLEND']) {
    const file=panel({edit(j){j.materials[0].alphaMode=alphaMode}})
    const out=await page.evaluate(async src=>{
      await viewer.load(unpack(src),{wireframe:'triangles'})
      viewer.setMode('wireframe')
      const sample=async patch=>{
        viewer.setSettings(patch)
        await frame()
        const pixels=new Uint8Array(64*64*4)
        gl.readPixels(gl.drawingBufferWidth/2-32,gl.drawingBufferHeight/2-32,64,64,gl.RGBA,gl.UNSIGNED_BYTE,pixels)
        return pixels.reduce((sum,c,i)=>sum+(i%4===3?c:0),0)
      }
      const thin=await sample({wireframeWidth:.25,wireframeOpacity:.72})
      const normal=await sample({wireframeWidth:1})
      const wide=await sample({wireframeWidth:4})
      const faint=await sample({wireframeOpacity:.1})
      const hidden=await sample({wireframeOpacity:0})
      return {thin,normal,wide,faint,hidden,lineWidth:gl.getParameter(gl.LINE_WIDTH),error:gl.getError()}
    },file.toString('base64'))
    expect(out,alphaMode).toMatchObject({hidden:0,lineWidth:1,error:0})
    expect(out.thin).toBeGreaterThan(0)
    expect(out.normal).toBeGreaterThan(out.thin)
    expect(out.wide).toBeGreaterThan(out.normal*(alphaMode==='OPAQUE'?2:1))
    expect(out.faint).toBeLessThan(out.wide)
  }
})

function grid(n,{bowed=false,masked=false}={}) {
  const w=new Writer(), points=[], indices=[]
  for (let y=0;y<=n;y++) for (let x=0;x<=n;x++) {
    const i=points.length/3, a=2*x/n-1
    points.push(a,2*y/n-1,bowed ? .25*(1-a*a) : 0)
    if (x && y) indices.push(i-n-2,i-n-1,i,i-n-2,i,i-1)
  }
  const POSITION=w.accessor(new Float32Array(points),'VEC3',{min:[-1,-1,0],max:[1,1,bowed ? .25 : 0]})
  if (masked) w.json.materials=[{alphaMode:'MASK'}]
  w.json.meshes[0].primitives.push({material:masked?0:undefined,attributes:{POSITION},
    indices:w.accessor(new Uint32Array(indices),'SCALAR',{},true)})
  return w.finish().toString('base64')
}

test('distant quads and repeated triangle sides stay visible without saturating the frame',async ({page})=>{
  // Software WebGL rasterizes the dense grid 18 times with a synchronous
  // pixel read after each draw. Keep the grid density and every comparison.
  if (process.platform==='linux') test.setTimeout(240_000)
  await page.setViewportSize({width:320,height:320})
  await sandbox(page,{controls:false})
  for (const [wireframe,masked] of [['auto',false],['triangles',false],['triangles',true]]) {
    const rows=await page.evaluate(async ([encoded,wireframe])=>{
      await viewer.load(unpack(encoded),{wireframe,view:{zoom:1.36}})
      viewer.setMode('wireframe')
      const rows=[]
      for (const z of [1,.5,.25]) {
        viewer.reset()
        viewer.zoom(z)
        const row=[]
        for (const wireframeAdaptive of [false,true]) {
          viewer.setSettings({wireframeAdaptive})
          await frame()
          const pixels=new Uint8Array(40*40*4)
          gl.readPixels(140,140,40,40,gl.RGBA,gl.UNSIGNED_BYTE,pixels)
          row.push(pixels.reduce((sum,c,i)=>sum+(i%4===3?c:0),0)/1600)
        }
        rows.push(row)
      }
      return rows
    },[grid(180,{masked}),wireframe])
    const [home,half,quarter]=rows
    expect(home[1]).toBeCloseTo(home[0],1)
    expect(half[1],wireframe).toBeLessThan(half[0]*.85)
    expect(quarter[1]).toBeLessThan(half[1])
    expect(quarter[1]).toBeGreaterThan(10)
  }
})

test('automatic portrait guides and a single custom color share the same coverage',async ({page})=>{
  await sandbox(page,{controls:false})
  const results=await page.evaluate(async encoded=>{
    await viewer.load(unpack(encoded),{profile:'portrait',view:{yaw:0,zoom:1.5},
      primitives:[{mesh:0,primitive:0,surface:'skin'}]})
    viewer.setMode('wireframe')
    const samples=[]
    for (const wireframeColor of [null,'#00ff00']) {
      viewer.setSettings({wireframeColor})
      await frame()
      const pixels=new Uint8Array(gl.drawingBufferWidth*gl.drawingBufferHeight*4)
      gl.readPixels(0,0,gl.drawingBufferWidth,gl.drawingBufferHeight,gl.RGBA,gl.UNSIGNED_BYTE,pixels)
      let ink=0,guides=0,green=0
      for (let i=0;i<pixels.length;i+=4) {
        ink+=pixels[i+3]
        if (pixels[i]>pixels[i+1]+30 && pixels[i+2]>pixels[i+1]+30) guides++
        if (pixels[i+1]>pixels[i]+30) green++
      }
      samples.push({ink,guides,green})
    }
    return samples
  },grid(32,{bowed:true}))
  expect(results[0].guides).toBeGreaterThan(50)
  expect(results[1].guides).toBe(0)
  expect(results[1].green).toBeGreaterThan(results[0].guides)
  expect(results[1].ink).toBe(results[0].ink)
})
