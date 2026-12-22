// SPDX-License-Identifier: Apache-2.0
import { expect, test } from '@playwright/test'
import { build } from 'esbuild'
import { deflateSync } from 'node:zlib'
import { png, pngChunk } from '../model/pack.mjs'

// Exercise the private decoder in an offline document without a viewer or host.
const { outputFiles } = await build({
  entryPoints: ['src/photo-decode.ts'], bundle: true, format: 'iife', globalName: 'photos', write: false,
})
test.beforeEach(async ({ page }) => {
  await page.context().setOffline(true)
  await page.addScriptTag({ content: outputFiles[0].text })
})

const colors = [[255,0,0], [0,255,0], [0,0,255], [255,255,0]]
const pixel = (x,y) => colors[+(x >= 48) + 2 * +(y >= 32)]
const base = png(96,64,pixel,3)
const tagged = (...chunks) => Buffer.concat([base.subarray(0,33), ...chunks, base.subarray(33)])
const encoded = bytes => bytes.toString('base64')

function tiff(turn) {
  const le = turn % 2 === 1
  const bytes = Buffer.alloc(26)
  const v = new DataView(bytes.buffer)
  bytes.write(le ? 'II' : 'MM')
  v.setUint16(2,42,le)
  v.setUint32(4,8,le)
  v.setUint16(8,1,le)
  v.setUint16(10,0x112,le)
  v.setUint16(12,3,le)
  v.setUint32(14,1,le)
  v.setUint16(18,turn,le)
  return bytes
}

function jpeg(bytes, turn) {
  const app = Buffer.concat([Buffer.from([255,225,0,0]), Buffer.from('Exif\0\0'), tiff(turn)])
  app.writeUInt16BE(app.length-2,2)
  return Buffer.concat([bytes.subarray(0,2), app, bytes.subarray(2)])
}

// Minimal lossless WebP writer for the same four quadrants. Some test browsers
// can decode WebP but cannot encode it from canvas. Use only literal pixels.
function webp(turn) {
  const body = Buffer.alloc(5 + Math.ceil((54 + 96*64*3)/8))
  body[0] = 0x2f
  body.writeUInt32LE(95 | (63 << 14),1)
  let pos = 43 // skip transform, color cache and meta-prefix flags
  function write(n, count) {
    for (let i=0;i<count;i++,pos++) body[pos>>3] |= ((n>>i)&1) << (pos&7)
  }
  for (let i=0;i<3;i++) { write(3,4); write(255,8) } // green, red and blue each use 0 or 255
  write(5,3); write(255,8); write(1,4) // opaque, no distances
  for (let y=0;y<64;y++) for (let x=0;x<96;x++) {
    const [r,g,b] = pixel(x,y)
    write(g,1); write(r,1); write(b,1)
  }
  const head = Buffer.alloc(30)
  head.write('RIFF')
  head.write('WEBPVP8X',8)
  head.writeUInt32LE(10,16)
  head[20] = 8
  head[24] = 95
  head[27] = 63
  const chunk = (name,data) => {
    const tag = Buffer.alloc(8)
    tag.write(name)
    tag.writeUInt32LE(data.length,4)
    return Buffer.concat([tag,data,Buffer.alloc(data.length&1)])
  }
  const exif = turn%2 ? tiff(turn) : Buffer.concat([Buffer.from('Exif\0\0'),tiff(turn)])
  const result = Buffer.concat([head,chunk('VP8L',body),chunk('EXIF',exif)])
  result.writeUInt32LE(result.length-8,4)
  return result
}

test('mirrors and rotates JPEG, PNG and WebP once, before or after resizing', async ({page}) => {
  const jpg = Buffer.from(await page.evaluate(colors => {
    const canvas = document.createElement('canvas')
    canvas.width = 96
    canvas.height = 64
    const ctx = canvas.getContext('2d')
    colors.forEach((rgb,i) => {
      ctx.fillStyle = 'rgb('+rgb.join(',')+')'
      ctx.fillRect(i%2*48, (i>>1)*32, 48, 32)
    })
    return canvas.toDataURL('image/jpeg',.98).split(',')[1]
  },colors),'base64')
  const cases = []
  const expected = ['0123','1032','3210','2301','0213','2031','3120','1302']
  for (let turn=1; turn<=8; turn++) {
    const chunk = pngChunk('eXIf',tiff(turn))
    const png = turn%2 ? tagged(chunk) : Buffer.concat([base.subarray(0,-12),chunk,base.subarray(-12)])
    for (const file of [jpeg(jpg,turn),png,webp(turn)]) {
      cases.push({ turn, data:encoded(file) })
    }
  }
  const results = await page.evaluate(async ({cases,colors}) => {
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d', { willReadFrequently:true })
    const output = []
    for (const {turn,data} of cases) for (const scale of [1,.5]) {
      const bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0))
      const input = scale===1 ? bytes.buffer : new Blob([bytes])
      const size = (turn>=5 ? [64,96] : [96,64]).map(n => n*scale)
      const promise = photos.decodePhoto(input,size,new AbortController().signal)
      bytes.fill(0) // neither input may change the pending decode
      const bitmap = await promise
      canvas.width = bitmap.width
      canvas.height = bitmap.height
      ctx.drawImage(bitmap,0,0)
      bitmap.close()
      const order = [[1,1],[3,1],[1,3],[3,3]].map(([x,y]) => {
        const rgb = ctx.getImageData(x*size[0]/4,y*size[1]/4,1,1).data
        return colors.findIndex(cs => cs.every((v,i) => Math.abs(v-rgb[i])<15))
      })
      output.push(canvas.width===size[0] && canvas.height===size[1] ? order.join('') : 'wrong size')
    }
    return output
  },{cases,colors})
  expect(results).toEqual(cases.flatMap(({turn}) => [expected[turn-1],expected[turn-1]]))
})

test('fits a large original to its rounded working copy and caps output at 4096', async ({page}) => {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(3648)
  header.writeUInt32BE(4560,4)
  header[8] = 8 // grayscale
  const large = Buffer.concat([base.subarray(0,8),pngChunk('IHDR',header),
    pngChunk('IDAT',deflateSync(Buffer.alloc(3649*4560))),base.subarray(-12)])
  const sizes = await page.evaluate(async encoded => {
    const bytes = Uint8Array.from(atob(encoded),c => c.charCodeAt(0))
    const sizes = []
    for (const size of [[3276,4096],[3648,4560]]) {
      const image = await photos.decodePhoto(bytes.buffer,size,new AbortController().signal)
      sizes.push([image.width,image.height])
      image.close()
    }
    return sizes
  },encoded(large))
  expect(sizes).toEqual([[3276,4096],[3277,4096]])
})

test('allows a rounded working copy but rejects proportionally large errors on tiny thumbnails', async ({page}) => {
  const photo = png(960,640,() => colors[0],3)
  const results = await page.evaluate(async data => {
    const bytes = Uint8Array.from(atob(data),c => c.charCodeAt(0))
    const results = []
    for (const size of [[480,322],[480,323],[960,639],[960,638],[3,3],[1920,1280]]) {
      try {
        const image = await photos.decodePhoto(bytes.buffer,size,new AbortController().signal)
        results.push([image.width,image.height])
        image.close()
      } catch (e) { results.push(e.code) }
    }
    return results
  },encoded(photo))
  expect(results).toEqual([[480,322],'photo-aspect',[960,639],'photo-aspect','photo-aspect',[960,640]])
})

test('caps the long side of oriented previews without upscaling', async ({page}) => {
  const results = await page.evaluate(async data => {
    const bytes = Uint8Array.from(atob(data),c => c.charCodeAt(0))
    const results = []
    for (const cap of [1,32,4096,0,4097,2.5,Infinity,NaN]) {
      try {
        const image = await photos.decodePhoto(bytes.buffer,[64,96],new AbortController().signal,cap)
        results.push([image.width,image.height])
        image.close()
      } catch (e) { results.push(e.code) }
    }
    return results
  },encoded(tagged(pngChunk('eXIf',tiff(6)))))
  expect(results).toEqual([[1,1],[21,32],[64,96],...Array(5).fill('photo-input')])
})

test('rejects corrupt EXIF, animation, oversized or mismatched input before native decoding', async ({page}) => {
  function declaredSize(width,height) {
    const header = Buffer.from(base.subarray(16,29))
    header.writeUInt32BE(width)
    header.writeUInt32BE(height,4)
    return Buffer.concat([base.subarray(0,8),pngChunk('IHDR',header),base.subarray(33)])
  }
  const animated = webp(1), wrongCanvas = webp(1)
  animated[20] |= 2
  wrongCanvas[24]++
  const exif = pngChunk('eXIf',tiff(1))
  const damaged = Buffer.from(exif)
  damaged[8+18] = 2 // still valid orientation, invalid CRC
  const invalid = [Buffer.from('<svg/>'),base.subarray(0,36),tagged(exif,exif),
    tagged(damaged),tagged(pngChunk('acTL',Buffer.alloc(8))),animated,wrongCanvas]
  for (const [at,value] of [[0,0],[2,0],[4,254],[8,4],[12,5],[14,2],[18,0],[18,9]]) {
    const data = tiff(1)
    data[at] = value
    invalid.push(tagged(pngChunk('eXIf',data)))
  }
  const failures = await page.evaluate(async ({invalid,huge,tooWide,base}) => {
    const bad = []
    let calls = 0
    window.createImageBitmap = async () => { calls++; throw new Error('private') }
    async function reject(input,code='photo-input',size=[96,64]) {
      try { await photos.decodePhoto(input,size,new AbortController().signal); bad.push('accepted') }
      catch (e) {
        if (!(e instanceof photos.PhotoError) || e.code!==code || e.message.includes('private')) bad.push(e.code)
      }
    }
    const file = data => new File([Uint8Array.from(atob(data),c => c.charCodeAt(0))],'private.jpg')
    for (const data of invalid) await reject(file(data))
    for (const data of [huge,tooWide]) await reject(file(data),'photo-limit')
    const mb = new Blob([new Uint8Array(1024**2)])
    await reject(new Blob([...Array(64).fill(mb),'!']),'photo-limit')
    await reject('https://invalid.test/private')
    await reject(file(base),'photo-input',[0,64])
    await reject(file(base),'photo-aspect',[1,1])
    await reject(file(base),'photo-aspect',[64,96])
    return {bad,calls}
  },{invalid:invalid.map(encoded),huge:encoded(declaredSize(10001,10000)),
    tooWide:encoded(declaredSize(12001,64)),base:encoded(base)})
  expect(failures).toEqual({bad:[],calls:0})
})

test('redacts decoder errors and closes late bitmaps even when aborted with a private reason', async ({page}) => {
  const result = await page.evaluate(async data => {
    const bytes = Uint8Array.from(atob(data),c => c.charCodeAt(0))
    const real = window.createImageBitmap
    // The HTML canvas fallback has a second asynchronous snapshot to clean up.
    Object.defineProperty(window,'OffscreenCanvas',{value:undefined})
    const calls = [], errors = [], bitmaps = []
    for (const stage of ['before','during','snapshot','failure']) {
      const controller = new AbortController()
      if (stage==='before') controller.abort('private')
      window.createImageBitmap = async (...args) => {
        calls.push(stage)
        if (stage==='failure') throw new Error('private')
        const bitmap = await real(...args)
        if (stage==='during' || args[0] instanceof HTMLCanvasElement) controller.abort('private')
        bitmaps.push(bitmap)
        return bitmap
      }
      try { await photos.decodePhoto(bytes.buffer,[96,64],controller.signal) }
      catch (e) { errors.push(e.message.includes('private') ? 'leak' : e.code==='photo-decode' ? e.code : e.name) }
    }
    return { calls, errors, widths:bitmaps.map(bitmap => bitmap.width) }
  },encoded(tagged(pngChunk('eXIf',tiff(3)))))
  expect(result).toEqual({calls:['during','snapshot','snapshot','failure'],
    errors:['AbortError','AbortError','AbortError','photo-decode'],widths:[0,0,0]})
})
