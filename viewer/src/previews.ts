// SPDX-License-Identifier: Apache-2.0
import { RedFormat } from 'three'
import { channels, type Channel } from './api'
import type { GPUScene } from './gpu'

type Draw = GPUScene['opaque'][number]
type Slot = NonNullable<Draw['slots'][number]>
type Reader = (index:number, maxEdge:number) => HTMLCanvasElement | undefined

// A retained descriptor must not keep the context, textures or cached pixels
// alive. The model pool clears the only link to them on disposal.
function descriptor(readers:Map<Channel,Reader>, mode:Channel, count:number) {
  return Object.freeze({count, at:(i:number, maxEdge=96) =>
    Number.isInteger(i) && i>=0 && i<count && Number.isInteger(maxEdge) && maxEdge>0
      ? readers.get(mode)?.(i,Math.min(maxEdge,1024)) : undefined})
}

// Mips round odd dimensions down. Use the largest level within the bound.
function mip(long:number, limit:number) {
  let level = 0
  while ((long >> level)>limit) level++
  return level
}

// Row zero already holds the original top row. Share only the thumbnail
// level across channels. Read larger views straight into the output buffer.
export function swatch(gl:WebGL2RenderingContext, pixels:Map<WebGLTexture,Uint8Array>,
    [texture,material,w,h,originalWidth,originalHeight]:Slot, component:string, maxEdge:number) {
  const long = Math.max(w,h), level = mip(long,maxEdge)
  const width = Math.max(1,w>>level), height = Math.max(1,h>>level)
  const tile = document.createElement('canvas')
  tile.width = width
  tile.height = height
  const ctx = tile.getContext('2d')
  if (!ctx) return
  const image = ctx.createImageData(width,height)
  const cache = level===mip(long,96)
  let source = cache ? pixels.get(texture) : undefined
  if (!source) {
    const fb = gl.createFramebuffer()
    if (!fb) return
    const previous = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING)
    try {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER,fb)
      gl.framebufferTexture2D(gl.READ_FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,texture,level)
      if (gl.checkFramebufferStatus(gl.READ_FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) return
      source = cache ? new Uint8Array(width*height*4) : new Uint8Array(image.data.buffer)
      gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,source)
      if (cache) pixels.set(texture,source)
    } finally {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER,previous)
      gl.deleteFramebuffer(fb)
    }
  }
  // The mip can round a narrow or odd dimension down to one texel.
  tile.style.aspectRatio = originalWidth+' / '+originalHeight
  tile.dataset.size = originalWidth+'×'+originalHeight
  tile.dataset.upload = w+'×'+h
  tile.toggleAttribute('data-tall',h>w)
  if (Math.min(w,h)===1) tile.style.imageRendering = 'pixelated'
  const offset = material.format===RedFormat ? 0 : component.length === 1 ? 'RGBA'.indexOf(component) : -1
  if (cache) image.data.set(source)
  for (let i=0;i<source.length;i+=4) {
    if (offset >= 0) image.data[i] = image.data[i+1] = image.data[i+2] = source[i+offset]
    image.data[i+3] = 255
  }
  ctx.putImageData(image,0,0)
  return tile
}

export function previews(gl:WebGL2RenderingContext, scene:GPUScene) {
  const tiles = new Map<Channel,HTMLCanvasElement>()
  const sources = new Map<Channel,ReturnType<typeof descriptor>>()
  if (!scene.textures) return {tiles,sources}
  const parts = scene.opaque.concat(scene.blend)
  const pixels = new Map<WebGLTexture,Uint8Array>()
  const readers = scene.pool.keep(new Map<Channel,Reader>(),m=>m.clear())
  for (const [mode,,slot,component] of channels) {
    // Sum coverage across instances and materials using the same image.
    // Break ties by GLB image index, independent of translucent draw order.
    const unique = new Map<number,{entry:Slot;source:number;weight:number;palette:number;specularRed:boolean}>()
    for (const {slots,material,span:[x,y,z],specularRed} of parts) {
      const entry = slots[slot]
      if (!entry || (mode==='metallic' && material.surface[0]<=0)) continue
      const {alpha,base,cutoff} = material
      if (slot < 7 && ((alpha==='BLEND' && base[3]<=0) || (alpha==='MASK' && base[3]<cutoff))) continue
      const source = material.slots[slot]!.source
      const weight = (x*y+y*z+x*z)*(alpha==='BLEND' ? .1 : 1)
      const existing = unique.get(source)
      if (existing) existing.weight += weight
      else unique.set(source,{entry,source,weight,specularRed,palette:+(Math.min(entry[2],entry[3])===1)})
    }
    const images = [...unique.values()].sort((a,b)=>a.palette-b.palette || b.weight-a.weight || a.source-b.source)
    if (!images.length) continue
    const at = (index:number,maxEdge=96)=>{
      if (gl.isContextLost()) return
      try { return swatch(gl,pixels,images[index].entry,mode==='specular' && images[index].specularRed ? 'R' : component,maxEdge) }
      catch { return undefined } // A preview is optional even after load.
    }
    const tile = at(0)
    if (!tile) continue
    tiles.set(mode,tile)
    readers.set(mode,at)
    sources.set(mode,descriptor(readers,mode,images.length))
  }
  return {tiles,sources}
}
