// SPDX-License-Identifier: Apache-2.0
import { test, expect } from '@playwright/test'
import { sandbox, load, withoutFloatTargets } from './browser.mjs'
import { panel, shell } from './fixture.mjs'
import { Writer } from '../model/pack.mjs'

const matte = panel({maps:false,edit(j,p) {
  p.material = 0
  j.materials = [{pbrMetallicRoughness:{metallicFactor:0,roughnessFactor:.75,baseColorFactor:[.33,.33,.33,1]}}]
}})

// A flat fan with a small plate just above it. Interpolating the occlusion
// at the hub spreads its shadow across the entire fan.
function plate(scale, curved=false) {
  const w=new Writer(), j=w.json
  j.nodes[0].scale=scale
  function face(points,mode) {
    const position=points.flat(), normal=points.flatMap(([x,y])=>
      curved && mode===6 ? [x*.6,y*.6,Math.sqrt(1-.36*(x*x+y*y))] : [0,0,1])
    const axes=[0,1,2].map(i=>points.map(p=>p[i]))
    j.meshes[0].primitives.push({mode,attributes:{
      POSITION:w.accessor(new Float32Array(position),'VEC3',{
        min:axes.map(a=>Math.min(...a)),max:axes.map(a=>Math.max(...a)),
      }),
      NORMAL:w.accessor(new Float32Array(normal),'VEC3'),
    }})
  }
  const rim=Array.from({length:192},(_,i)=>[Math.cos(i*Math.PI/96),Math.sin(i*Math.PI/96),0])
  face([[0,0,0],...rim,rim[0]],6)
  face([[-.35,0,.1],[.35,0,.1],[-.35,.25,.1],[.35,.25,.1]],5)
  return w.finish()
}

test('irregular Clay keeps contact under a plate, including after Wire and reflection',async ({page})=>{
  await sandbox(page)
  await page.evaluate(()=>{
    const draw=gl.drawArrays.bind(gl)
    window.points=0
    gl.drawArrays=(mode,...args)=>{
      if (mode===gl.POINTS) points++
      draw(mode,...args)
    }
  })
  for (const scale of [[1,1,1],[-1,1,1],[.25,1,1]]) {
    await load(page,plate(scale))
    const result=await page.evaluate(async()=>{
      await readMode('wireframe')
      const near=await readMode('solid',.5,.49)
      const far=samplePixel(.5,.31)
      viewer.rotate(23,-7)
      await frame()
      viewer.reset()
      await frame()
      const repeat=samplePixel(.5,.49)
      const done=viewer.frames
      await frame()
      return {points,near,far,repeat,idle:viewer.frames===done}
    })
    expect(result.idle).toBe(true)
    expect(result.points).toBe(0)
    expect(result.near).toEqual(result.repeat)
    expect(result.near[3]).toBe(255)
    expect(result.far[0]-result.near[0]).toBeGreaterThan(7)
  }
  // The same triangle lengths on a smoothly shaded surface keep vertex AO.
  await load(page,plate([1,1,1],true))
  expect(await page.evaluate(async()=>{
    await readMode('solid')
    return points
  })).toBeGreaterThan(0)
})

for (const floats of [true,false]) {
  test('sparse Clay is independent of the first exploded view, float targets '+floats,async ({page})=>{
    if (!floats) await withoutFloatTargets(page)
    await sandbox(page,{entrance:false})
    const info=await load(page,plate([1,1,1]))
    if (!floats) expect(info.warnings.join(' ')).toContain('Floating-point render targets')
    const result=await page.evaluate(async()=>{
      const locations=new WeakSet(), find=gl.getUniformLocation.bind(gl), set=gl.uniform1f.bind(gl)
      let value
      gl.getUniformLocation=(program,name)=>{
        const location=find(program,name)
        if (location && name==='depthAO') locations.add(location)
        return location
      }
      gl.uniform1f=(location,v)=>{
        if (locations.has(location)) value=v
        set(location,v)
      }
      const sample=async explode=>{
        viewer.setInspection({explode})
        const pixel=await readMode('solid',.5,.49)
        return {value,pixel}
      }
      return [await sample(.001),await sample(0),await sample(.001),await sample(0)]
    })
    expect(result.map(frame=>frame.value)).toEqual([1,2,1,2])
    expect(result.slice(2)).toEqual(result.slice(0,2))
  })
}

test('stage values are immutable, atomic and coalesced, including across a model swap',async ({page}) => {
  await sandbox(page,{lighting:{key:{azimuth:0,intensity:20},ambient:.1}})
  await load(page,matte)
  const result = await page.evaluate(async data => {
    const start = viewer.lighting
    const initial = await readMode('textured')
    const input = { fill:{color:'#BB0022'}, key:{intensity:4} }
    const before = viewer.frames
    viewer.setLighting(input)
    input.key.intensity = 23
    const active = viewer.lighting
    for (let i=0;i<150;i++) viewer.setLighting({key:{intensity:i/10}})
    await frame()
    const delta = viewer.frames-before
    const applied = viewer.lighting
    const invalid = [null,{},[],new Date(),{exposure:-4},{ambient:2.1},{unknown:1},{fill:3},
      {key:null},{key:{azimuth:181}},{key:{elevation:-91}},{rim:{distance:1.99}},{key:{size:91}},
      {key:{color:'#123'}},{fill:{shadow:1.1}},{fill:{intensity:201}},{key:{intensity:NaN}},
      {key:{intensity:Infinity}},{exposure:'0'},JSON.parse('{"__proto__":{"ambient":1}}'),
      {key:{azimuth:4},rim:{color:'secret'}}]
    invalid[1] = Object.create({intensity:2})
    const codes = invalid.map(patch=>{
      try { viewer.setLighting(patch); return 'accepted' } catch(e) { return e.code }
    })
    viewer.setLighting({})
    viewer.setLighting(applied)
    viewer.setLighting({fill:{color:'#BB0022'}})
    await frame()
    const quiet = delta+before === viewer.frames && applied === viewer.lighting
    await viewer.load(unpack(data))
    const same = applied === viewer.lighting
    viewer.resetLighting()
    await frame()
    const defaults = viewer.lighting
    const original = samplePixel()
    viewer.setLighting({key:{intensity:0},fill:{intensity:0},rim:{intensity:0}})
    await frame()
    const dark = samplePixel()
    viewer.setLighting({fill:{intensity:80,color:'#0000ff'}})
    await frame()
    const blue = samplePixel()
    viewer.resetLighting()
    await frame()
    const reset = samplePixel()
    const frames = viewer.frames
    viewer.resetLighting()
    await frame()
    const idle = viewer.frames === frames
    viewer.destroy()
    let disposed
    try { viewer.resetLighting() } catch(e) { disposed=e.code }
    return {initial,start,active,delta,invalid:[...new Set(codes)],quiet,same,defaults,original,dark,blue,reset,idle,
      frozen:[start,active,active.key,active.rim,applied.fill].every(Object.isFrozen),disposed}
  },matte.toString('base64'))
  expect(result.frozen).toBe(true)
  expect(result.start.key.intensity).toBe(20)
  expect(result.active.key.intensity).toBe(4)
  expect(result.active.fill.color).toBe('#bb0022')
  expect(result.delta).toBe(1)
  expect(result.invalid).toEqual(['lighting'])
  expect(result.quiet && result.same && result.idle).toBe(true)
  expect(result.defaults.key).toEqual({azimuth:15,elevation:7,intensity:52,distance:7.6,color:'#ffffff',size:21,shadow:1})
  expect(result.initial).not.toEqual(result.original)
  expect(result.dark).toEqual([0,0,0,255])
  expect(result.blue[2]).toBeGreaterThan(result.blue[0]+60)
  expect(result.reset).toEqual(result.original)
  expect(result.disposed).toBe('disposed')
})

test('portrait crop, object-space relief, transparent layer and topology metadata stay independent of light',async ({page}) => {
  await sandbox(page,{pixelRatio:1})
  const result = await page.evaluate(async data => {
    const src = unpack(data)
    const pairs = new Uint32Array([0,1])
    const primitives = [{mesh:0,primitive:0,surface:'skin',quadPairs:pairs},{mesh:0,primitive:1,surface:'cornea'}]
    const started = viewer.load(src,{profile:'portrait',primitives})
    pairs.fill(999)
    primitives[1].surface = 'skin'
    const model = await started
    const camera = viewer.camera
    const normals = await readMode('normal')
    viewer.rotate(-30,0)
    const moved = await readMode('normal')
    viewer.reset()
    const samples = []
    for (const mode of model.modes.filter(m=>m!=='textured')) {
      const a = await readMode(mode)
      const before = viewer.frames
      viewer.setLighting({exposure:viewer.lighting.exposure===2 ? -2 : 2})
      await frame()
      const idle = before === viewer.frames
      const b = await readMode(mode)
      samples.push({mode,a,b,idle})
    }
    const wire = viewer.wireframe
    const zoom = viewer.camera.zoom
    viewer.zoom(.01)
    const minZoom = viewer.camera.zoom
    await viewer.load(src,{profile:'portrait',primitives})
    await readMode('wireframe')
    const invalid = viewer.wireframe
    const object = await viewer.load(src,{profile:'object',wireframe:'triangles'})
    await readMode('wireframe')
    return {profile:model.profile,camera,zoom,minZoom,normals,moved,samples,wire,invalid,
      object:object.profile,fallback:viewer.wireframe}
  },shell().toString('base64'))
  expect(result.profile).toBe('portrait')
  expect(result.camera.yaw).toBe(30)
  expect(result.zoom).toBe(1)
  expect(result.minZoom).toBe(.625)
  expect(result.normals.every((v,i)=>Math.abs(v-result.moved[i])<=2)).toBe(true)
  for (const {mode,a,b,idle} of result.samples) {
    expect(a,mode).toEqual(b)
    expect(idle,mode).toBe(true)
    if (mode==='baseColor') expect(a).toEqual([17,64,224,255])
    if (mode==='roughness') expect(a[0]).toBeGreaterThan(130)
    if (mode==='wireframe') expect(a[3]).toBe(0)
  }
  expect(result.wire.provided).toBe(1)
  expect(result.invalid.fallback).toBe(true)
  expect(result.object).toBe('object')
  expect(result.fallback).toEqual({inferred:0,provided:0,fallback:false})
})

test('iframe lighting requires an explicit child capability and fresh, validated messages',async ({page}) => {
  for (const enabled of [false,true]) {
    if (enabled) await page.route('**/frame.html',async route=>{
      const response = await route.fetch()
      await route.fulfill({response,body:(await response.text()).replace('<main>','<main data-lighting>')})
    })
    await page.goto('/iframe.html')
    await expect(page.locator('output')).toHaveText('')
    const response = await page.evaluate(async enabled=>{
      const target = document.querySelector('iframe').contentWindow
      const reply = []
      window.addEventListener('message',e=>{
        if (e.source===target && e.origin===location.origin) reply.push(e.data)
      })
      const first = {type:'kf:lighting',v:1,id:2,patch:{exposure:1}}
      for (const bad of [ {...first,v:2},{...first,id:1},{...first,link:'invalid'} ]) target.postMessage(bad,location.origin)
      for (const [source,origin] of [[target,location.origin],[window,'https://invalid.example']]) {
        target.dispatchEvent(new MessageEvent('message',{origin,source,data:JSON.parse(JSON.stringify(first))}))
      }
      target.postMessage(first,location.origin)
      target.postMessage(first,location.origin)
      target.postMessage({...first,id:3,patch:{rim:{size:-5}}},location.origin)
      target.postMessage({...first,id:3},location.origin) // The failed request consumed this ID.
      target.postMessage({type:'kf:reset-lighting',v:1,id:4},location.origin)
      for (let i=0;i<(enabled ? 100 : 12)&&reply.length<3;i++) await new Promise(r=>setTimeout(r,15))
      return reply
    },enabled)
    expect(response).toEqual(enabled ? [{type:'kf:lit',v:1,id:2},{type:'kf:error',v:1,id:3},
      {type:'kf:lit',v:1,id:4}] : [])
  }
})

test('optional entrance ends once and leaves explicit navigation, replacements and reduced motion alone',async ({page}) => {
  await page.emulateMedia({reducedMotion:'no-preference'})
  await page.goto('/frame.html')
  const encoded = matte.toString('base64')
  const state = await page.evaluate(async source=>{
    const {createViewer} = await import('./viewer.js')
    const frames = []
    const viewer = createViewer(document.querySelector('main'), {entrance:true,onFrame:b=>frames.push(b.height)})
    const bytes = Uint8Array.from(atob(source),c=>c.charCodeAt(0)).buffer
    const portrait = {profile:'portrait'}
    const wait = ms=>new Promise(r=>setTimeout(r,ms))
    const raf = ()=>new Promise(requestAnimationFrame)
    await viewer.load(bytes,portrait)
    await wait(870)
    const final = viewer.frames
    const first = frames[0], last = frames.at(-1)
    await wait(160)
    const stable = viewer.frames===final
    await viewer.load(bytes,portrait)
    viewer.rotate(19,-6)
    viewer.zoom(1.5)
    await raf()
    const before = viewer.frames
    await wait(140)
    const kept = viewer.camera, idle = viewer.frames===before
    await viewer.load(bytes,portrait)
    const abort = viewer.load(bytes,{profile:'portrait',view:{yaw:12}})
    await abort
    const done = viewer.frames
    await wait(150)
    const stopped = viewer.frames===done && !viewer.canvas.getAnimations().length && viewer.camera.yaw===12
    await viewer.load(bytes,portrait)
    viewer.destroy()
    const count = viewer.frames
    await wait(100)
    return {first,last,final,stable,idle,kept,stopped,destroyed:count===viewer.frames}
  },encoded)
  expect(state.first/state.last).toBeCloseTo(1/1.15,1)
  expect(state.final).toBeGreaterThan(1)
  expect(state.stable && state.idle && state.stopped && state.destroyed).toBe(true)
  expect(state.kept).toMatchObject({yaw:49,pitch:-6,zoom:1.5})
  await page.emulateMedia({reducedMotion:'reduce'})
  await sandbox(page,{entrance:true})
  const reduced = await page.evaluate(async s=>{
    await viewer.load(unpack(s),{profile:'portrait'})
    await frame()
    await frame()
    return [viewer.frames,viewer.canvas.getAnimations().length,viewer.camera.yaw]
  },encoded)
  expect(reduced).toEqual([1,0,30])
})

test('a lifted portrait stays under the wheel, and color-only materials respond to the rig',async ({page}) => {
  await page.setViewportSize({width:800,height:640})
  await sandbox(page,{wheel:'always'})
  const image = panel({edit(j) {
    j.materials = [{pbrMetallicRoughness:{baseColorTexture:{index:0}}}]
  }})
  const result = await page.evaluate(async source=>{
    const model = await viewer.load(unpack(source),{primitives:[{mesh:0,primitive:0,surface:'skin'}]})
    const lit = await readMode('textured')
    viewer.setLighting({key:{intensity:0},fill:{intensity:0},rim:{intensity:0}})
    const off = await readMode('textured')
    viewer.canvas.dispatchEvent(new WheelEvent('wheel',{clientX:400,clientY:272,deltaY:-200,cancelable:true}))
    const wheel = viewer.camera
    viewer.reset()
    viewer.zoom(2,.125,-.1)
    const point = viewer.camera
    viewer.reset()
    viewer.zoom(2)
    const center = viewer.camera
    const forced = await viewer.load(unpack(source),{profile:'object',
      primitives:[{mesh:0,primitive:0,surface:'skin'}]})
    return {profile:model.profile,forced:forced.profile,lit,off,wheel,point,center}
  },image.toString('base64'))
  expect(result.profile).toBe('portrait')
  expect(result.forced).toBe('object')
  expect(result.lit[2]).toBeGreaterThan(50)
  expect(result.off).toEqual([0,0,0,255])
  expect(result.wheel.zoom).toBeGreaterThan(1)
  expect(result.wheel.panY).toBeCloseTo(0,6)
  expect(result.point.panX).toBeCloseTo(-.125,6)
  expect(result.point.panY).toBeCloseTo(.025,6)
  expect(result.center.panY).toBe(0)
})
