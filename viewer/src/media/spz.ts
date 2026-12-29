// SPDX-License-Identifier: Apache-2.0
import { SPZLoader } from 'three/addons/loaders/SPZLoader.js'
import { ZSTDDecoder } from 'three/addons/libs/zstddec.module.js'
import type { BufferGeometry } from 'three'
import { check, captureLimit, previewCount, splatLimit } from './files'
import { fitsFullSPZ, yieldTask } from './quality'

// A stream chunk may start or end halfway through a record. Use absolute
// offsets so every attribute selects exactly the same uniformly spaced IDs.
export function sampleRows(output:Uint8Array, input:Uint8Array, start:number, count:number, stride:number) {
  const end = start+input.length
  if (end<=0 || start>=count*stride) return
  const keep = output.length/stride
  if (keep===count) {
    output.set(input.subarray(Math.max(0,-start),Math.min(input.length,count*stride-start)),Math.max(0,start))
    return
  }
  const first = Math.max(0,Math.floor(start*keep/(count*stride)))
  for (let i=first;i<keep;i++) {
    const source = Math.floor(i*count/keep)*stride
    if (source>=end) break
    const to = Math.min(end,source+stride)
    for (let p=Math.max(start,source);p<to;p++) output[i*stride+p-source]=input[p-start]
  }
}

function header(bytes:Uint8Array) {
  check(bytes.length>=16)
  const v = new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength)
  check(v.getUint32(0,true)===0x5053474e)
  const version = v.getUint32(4,true), count = v.getUint32(8,true), degree = bytes[12]
  check(count>0)
  check(count<=captureLimit,'limit')
  check(version>=1 && version<=4 && degree<=4 && bytes[13]<=24,'format')
  const strides = [version===1 ? 6 : 9,1,3,3,version>=3 ? 4 : 3]
  if (degree) strides.push([0,9,24,45,72][degree])
  if (version<4 && (bytes[14] & 128)) strides.push(2,4)
  return {version,count,strides}
}

// The first five streams contain centers, opacity, color, scales and rotations.
// The default preview keeps only those five for 500k records (at most 10 MB).
// SPZ v4 uses the same fixed-width attributes as the v3 raw payload.
function subset(prefix:Uint8Array,strides:number[],keep:number) {
  const core = strides.slice(0,5)
  const raw = new Uint8Array(16+core.reduce((a,b)=>a+b,0)*keep)
  raw.set(prefix.subarray(0,16))
  const view = new DataView(raw.buffer)
  if (view.getUint32(4,true)===4) view.setUint32(4,3,true)
  view.setUint32(8,keep,true)
  raw[12]=raw[15]=0
  raw[14]&=1
  let p=16
  const columns = core.map(stride=>{
    const column=raw.subarray(p,p+stride*keep)
    p+=column.length
    return column
  })
  return {raw,columns,keep,core}
}

// Reassemble small, valid columnar SPZ blocks for Three.js. This avoids
// retaining a second expanded copy of a multi-million-point capture.
export async function expandSPZ({raw,columns,keep,core}:ReturnType<typeof subset>, signal:AbortSignal,
    consume:(geometry:BufferGeometry,total:number,offset:number)=>void) {
  const loader=new SPZLoader()
  const block=16_384
  let scratch=subset(raw,core,block)
  let last=performance.now()
  for (let first=0;first<keep;first+=block) {
    signal.throwIfAborted()
    const n=Math.min(block,keep-first)
    if (n!==block) scratch=subset(raw,core,n)
    for (let i=0;i<core.length;i++) {
      const stride=core[i]
      scratch.columns[i].set(columns[i].subarray(first*stride,(first+n)*stride))
    }
    consume(loader.parseRawSPZ(scratch.raw),keep,first)
    if (performance.now()-last>=8) {
      await yieldTask(signal)
      last=performance.now()
    }
  }
}

async function zstd(buffer:ArrayBuffer, signal:AbortSignal, fullEdge:number) {
  const bytes = new Uint8Array(buffer)
  const {version,count,strides} = header(bytes)
  const view = new DataView(buffer)
  check(version===4 && bytes.length>=32 && bytes[15]===strides.length)
  check(bytes.subarray(20,32).every(n=>n===0))
  const table = view.getUint32(16,true)
  let offset=table+16*strides.length
  check(table>=32 && offset<=bytes.length)
  const streams = strides.map((stride,i)=>{
    const length = Number(view.getBigUint64(table+16*i,true))
    check(length>0 && length<=bytes.length-offset && view.getBigUint64(table+16*i+8,true)===BigInt(stride*count))
    const stream=bytes.subarray(offset,offset+length)
    offset+=length
    return stream
  })
  check(offset===bytes.length)
  const loader = new SPZLoader()
  if (count<=splatLimit) {
    const chunk = await loader.parse(buffer)
    check(chunk)
    return {chunk,count}
  }

  // r188 includes the streaming build. The preceding DefinitelyTyped release
  // only declared the synchronous, whole-buffer method.
  const decoder = new ZSTDDecoder() as ZSTDDecoder & {
    decodeStreaming(chunks:Iterable<Uint8Array>): Iterable<Uint8Array>
  }
  await decoder.init()
  signal.throwIfAborted()
  const selected=subset(bytes,strides,fitsFullSPZ(count,bytes.length,fullEdge)?count:previewCount)
  const {columns}=selected
  function* blocks(stream:Uint8Array) {
    for (let p=0;p<stream.length;p+=65536) yield stream.subarray(p,p+65536)
  }
  for (const [i,column] of columns.entries()) {
    let written=0, empty=0
    for (const chunk of decoder.decodeStreaming(blocks(streams[i]))) {
      if (!chunk.length) { check(++empty<=64); continue }
      empty=0
      check(written+chunk.length<=count*strides[i])
      sampleRows(column,chunk,written,count,strides[i])
      written+=chunk.length
    }
    check(written===count*strides[i])
    // Let the streaming decoder release its WASM context before cancellation.
    await yieldTask(signal)
  }
  return {selected,count}
}

export async function decodeSPZ(buffer:ArrayBuffer, signal:AbortSignal, fullEdge=0) {
  const bytes = new Uint8Array(buffer)
  if (bytes[0]!==31) return zstd(buffer,signal,fullEdge)

  // Gzip's trailer is not a trusted size. Check the first 16 decoded bytes
  // and stop at the exact stream size. Avoid copying the input to a Blob.
  let cursor=0
  const input = new ReadableStream<Uint8Array<ArrayBuffer>>({
    pull(controller) {
      if (cursor>=bytes.length) { controller.close(); return }
      controller.enqueue(bytes.subarray(cursor,cursor+16384))
      cursor+=16384
    },
  })
  const reader = input.pipeThrough(new DecompressionStream('gzip')).getReader()
  const prefix = new Uint8Array(16)
  let received=0, expected=0, count=0
  let raw:Uint8Array<ArrayBuffer> | undefined
  let selected:ReturnType<typeof subset> | undefined
  let strides:number[]=[]
  let last=performance.now()
  try {
    while (true) {
      signal.throwIfAborted()
      const next = await reader.read()
      if (next.done) break
      let chunk = next.value
      if (received<16) {
        const part = chunk.subarray(0,16-received)
        prefix.set(part,received)
        received+=part.length
        chunk=chunk.subarray(part.length)
        if (received<16) continue
        const plan = header(prefix)
        check(plan.version<4,'format')
        count=plan.count
        strides=plan.strides
        expected=16+count*strides.reduce((a,b)=>a+b,0)
        if (count>splatLimit) selected=subset(prefix,strides,fitsFullSPZ(count,bytes.length,fullEdge)?count:previewCount)
        raw=selected?.raw ?? new Uint8Array(expected)
        if (!selected) raw.set(prefix)
      }
      check(raw && received+chunk.length<=expected)
      if (selected) {
        let start=received-16
        for (let i=0;i<5;i++) {
          sampleRows(selected.columns[i],chunk,start,count,strides[i])
          start-=count*strides[i]
        }
      } else raw.set(chunk,received)
      received+=chunk.length
      if (selected && performance.now()-last>=8) {
        await yieldTask(signal)
        last=performance.now()
      }
    }
    check(raw && received===expected)
    if (selected) return {selected,count}
    return {chunk:new SPZLoader().parseRawSPZ(raw),count}
  } finally { await reader.cancel().catch(()=>{}) }
}
