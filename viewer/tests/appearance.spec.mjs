// SPDX-License-Identifier: Apache-2.0
import { test, expect } from '@playwright/test'
import { sandbox, load, similar } from './browser.mjs'
import { panel } from './fixture.mjs'
import { png } from '../model/pack.mjs'

const chart = panel({edit(j){
  j.extensionsUsed.push('KHR_materials_unlit')
  j.materials[0].extensions.KHR_materials_unlit = {}
  j.materials[0].pbrMetallicRoughness.baseColorFactor = [1,1,1,1]
}})
const light = panel({maps:false,edit(j,p){
  p.material=0
  j.materials=[{pbrMetallicRoughness:{metallicFactor:0,roughnessFactor:.4}}]
}})
const swap = 'TITLE "private file"\r\n# location\r\nLUT_3D_SIZE 2\n'+Array.from({length:8},(_,i)=>
  [i>>2,i>>1&1,i&1].join(' ')).join('\n')
const backdrop = png(12,10,()=>[155,66,33],3).toString('base64')

test('Material alone receives display-space curves and red-fastest trilinear grading',async ({page})=>{
  await sandbox(page)
  await load(page,chart)
  const {pixels,maps} = await page.evaluate(async cube=>{
    const pixels=[]
    const compare=async()=>{
      const values=[]
      for (const mode of viewer.model.modes.slice(1)) values.push(await readMode(mode))
      return values
    }
    const before = await compare()
    pixels.push(await readMode('textured'))
    for (const lut of [cube,'LUT_1D_SIZE 2\n0 0 0\n1 1 1\n',
      'DOMAIN_MIN 0.1 0 .50\nDOMAIN_MAX .2 .5 .7\nLUT_1D_SIZE 2\n0 0 0\n+1 1. 1e0']) {
      viewer.setLUT(lut)
      pixels.push(await readMode('textured'))
    }
    viewer.setSettings({contrast:.4,saturation:.1,toneMapping:'linear'})
    const after=await compare()
    viewer.resetSettings()
    pixels.push(await readMode('textured'))
    return {pixels,maps:JSON.stringify(before)===JSON.stringify(after)}
  },swap)
  similar(pixels[0],[17,64,224,255])
  similar(pixels[1],[224,64,17,255])
  similar(pixels[2],pixels[0])
  similar(pixels[3],[0,128,255,255],2)
  expect(pixels[4]).toEqual(pixels[0])
  expect(maps).toBe(true)
})

test('tone curves affect lit pixels, respect selected mode and coalesce updates',async ({page})=>{
  await sandbox(page,{appearance:{contrast:.9}})
  await load(page,light)
  const data = await page.evaluate(async()=>{
    const initial=viewer.settings.contrast
    viewer.resetSettings()
    const base=await readMode('textured')
    const frames=viewer.frames
    for(let i=1;i<=100;i++) viewer.setSettings({saturation:i/100,toneMapping:'reinhard'})
    await frame()
    const first=samplePixel()
    const count=viewer.frames-frames
    viewer.setSettings({toneMapping:'linear'})
    await frame()
    const second=samplePixel()
    await readMode('solid')
    const old=viewer.frames
    viewer.setSettings({background:'transparent',contrast:0,wireframeColor:'#1f00DF',
      wireframeWidth:2,wireframeOpacity:.35,wireframeAdaptive:false})
    await frame()
    const quiet=viewer.frames===old
    viewer.resetSettings()
    return {initial,base,first,second,count,quiet,reset:await readMode('textured')}
  })
  expect(data.initial).toBe(.9)
  expect(data.base).not.toEqual(data.first)
  expect(data.first).not.toEqual(data.second)
  expect(data.count).toBe(1)
  expect(data.quiet).toBe(true)
  expect(data.reset).toEqual(data.base)
})

test('atomic presets round trip and a legacy rig preserves the image, wire and curve',async ({page})=>{
  await sandbox(page)
  await load(page,chart)
  const data=await page.evaluate(async ([cube,bg])=>{
    const root=viewer.canvas.parentElement
    const original=viewer.exportSettings()
    const legacy=JSON.stringify(viewer.lighting,null,2)
    const wrong=async fn=>{try {await fn();return false}catch{return true}}
    const settings={lighting:{key:{size:4},fill:{distance:12}},toneMapping:'linear',saturation:.65,contrast:1.3,
      wireframeColor:'#abCDEF',wireframeOpacity:.36,wireframeWidth:1.75,wireframeAdaptive:false,background:'#882299'}
    viewer.setSettings(settings)
    settings.lighting.key.size=90
    viewer.setLUT(cube)
    await viewer.setBackgroundImage(new File([unpack(bg)],'private.png'))
    const text=viewer.exportSettings()
    const s=viewer.settings
    const {wireframeOpacity,wireframeWidth,wireframeAdaptive,...v1}=s
    const pose=viewer.camera, model=viewer.model
    const invalid=[]
    for(const obj of [{},null,[],{...s,extra:true},{...s,version:2},{...s,lighting:{key:{size:2}}},
      {...s,lighting:{...s.lighting,key:{...s.lighting.key,size:500}}},{...s,contrast:-.1},{...s,background:'url(x)'},
      {...s,saturation:'1'},{...s,toneMapping:null},{...s,wireframeColor:'#abc'},{...s,lut:{...s.lut,min:[0,1]}},
      {...v1,wireframeOpacity},{...v1,wireframeWidth,wireframeAdaptive},{...v1,wireframeColor:undefined},
      {...s,wireframeOpacity:-.01},{...s,wireframeOpacity:1.01},{...s,wireframeOpacity:null},
      {...s,wireframeWidth:.24},{...s,wireframeWidth:4.01},{...s,wireframeAdaptive:'false'},
      {...s,lut:{...s.lut,data:'A'}},{...s,lut:{...s.lut,data:'/////'+s.lut.data.slice(5)}}]) {
      invalid.push(await wrong(()=>viewer.importSettings(JSON.stringify(obj))))
    }
    for(const text of ['<','{"__proto__":{}}',' '.repeat(5*1024**2+1)])
      invalid.push(await wrong(()=>viewer.importSettings(text)))
    for(const bad of [{contrast:NaN},{lighting:{key:{size:3}},background:'file:///x'},
      {wireframeWidth:Infinity},{wireframeOpacity:NaN},{wireframeAdaptive:0},{wireframeWidth:'1'},
      {wireframeOpacity:undefined},{get wireframeWidth(){return 2}},{wireframeAdaptive:null},
      {get contrast(){return 1}},Object.create({saturation:1}),{lut:{...s.lut,title:'name'}}])
      invalid.push(await wrong(()=>viewer.setSettings(bad)))
    const rows='0 0 0\n1 1 1'
    for(const header of ['','LUT_1D_SIZE 3','LUT_3D_SIZE 2','LUT_3D_SIZE 66','LUT_1D_SIZE 65537',
      'LUT_1D_SIZE 2\nDOMAIN_MAX 1 0 1','LUT_1D_SIZE 2\nLUT_1D_SIZE 2','LUT_1D_SIZE 2\nLUT_3D_SIZE 2',
      'LUT_1D_SIZE 2\n0 0 0','LUT_1D_SIZE 2\nDOMAIN_MIN nan 1 1','LUT_1D_SIZE 2\nUNKNOWN 1'])
      invalid.push(await wrong(()=>viewer.setLUT(header+'\n'+rows)))
    for(const bad of ['NaN','0x11','Infinity','1e60','65505','1,0','1foo'])
      invalid.push(await wrong(()=>viewer.setLUT('LUT_1D_SIZE 2\n0 0 0\n1 1 '+bad)))
    invalid.push(await wrong(()=>viewer.setBackgroundImage(new Blob(['<svg/>'],{type:'image/png'}))))
    const unchanged=s===viewer.settings && viewer.hasBackgroundImage && viewer.exportSettings()===text &&
      JSON.stringify(viewer.camera)===JSON.stringify(pose) && viewer.model===model
    viewer.importSettings(legacy)
    const old=JSON.stringify(viewer.lighting,null,2)===legacy && viewer.settings.wireframeColor==='#abcdef' &&
      viewer.settings.lut===s.lut && viewer.hasBackgroundImage && viewer.settings.wireframeOpacity===.36 &&
      viewer.settings.wireframeWidth===1.75 && !viewer.settings.wireframeAdaptive
    viewer.importSettings(JSON.stringify(v1))
    const migrated=viewer.settings.wireframeOpacity===.72 && viewer.settings.wireframeWidth===1 &&
      viewer.settings.wireframeAdaptive && viewer.settings.wireframeColor==='#abcdef'
    viewer.importSettings(text)
    const full=viewer.exportSettings()===text && !viewer.hasBackgroundImage && viewer.lighting.key.size===4 &&
      getComputedStyle(root).backgroundColor==='rgb(136, 34, 153)'
    viewer.resetSettings()
    return {invalid,unchanged,old,migrated,full,reset:viewer.exportSettings()===original,
      frozen:[s,s.lut,s.lut.min,s.lut.max,s.lighting,s.lighting.key].every(Object.isFrozen),
      clean:!/(private|location|blob:|file:|\.glb|http|camera|photo)/i.test(text)}
  },[swap,backdrop])
  expect(data.invalid.every(Boolean),JSON.stringify(data)).toBe(true)
  for(const key of ['unchanged','old','migrated','full','reset','frozen','clean']) expect(data[key],key).toBe(true)
})

test('largest 1D and 3D tables survive export, re-import and GPU lookup',async ({page})=>{
  test.setTimeout(60_000)
  await sandbox(page)
  await load(page,chart)
  const results=await page.evaluate(async()=>{
    const results=[]
    for(const cube of ['LUT_1D_SIZE 65536\n'+'1 0 0\n'.repeat(32768)+'0 0 1\n'.repeat(32768),
      'LUT_3D_SIZE 65\n'+'.5 0 1\n'.repeat(65**3)]) {
      viewer.setLUT(cube)
      const before=await readMode('textured')
      const json=viewer.exportSettings()
      viewer.resetSettings()
      viewer.importSettings(json)
      results.push({before,after:await readMode('textured'),same:viewer.exportSettings()===json,len:json.length})
    }
    return results
  })
  similar(results[0].before,[255,0,255,255])
  similar(results[1].before,[128,0,255,255])
  expect(results[1].len).toBeGreaterThan(4*1024**2)
  for(const r of results) {
    expect(r.before).toEqual(r.after)
    expect(r.same).toBe(true)
  }
})

test('background respects the host, failed uploads are atomic and late decodes cannot win',async({page})=>{
  await sandbox(page,{releaseContextOnDestroy:false})
  await load(page,chart)
  const status=await page.evaluate(async ([cube,png])=>{
    const root=viewer.canvas.parentElement
    root.parentElement.style.setProperty('--kf-background','#22aa66')
    const urls=new Set(),textures=new Set()
    const make=URL.createObjectURL,free=URL.revokeObjectURL
    URL.createObjectURL=b=>{const url=make(b);urls.add(url);return url}
    URL.revokeObjectURL=s=>{urls.delete(s);free(s)}
    const create=gl.createTexture.bind(gl),drop=gl.deleteTexture.bind(gl)
    gl.createTexture=()=>{const t=create();textures.add(t);return t}
    gl.deleteTexture=t=>{textures.delete(t);drop(t)}
    const bg=new Blob([unpack(png)])
    const late=new Blob([bg])
    let finish
    late.arrayBuffer=()=>new Promise(resolve=>finish=resolve)
    const aborted=viewer.setBackgroundImage(late).catch(e=>e.name)
    for(let i=0;i<4;i++) await viewer.setBackgroundImage(bg)
    finish(unpack(png))
    viewer.setLUT(cube)
    viewer.setLUT('LUT_1D_SIZE 2\n0 0 0\n1 1 1')
    const before=viewer.settings, pixel=await readMode('textured')
    gl.createTexture=()=>null
    let failure
    try {viewer.setLUT(cube)} catch (e) {failure=e.code}
    const result={failure,unchanged:viewer.settings===before,pixel,again:await readMode('textured'),
      late:await aborted,urls:urls.size,textures:textures.size,base:getComputedStyle(root).backgroundColor}
    viewer.destroy()
    return {...result,after:[urls.size,textures.size]}
  },[swap,png(6,5,()=>[100,200,30,0]).toString('base64')])
  expect(status).toMatchObject({failure:'memory',unchanged:true,late:'AbortError',urls:1,textures:1,
    base:'rgb(34, 170, 102)',after:[0,0]})
  expect(status.again).toEqual(status.pixel)
})

test('custom strokes preserve coverage and reset on opaque and cutout geometry',async({page})=>{
  await sandbox(page)
  for(const alphaMode of ['OPAQUE','MASK']){
    const mesh=panel({edit(j){j.materials[0].alphaMode=alphaMode}})
    const result=await page.evaluate(async bytes=>{
      await viewer.load(unpack(bytes),{wireframe:'triangles'})
      const original=await readMode('wireframe',.5)
      viewer.setSettings({wireframeColor:'#e5002a'})
      const colored=await readMode('wireframe',.5)
      viewer.setSettings({wireframeColor:null})
      const reset=await readMode('wireframe',.5)
      return {original,colored,reset}
    },mesh.toString('base64'))
    expect(result.original).toEqual(result.reset)
    expect(result.colored[3]).toBe(result.original[3])
    expect(result.colored[0]).toBeGreaterThan(result.colored[1]+35)
  }
})
