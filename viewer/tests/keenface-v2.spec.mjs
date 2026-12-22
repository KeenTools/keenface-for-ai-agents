// SPDX-License-Identifier: Apache-2.0
import { test, expect } from '@playwright/test'
import { panel } from './fixture.mjs'
import { png } from '../model/pack.mjs'

test('v2 preview keeps sparse camera slots, the original intrinsics and a working 3D fallback', async ({page})=>{
  const external=[]
  page.on('request',r=>{if (!['127.0.0.1','localhost',''].includes(new URL(r.url()).hostname)) external.push(r.resourceType())})
  await page.setViewportSize({width:640,height:480})
  await page.goto('/frame.html')
  await page.addStyleTag({url:'./photo.css'})
  const result=await page.evaluate(async ({model,original})=>{
    const {createPhotoViewer}=await import('./photo.js')
    const {showHead}=await import('./keenface-v2.js')
    const v=createPhotoViewer(document.querySelector('main'),{transitions:false,pixelRatio:1})
    const bytes=encoded=>Uint8Array.from(atob(encoded),c=>c.charCodeAt(0)).buffer
    const photo=bytes(original)
    const camera=photo=>({
      photo, image_size:[320,240], intrinsics:{fx:200,fy:190,cx:141,cy:137},
      focal_length_type:'estimated_common',focal_length_mm:50,
      camera_to_world:[[1,0,0,0],[0,1,0,0],[0,0,1,4],[0,0,0,1]],
    })
    const glb=bytes(model),cameras={items:[camera(0),null,camera(2)]}
    const preview={glb,cameras,raw:true}
    const state=()=>[v.photoState.view,v.photoState.photo,v.photoState.photos,v.photoState.wipe]
    // The first source is corrupt. Asking for photo 3 must never decode it as the original.
    const first = await showHead(v,preview,[new ArrayBuffer(8),null,photo],{photo:2})
    const selected = state(), scale=v.settings.material.metallicScale
    const gl=v.canvas.getContext('webgl2')
    const {width:w,height:h}=v.canvas
    v.resize()
    await new Promise(requestAnimationFrame)
    const pixels = new Uint8Array(w*h*4)
    gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,pixels)
    const bounds=[w,h,0,0]
    for(let i=0;i<w*h;i++) if(pixels[4*i+3]>127){
      const x=i%w,y=h-1-Math.floor(i/w)
      bounds[0]=Math.min(bounds[0],x)
      bounds[1]=Math.min(bounds[1],y)
      bounds[2]=Math.max(bounds[2],x+1)
      bounds[3]=Math.max(bounds[3],y+1)
    }
    const expected=[91,89.5,191,184.5].map((x,i)=>x*h/240+(i%2 ? 0 : (w-320*h/240)/2))
    const offset=bounds.map((x,i)=>Math.abs(x-expected[i]))
    await showHead(v,preview,[photo,null,photo])
    v.setWipe(.72)
    await v.selectPhoto(2)
    const both = state()
    await v.setView('3d')
    const missing = await showHead(v,preview,[photo,null,null],{photo:2})
    const unavailable=state()
    const gap = await showHead(v,preview,[photo,photo])
    const unpaired=state()
    const bad=await showHead(v,{glb,cameras:{items:[camera(2)]}},[photo])
    const none = await showHead(v,{glb,cameras:null},[photo])
    const final=state(), pbr=v.settings.material.metallicScale
    const error=gl.getError()
    v.destroy()
    return {selected,scale,offset,both,unavailable,missing:missing.photoError?.message,unpaired,gap:gap.photoError?.message,bad:bad.photoError?.code,
      final,pbr,profile:first.model.profile,errors:[first.photoError,none.photoError,error],destroyed:v.destroyed}
  },{model:panel({maps:false}).toString('base64'),
    original:png(640,480,()=>[84,136,208,255]).toString('base64')})
  expect(result.selected).toEqual(['2d',2,[0,2],.5])
  expect(result.missing).toContain('unavailable')
  expect(result.unavailable.slice(0,3)).toEqual(['3d',null,[]])
  expect(result.profile).toBe('portrait')
  expect(result.scale).toBe(0)
  expect(Math.max(...result.offset)).toBeLessThan(2)
  expect(result.both).toEqual(['2d',2,[0,2],.72])
  expect(result.gap).toContain('slots')
  expect(result.unpaired.slice(0,3)).toEqual(['3d',null,[]])
  expect(result.bad).toBe('calibration')
  expect(result.final.slice(0,3)).toEqual(['3d',null,[]])
  expect(result.pbr).toBe(1)
  expect(result.errors).toEqual([null,null,0])
  expect(result.destroyed).toBe(true)
  expect(external).toEqual([])
})
