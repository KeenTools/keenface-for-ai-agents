// SPDX-License-Identifier: Apache-2.0
import { expect, test } from '@playwright/test'
import { deflateSync } from 'node:zlib'
import { png, pngChunk } from '../model/pack.mjs'

// Valid, highly compressible 1-bit grayscale images. The unused maps make
// this FBX exceed the regular source pixel budget without a large test file.
function square(edge) {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(edge)
  header.writeUInt32BE(edge, 4)
  header[8] = 1
  const rows = Buffer.alloc((1 + Math.ceil(edge / 8)) * edge)
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(rows)), pngChunk('IEND', Buffer.alloc(0))])
}

// Write a binary FBX 7.4 triangle. Each Video carries a local PNG, but only
// the ones with a material slot should ever reach the browser's image decoder.
function model(images) {
  const uint = n => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b }
  const string = s => Buffer.concat([Buffer.from('S'), uint(s.length), Buffer.from(s)])
  const id = n => Buffer.concat([Buffer.from('L'), uint(n), uint(0)])
  const array = (tag, values) => Buffer.concat([Buffer.from(tag), uint(values.length),
    uint(0), uint(values.byteLength), Buffer.from(values.buffer)])
  const blocks = []
  let offset = 0
  function append(b) { blocks.push(b); offset += b.length }
  function record(name, fields, children) {
    const header = Buffer.alloc(13)
    const props = Buffer.concat(fields)
    header.writeUInt32LE(fields.length, 4)
    header.writeUInt32LE(props.length, 8)
    header[12] = name.length
    append(header)
    append(Buffer.from(name))
    append(props)
    if (children) { children(); append(Buffer.alloc(13)) }
    header.writeUInt32LE(offset)
  }
  append(Buffer.from('Kaydara FBX Binary  \0\x1a\0'))
  append(uint(7400))
  record('Objects', [], () => {
    record('Geometry', [id(1), string('Triangle'), string('Mesh')], () => {
      record('Vertices', [array('d', new Float64Array([0,0,0,1,0,0,0,1,0]))])
      record('PolygonVertexIndex', [array('i', new Int32Array([0,1,-3]))])
      record('LayerElementUV', [id(0)], () => {
        record('MappingInformationType', [string('ByPolygonVertex')])
        record('ReferenceInformationType', [string('Direct')])
        record('UV', [array('d', new Float64Array([0,0,1,0,0,1]))])
      })
    })
    record('Model', [id(2), string('Triangle'), string('Mesh')], () => {})
    record('Material', [id(3), string('Paint'), string('')], () =>
      record('ShadingModel', [string('Phong')]))
    images.forEach(([bytes,,name], i) => {
      const path = string(name ?? i + '.png')
      record('Texture', [id(10+i), path, string('')], () => record('FileName', [path]))
      record('Video', [id(20+i), path, string('Clip')], () => {
        record('RelativeFilename', [path])
        if (bytes) record('Content', [Buffer.concat([Buffer.from('R'), uint(bytes.length), bytes])])
      })
    })
  })
  record('Connections', [], () => {
    for (const [from,to] of [[1,2],[2,0],[3,2]]) record('C', [string('OO'), id(from), id(to)])
    images.forEach(([,slot], i) => {
      if (slot) record('C', [string('OP'), id(10+i), id(3), string(slot)])
      record('C', [string('OO'), id(20+i), id(10+i)])
    })
  })
  append(Buffer.alloc(173))
  return Buffer.concat(blocks).toString('base64')
}

const large = square(8192)
const maps = [
  [png(8192, 8, () => [213,86,25,255]), 'DiffuseColor'],
  [png(8, 8192, () => [128,128,255,255]), 'NormalMap'],
  [large], [large],
]

for (const touch of [false,true]) test.describe(touch ? 'touch' : 'desktop', () => {
  test.use({ hasTouch:touch })
  test('FBX fits referenced maps before decoding, keeps their aspect and releases them', async ({page}) => {
    await page.goto('/frame.html')
    const result = await page.evaluate(async data => {
      const { formats } = await import('./formats.js')
      const file = new File([Uint8Array.from(atob(data), c => c.charCodeAt(0))], 'shapes.fbx')
      const original = window.createImageBitmap, close = ImageBitmap.prototype.close
      let active = 0, peak = 0, closed = 0
      const calls = []
      window.createImageBitmap = async (blob, options) => {
        calls.push([options?.resizeWidth, options?.resizeHeight])
        peak = Math.max(peak, ++active)
        try { return await original.call(window, blob, options) }
        finally { active-- }
      }
      ImageBitmap.prototype.close = function () { closed++; return close.call(this) }
      let bytes
      try {
        bytes = await formats.load(file, { name:file.name, format:'fbx', files:[], signal:new AbortController().signal })
      } finally {
        window.createImageBitmap = original
        ImageBitmap.prototype.close = close
      }
      const n = new DataView(bytes).getUint32(12, true)
      const doc = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 20, n)))
      const image = async map => {
        const im = doc.images[doc.textures[map.index].source]
        const def = doc.bufferViews[im.bufferView]
        const body = new Uint8Array(bytes, 28 + n + (def.byteOffset ?? 0), def.byteLength)
        const bitmap = await createImageBitmap(new Blob([body], { type:im.mimeType }))
        try {
          const canvas = document.createElement('canvas')
          canvas.width = canvas.height = 1
          const ctx = canvas.getContext('2d')
          ctx.drawImage(bitmap, 0, 0)
          return [bitmap.width, bitmap.height, ...ctx.getImageData(0,0,1,1).data]
        } finally { bitmap.close() }
      }
      const material = doc.materials[0]
      return { peak, closed, calls, warnings:doc.asset.extras.kfImportWarnings,
        color:await image(material.pbrMetallicRoughness.baseColorTexture), normal:await image(material.normalTexture) }
    }, model(maps))
    const edge = touch || await page.evaluate(() => navigator.deviceMemory <= 4) ? 2048 : 4096
    expect(result.peak).toBe(1)
    expect(result.closed).toBe(2)
    expect(result.calls).toHaveLength(2)
    expect(result.calls).toContainEqual([edge,edge / 1024])
    expect(result.calls).toContainEqual([edge / 1024,edge])
    expect(result.color).toEqual([edge,edge / 1024,213,86,25,255])
    expect(result.normal.slice(0,2)).toEqual([edge / 1024,edge])
    expect(result.normal.at(-2)).toBe(255)
    expect(result.warnings).toEqual(['fbx-textures-resized'])
  })
})

test('FBX rejects oversized sources before allocation and fits the aggregate decode budget', async ({page}) => {
  await page.goto('/frame.html')
  const report = await page.evaluate(async inputs => {
    const { formats } = await import('./formats.js')
    const requested = [], errors = []
    // Stop before allocating the large test rasters. Verify the requested size.
    const original = window.createImageBitmap
    window.createImageBitmap = async (_, options) => {
      requested.push([options?.resizeWidth, options?.resizeHeight])
      throw Error('Decoder unavailable')
    }
    try {
      for (const data of inputs) {
        const file = new File([Uint8Array.from(atob(data), c => c.charCodeAt(0))], 'shapes.fbx')
        try { await formats.load(file, { name:file.name, format:'fbx', files:[], signal:new AbortController().signal }) }
        catch (e) { errors.push(e.code) }
      }
    } finally { window.createImageBitmap = original }
    return { requested, errors, mobile:navigator.deviceMemory <= 4 }
  }, [model([...maps, [large]]), model([[png(8193,1,() => [0,0,0,255]),'DiffuseColor']]),
    model([[large, 'DiffuseColor'], [large, 'NormalMap'], [large, 'EmissiveColor']])])
  const edge = report.mobile ? 1024 : 2048
  expect(report.errors).toEqual(['limit','limit','image'])
  expect(report.requested).toEqual([[edge,edge]])
})

test('replacing a pending FBX closes its decoder result before the next import', async ({page}) => {
  await page.goto('/frame.html')
  const report = await page.evaluate(async data => {
    const { formats } = await import('./formats.js')
    const file = new File([Uint8Array.from(atob(data), c => c.charCodeAt(0))], 'shapes.fbx')
    const load = signal => formats.load(file, { name:file.name, format:'fbx', files:[], signal })
    const original = window.createImageBitmap, close = ImageBitmap.prototype.close
    let start, release
    const ready = new Promise(resolve => { start = resolve })
    const resume = new Promise(resolve => { release = resolve })
    const events = []
    window.createImageBitmap = async (...args) => {
      events.push('decode')
      start()
      await resume
      return original.call(window, ...args)
    }
    ImageBitmap.prototype.close = function () { events.push('close'); return close.call(this) }
    try {
      const first = new AbortController()
      const cancelled = load(first.signal).catch(e => e.name)
      await ready
      first.abort()
      const replacement = load(new AbortController().signal)
      release()
      await replacement
      return { events, result:await cancelled }
    } finally {
      window.createImageBitmap = original
      ImageBitmap.prototype.close = close
    }
  }, model(maps.slice(0,1)))
  expect(report.result).toBe('AbortError')
  expect(report.events).toEqual(['decode','close','decode','close'])
})

test('FBX sidecars stay local and shared images are decoded once', async ({page}) => {
  await page.goto('/frame.html')
  const requests = []
  page.on('request', request => {
    if (request.url().includes('outside.invalid')) requests.push(request.url())
  })
  const report = await page.evaluate(async ({local,remote,sidecar}) => {
    const { formats } = await import('./formats.js')
    const bytes = data => Uint8Array.from(atob(data), c => c.charCodeAt(0))
    const paint = new File([bytes(sidecar)], 'paint.png')
    const load = (data, files) => {
      const file = new File([bytes(data)], 'main.fbx')
      return formats.load(file, { name:file.name, format:'fbx', files, signal:new AbortController().signal })
    }
    let decodes = 0
    const original = window.createImageBitmap
    window.createImageBitmap = (...args) => { decodes++; return original.call(window, ...args) }
    try {
      const glb = await load(local, [paint])
      const size = new DataView(glb).getUint32(12, true)
      const doc = JSON.parse(new TextDecoder().decode(new Uint8Array(glb, 20, size)))
      const missing = await load(local, []).catch(error => error.code)
      const blocked = await load(remote, [paint]).catch(error => error.code)
      return { decodes, missing, blocked, images:doc.images.length, warnings:doc.asset.extras.kfImportWarnings }
    } finally { window.createImageBitmap = original }
  }, {
    local:model([[null,'DiffuseColor','paint.png'], [null,'EmissiveColor','paint.png']]),
    remote:model([[null,'DiffuseColor','https://outside.invalid/paint.png']]),
    sidecar:png(4,4,() => [50,70,90,255]).toString('base64'),
  })
  expect(report).toEqual({ decodes:1, missing:'external', blocked:'external', images:1, warnings:undefined })
  expect(requests).toEqual([])
})
