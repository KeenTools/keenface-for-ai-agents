// SPDX-License-Identifier: Apache-2.0
import type { BufferGeometry } from 'three'
import { GaussianSplatPLYLoader } from 'three/addons/loaders/GaussianSplatPLYLoader.js'
import { KSPLATLoader } from 'three/addons/loaders/KSPLATLoader.js'
import { SPLATLoader } from 'three/addons/loaders/SPLATLoader.js'
import { captureLimit, check, previewCount, splatLimit } from './files'
import { sog } from './sog'
import { decodeSPZ, expandSPZ, sampleRows } from './spz'
import { atlasColumns, fitsFullSPZ } from './quality'

function count(n:number) {
  check(Number.isInteger(n) && n>0)
  check(n<=splatLimit,'limit')
  return n
}

// Check both the global allocation and the per-section iteration counts.
// The loader performs the remaining bucket and payload bounds checks.
function ksplat(buffer:ArrayBuffer) {
  const view = new DataView(buffer)
  check(buffer.byteLength>=4096)
  const sections = view.getUint32(4,true), total = count(view.getUint32(16,true))
  const level = view.getUint16(20,true)
  check(view.getUint8(0)===0 && view.getUint8(1)>=1 && level<=2,'format')
  check(sections>0 && sections<=4096 && 4096+sections*1024<=buffer.byteLength)
  let sum = 0
  for (let i=0;i<sections;i++) {
    const p = 4096+i*1024
    const n = view.getUint32(p,true), capacity = view.getUint32(p+4,true)
    sum+=n
    check(n<=capacity && sum<=total)
    const buckets = view.getUint32(p+12,true)
    if (level && n) check(buckets>0 && view.getUint16(p+20,true)>=12)
    check(buckets<=splatLimit && view.getUint32(p+32,true)+view.getUint32(p+36,true)===buckets)
  }
  check(sum===total)
  return new KSPLATLoader().parse(buffer)
}

const size: Record<string,number> = {
  char:1, uchar:1, int8:1, uint8:1, short:2, ushort:2, int16:2, uint16:2,
  int:4, uint:4, int32:4, uint32:4, float:4, float32:4, double:8, float64:8,
}

function plyHeader(bytes:Uint8Array) {
  const text = new TextDecoder('latin1').decode(bytes.subarray(0,65536))
  const match = /^ply\r?\nformat (ascii|binary_(?:little|big)_endian) 1\.0\r?\n[\s\S]*?\nend_header\r?\n/.exec(text)
  check(match && /^[\x09\x0a\x0d\x20-\x7e]+$/.test(match[0]),'format')
  const properties = new Set<string>()
  let total=0, stride=0
  for (const line of match[0].trim().split(/\r?\n/).slice(2,-1)) {
    const [key,type,value,extra] = line.trim().split(/\s+/)
    if (!key || key==='comment' || key==='obj_info') continue
    if (key==='element') {
      check(!total && type==='vertex' && !extra && /^\d+$/.test(value),'format')
      total = count(Number(value))
    } else {
      check(key==='property' && total && value && !extra && Object.hasOwn(size,type) && properties.size<96 &&
        /^\w+$/.test(value) && !Object.hasOwn(Object.prototype,value) && !properties.has(value),'format')
      stride += size[type]
      properties.add(value)
    }
  }
  check(total && stride)
  const ascii = match[1]==='ascii'
  if (ascii) check(bytes.length<=16*1024**2 && total<=50_000,'limit')
  else check(match[0].length+total*stride===bytes.length)
  return {header:match[0],ascii,total,stride}
}

// Three.js supplies position, covariance, linear-opacity RGBA and packed SH
// bands. Keep pixels immutable while sorting only a short list of instance IDs.
export interface Packed {
  count:number
  sourceCount:number
  columns:number
  pixels:Float32Array<ArrayBuffer>
  harmonics?:Uint8Array<ArrayBuffer>
  terms:number
  shColumns:number
  antialiased:boolean
}

function allocate(total:number, chunk:BufferGeometry, edge:number):Packed {
  const columns = atlasColumns(total)
  check(columns*3<=edge && Math.ceil(total/columns)<=edge,'gpu')
  const pixels = new Float32Array(columns*Math.ceil(total/columns)*12)
  let degree = 0
  while (degree<3 && chunk.hasAttribute('sphericalHarmonics'+(degree+1))) degree++
  while (degree>0) {
    const terms = [0,3,8,15][degree]
    const shColumns = Math.min(total,Math.floor(edge/terms))
    const rows = Math.ceil(total/shColumns)
    if (rows<=edge) {
      const harmonics = new Uint8Array(shColumns*rows*terms*4)
      return {count:total,sourceCount:total,columns,pixels,harmonics,terms,shColumns,antialiased:!!chunk.userData.antialiased}
    }
    degree--
  }
  return {count:total,sourceCount:total,columns,pixels,terms:0,shColumns:0,antialiased:!!chunk.userData.antialiased}
}

function append(chunk:BufferGeometry, target:Packed, offset:number) {
  const {pixels,harmonics,terms} = target
  const p = chunk.getAttribute('position'), q = chunk.getAttribute('covariance').array
  const colors = chunk.getAttribute('color').array
  check(offset+p.count<=target.count)
  for (let i=0;i<p.count;i++) {
    const dst = (i+offset)*12, src=i*4
    for (let j=0;j<3;j++) {
      const center = p.array[i*3+j]
      check(Math.abs(center)<=1e12)
      pixels[dst+j] = center
    }
    pixels[dst+3] = colors[src]*65536 + colors[src+1]*256 + colors[src+2]
    for (let j=0;j<6;j++) {
      const value = q[i*6+j]
      check(Math.abs(value)<=1e24)
      pixels[dst+4+j] = value
    }
    pixels[dst+10] = colors[src+3]/255
  }
  if (!harmonics) return
  for (let band=1,start=0;start<terms;band++) {
    const attr = chunk.getAttribute('sphericalHarmonics'+band)
    const values = new Uint8Array(attr.array.buffer,attr.array.byteOffset,attr.array.byteLength)
    for (let i=0;i<p.count;i++) {
      let dst = ((offset+i)*terms+start)*4
      let src = i*attr.itemSize*4
      for (let j=0;j<2*band+1;j++) {
        harmonics[dst++] = values[src++]
        harmonics[dst++] = values[src++]
        harmonics[dst++] = values[src++]
        dst++
      }
    }
    start += 2*band+1
  }
}

export async function decodeSplats(buffer:ArrayBuffer, format:string, edge:number, signal:AbortSignal, fullSPZ=false) {
  let packed:Packed | undefined
  let sourceCount=0
  function consume(chunk:BufferGeometry,total:number,offset=0) {
    try {
      signal.throwIfAborted()
      if (!packed) {
        if (total>splatLimit) check(format==='spz' && fullSPZ && fitsFullSPZ(total,buffer.byteLength,edge),'limit')
        else count(total)
        packed=allocate(total,chunk,edge)
      }
      append(chunk,packed,offset)
    } finally { chunk.dispose() }
  }
  if (format==='splat') {
    check(buffer.byteLength%32===0 && buffer.byteLength>0)
    sourceCount=buffer.byteLength/32
    check(sourceCount<=captureLimit,'limit')
    if (sourceCount>splatLimit) {
      const selected=new Uint8Array(previewCount*32)
      sampleRows(selected,new Uint8Array(buffer),0,sourceCount,32)
      buffer=selected.buffer
    }
    consume(new SPLATLoader().parse(buffer),buffer.byteLength/32)
  } else if (format==='spz') {
    const result = await decodeSPZ(buffer,signal,fullSPZ ? edge : 0)
    sourceCount=result.count
    if (result.selected) await expandSPZ(result.selected,signal,consume)
    else consume(result.chunk,result.chunk.getAttribute('position').count)
  } else if (format==='ksplat' || format==='sog') {
    const chunk = format==='sog' ? await sog(buffer,signal) : ksplat(buffer)
    consume(chunk,chunk.getAttribute('position').count)
  } else {
    check(format==='ply','format')
    const bytes = new Uint8Array(buffer)
    const {header,ascii,total,stride} = plyHeader(bytes)
    const loader = new GaussianSplatPLYLoader()
    if (ascii) consume(loader.parse(buffer),total)
    else {
      // The generic PLY reader uses growable JS arrays per attribute. Decode
      // bounded blocks to avoid retaining a second, expanded million-row PLY.
      for (let first=0;first<total;first+=16384) {
        const n = Math.min(16384,total-first)
        const prefix = new TextEncoder().encode(header.replace(/^[ \t]*element\s+vertex\s+\d+/m,'element vertex '+n))
        const data = new Uint8Array(prefix.length+n*stride)
        data.set(prefix)
        const start = header.length+first*stride
        data.set(bytes.subarray(start,start+n*stride),prefix.length)
        consume(loader.parse(data.buffer),total,first)
        if (first+n<total) await new Promise(resolve=>setTimeout(resolve,0))
        signal.throwIfAborted()
      }
    }
  }
  check(packed)
  if (sourceCount) packed.sourceCount=sourceCount
  return packed
}
