// SPDX-License-Identifier: Apache-2.0
import { DataTexture, SRGBColorSpace, Texture } from 'three'
import { EXRLoader } from 'three/addons/loaders/EXRLoader.js'
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js'
import { orientedBitmap } from '../photo-decode'
import { check, detect, failure, imageLimit, inspectStill, stills } from './files'

const decoder = new TextDecoder('latin1')

// Check dimensions and the complete row layout before RGBE allocates an image.
// A short last run must not become an apparently valid black region.
function hdrSize(bytes:Uint8Array) {
  const header = decoder.decode(bytes.subarray(0,65536))
  const row = /^[ \t]*-Y\s+(\d+)\s+\+X\s+(\d+)[ \t]*\r?\n/m.exec(header)
  check(row && /^FORMAT=32-bit_rle_rgbe\s*$/m.test(header.slice(0,row.index)))
  const width = Number(row[2]), height = Number(row[1])
  check(width > 0 && height > 0 && Math.max(width,height) <= 8192,'limit')
  let p = row.index + row[0].length
  if (width < 8 || bytes[p] !== 2 || bytes[p+1] !== 2 || bytes[p+2] & 128) {
    check(bytes.length === p + width*height*4)
  } else {
    for (let y=0;y<height;y++) {
      check(bytes[p] === 2 && bytes[p+1] === 2 && 256*bytes[p+2]+bytes[p+3] === width)
      p += 4
      for (let n=0;n<width*4;) {
        const run = bytes[p++]
        check(run)
        const repeated = run > 128
        n += repeated ? run-128 : run
        p += repeated ? 1 : run
        check(n <= width*4 && p <= bytes.length)
      }
    }
    check(p === bytes.length)
  }
  return {width,height}
}

const fixed: Record<string,number> = {
  box2i:16, chromaticities:32, compression:1, envmap:1, lineOrder:1, float:4, v2f:8,
  v3f:12, int:4, rational:8, timecode:8,
}

// One flat scanline part. Check field boundaries, channel layouts and the
// data window independently of the decoder before trusting allocation sizes.
function exrSize(bytes:Uint8Array) {
  const v = new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength)
  check(bytes[4] === 2 && !(bytes[5] & ~4),'format')
  const seen = new Set<string>()
  const max = Math.min(bytes.length,1024*1024)
  let p = 8, width = 0, height = 0, lines = 0, channels = 0
  function key(end:number) {
    const start = p
    while (p<end && p-start<=255 && bytes[p]) p++
    check(p<end && !bytes[p] && p>start)
    return decoder.decode(bytes.subarray(start,p++))
  }
  while (p < max && bytes[p]) {
    const name = key(max), type = key(max), size = v.getUint32(p,true)
    p += 4
    const end = p+size
    check(end<=max && seen.size<1024 && !seen.has(name) && !Object.hasOwn(Object.prototype,name))
    seen.add(name)
    if (Object.hasOwn(fixed,type)) check(size===fixed[type])
    check(type !== 'tiledesc' && name !== 'tiles','format')
    if (type === 'chlist' || name === 'channels') {
      check(type==='chlist' && name==='channels')
      while (p < end-1) {
        key(end)
        const pixel = v.getInt32(p,true)
        check(++channels<=8 && (pixel===1 || pixel===2) && v.getInt32(p+8,true)===1 &&
          v.getInt32(p+12,true)===1,'format')
        p += 16
      }
      check(p===end-1 && !bytes[p])
    } else if (name==='dataWindow') {
      check(type==='box2i')
      width = v.getInt32(p+8,true)-v.getInt32(p,true)+1
      height = v.getInt32(p+12,true)-v.getInt32(p+4,true)+1
    } else if (name==='compression') {
      check(type==='compression' && bytes[p] <= 7,'format')
      lines = [1,1,1,16,32,16,32,32][bytes[p]]
    }
    p = end
  }
  check(p < max && width > 0 && height > 0 && lines && channels)
  check(Math.max(width,height)<=8192,'limit')
  const count = Math.ceil(height/lines)
  const table = ++p
  p += 8*count
  for (let i=0;i<count;i++) {
    const offset = Number(v.getBigUint64(table+8*i,true))
    check(offset>=p && offset+8<=bytes.length)
    const length = v.getUint32(offset+4,true)
    check(length>0 && length<=width*lines*channels*4 && offset+8+length<=bytes.length)
  }
  return {width,height}
}

export interface ImageBudget {
  bytes: number
  edge: number
}

export function disposeImage(texture:Texture) {
  texture.dispose()
  if (typeof ImageBitmap!=='undefined' && texture.image instanceof ImageBitmap) texture.image.close()
}

// A panorama is displayed directly. Environment lighting needs only a small
// input for prefiltering, even when the source is a full-resolution HDR.
function reduce(texture:DataTexture, edge:number) {
  const {width,height,data} = texture.image
  const factor = Math.ceil(Math.max(width,height)/edge)
  check(data instanceof Uint16Array && data.length === width*height*4)
  // WebGL's unpack flip is deprecated for typed arrays. Radiance rows start
  // at the top, while the EXR reader already returns bottom-up data.
  if (texture.flipY) {
    const stride = width*4, row = new Uint16Array(stride)
    for (let y=0;y<Math.floor(height/2);y++) {
      const top=y*stride, bottom=(height-1-y)*stride
      row.set(data.subarray(top,top+stride))
      data.copyWithin(top,bottom,bottom+stride)
      data.set(row,bottom)
    }
    texture.flipY=false
  }
  if (factor<=1) return
  const w=Math.ceil(width/factor), h=Math.ceil(height/factor)
  const output = new Uint16Array(w*h*4)
  for (let y=0;y<h;y++) for (let x=0;x<w;x++) {
    const src = (y*factor*width+x*factor)*4, dst = (y*w+x)*4
    for (let c=0;c<4;c++) output[dst+c] = data[src+c]
  }
  texture.image = {width:w, height:h, data:output}
}

export async function decodeImage(input:ArrayBuffer, color:boolean, environment:boolean,
  budget:ImageBudget, signal:AbortSignal) {
  check(input.byteLength<=imageLimit,'limit')
  const format = detect(input)
  const high = format==='hdr' || format==='exr'
  const edge = Math.min(budget.edge,environment ? 1024 : 8192)
  if (high) {
    const {width,height} = (format==='hdr'?hdrSize:exrSize)(new Uint8Array(input))
    check((budget.bytes -= width*height*8)>=0 && width*height<=16*1024**2,'limit')
    const loader = format==='hdr' ? new HDRLoader() : new EXRLoader()
    const texture = loader.createDataTexture(input)
    try {
      check(texture.image.width===width && texture.image.height===height && texture.image.data?.length===width*height*4)
      reduce(texture,edge)
      return {texture,width,height,format}
    } catch (error) {
      texture.dispose()
      throw error
    }
  }
  check(stills.includes(format),'format')
  const image = inspectStill(input,format)
  const swap = image.turn>=5
  const width = swap?image.height:image.width, height = swap?image.width:image.height
  check((budget.bytes -= width*height*4)>=0 && Math.max(width,height)<=8192,'limit')
  const scale = Math.min(1,edge/Math.max(width,height))
  const w = Math.max(1,Math.round(width*scale)), h = Math.max(1,Math.round(height*scale))
  const source = image.source(false)
  const oriented = image.turn===1 ? undefined : await orientedBitmap(source,image.turn,w,h,signal)
  try {
    const bitmap = await createImageBitmap(oriented ?? source, {
      resizeWidth:w, resizeHeight:h, resizeQuality:'high', imageOrientation:'flipY',
      colorSpaceConversion:'none', premultiplyAlpha:'none',
    }).catch(error=>{
      if (format==='avif') throw failure('avif')
      throw error
    })
    if (signal.aborted || bitmap.width!==w || bitmap.height!==h) {
      bitmap.close()
      signal.throwIfAborted()
      check(false)
    }
    const texture = new Texture(bitmap)
    texture.flipY = false
    if (color) texture.colorSpace = SRGBColorSpace
    texture.needsUpdate = true
    return {texture,width,height,format}
  } finally { oriented?.close() }
}
