// SPDX-License-Identifier: Apache-2.0
import { createGzip, gzipSync } from 'node:zlib'
import { Readable } from 'node:stream'
import { png } from '../model/pack.mjs'

const u32 = n => { const out = Buffer.alloc(4); out.writeUInt32LE(n); return out }
const u64 = n => { const out = Buffer.alloc(8); out.writeBigUInt64LE(BigInt(n)); return out }
const text = s => Buffer.from(s+'\0')
const join = (...blocks) => Buffer.concat(blocks)
export const image = png(16,16,()=>[220,35,15],3)
export const sky = png(128,64,(x,y)=>x>=52 && x<76 ? [228,28,12] : [8,y*3,208],3)
export const hdr = join(Buffer.from('#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 1 +X 2\n'),
  Buffer.from([240,6,2,128,240,6,2,128]))

export function exr() {
  const field = (name,type,data) => join(text(name),text(type),u32(data.length),data)
  const channel = name => join(text(name),u32(1),u32(0),u32(1),u32(1))
  const box = join(u32(0),u32(0),u32(1),u32(0))
  const header = join(u32(20000630),u32(2),
    field('channels','chlist',join(channel('B'),channel('G'),channel('R'),Buffer.alloc(1))),
    field('compression','compression',Buffer.alloc(1)),field('dataWindow','box2i',box),
    field('displayWindow','box2i',box),field('lineOrder','lineOrder',Buffer.alloc(1)),
    field('pixelAspectRatio','float',u32(0x3f800000)),field('screenWindowCenter','v2f',Buffer.alloc(8)),
    field('screenWindowWidth','float',u32(0x3f800000)),Buffer.alloc(1))
  const scanline = join(u32(0),u32(12),Buffer.alloc(8),u32(0x3c003c00))
  return join(header,u64(header.length+8),scanline)
}

export function splat(z=0, rgb=[231,19,4]) {
  const row=Buffer.alloc(32)
  row.writeFloatLE(z,8)
  for (const [i,n] of [0.24,0.07,0.08].entries()) row.writeFloatLE(n,12+4*i)
  row.set([...rgb,255,255,128,128,128],24)
  return row
}

export function ksplat(level=0) {
  const header = Buffer.alloc(4096+1024)
  header[1]=1
  for (const p of [4,8,12,16,4096,4100]) header.writeUInt32LE(1,p)
  header.writeUInt16LE(level,20)
  const color = Buffer.from([232,21,5,255])
  if (!level) {
    const row=Buffer.alloc(40)
    for (const [i,n] of [.24,.07,.08,1].entries()) row.writeFloatLE(n,12+4*i)
    return join(header,row,color)
  }
  for (const p of [8,12,32]) header.writeUInt32LE(1,4096+p)
  header.writeFloatLE(2,4096+16)
  header.writeUInt16LE(12,4096+20)
  const row=Buffer.alloc(20)
  for (const [i,n] of [32767,32767,32767,0x3400,0x2c00,0x2c00,0x3c00].entries()) row.writeUInt16LE(n,i*2)
  return join(header,Buffer.alloc(12),row,color)
}

// A one-block, uncompressed Zstandard frame avoids a test encoder dependency.
function zstandard(data) {
  return join(u32(0xfd2fb528),Buffer.from([32,data.length,1+8*data.length,0,0]),data)
}

export function spz(version=3) {
  const blocks = [Buffer.alloc(version===1 ? 6 : 9),Buffer.from([255]),Buffer.from([255,0,0]),
    Buffer.from([140,120,128]),version<3 ? Buffer.from([128,128,128]) : u32(0xc0000000)]
  const header = join(Buffer.from('NGSP'),u32(version),u32(1),Buffer.from([0,12,0,version===4 ? 5 : 0]))
  if (version<4) return gzipSync(join(header,...blocks))
  const streams = blocks.map(zstandard)
  const table = streams.map((s,i)=>join(u64(s.length),u64(blocks[i].length)))
  return join(header,u32(32),Buffer.alloc(12),...table,...streams)
}

// Build a large capture from short blocks. No large raw image or geometry
// buffer is kept alongside the compressed input.
export async function gridSPZ(count) {
  const width = Math.ceil(Math.sqrt(count))
  function* repeat(pattern, size) {
    const block=Buffer.alloc(65536,Buffer.from(pattern))
    for (let p=0;p<size;p+=block.length) yield block.subarray(0,Math.min(block.length,size-p))
  }
  function* attributes() {
    yield join(Buffer.from('NGSP'),u32(3),u32(count),Buffer.from([3,12,0,0]))
    for (let i=0;i<count;i+=8192) {
      const length=Math.min(8192,count-i)
      const data=Buffer.alloc(length*9)
      for (let j=0;j<length;j++) {
        const x=(i+j)%width, y=Math.floor((i+j)/width)
        data.writeIntLE(Math.round(8192*x/width)-4096,9*j,3)
        data.writeIntLE(Math.round(8192*y/width)-4096,9*j+3,3)
      }
      yield data
    }
    yield* repeat([214],count)
    yield* repeat([204],count*3)
    yield* repeat([60],count*3)
    yield* repeat([0,0,0,192],count*4)
    yield* repeat([128],count*45)
  }
  const parts=[]
  const stream=Readable.from(attributes()).pipe(createGzip({level:1}))
  for await (const part of stream) parts.push(part)
  return Buffer.concat(parts)
}

export function denseSPZ4(count,alpha=255) {
  const sizes=[9,1,3,3,4,45].map(stride=>stride*count)
  const streams=sizes.map((size,index)=>{
    const parts=[u32(0xfd2fb528),Buffer.from([160]),u32(size)]
    for (let p=0;p<size;p+=131072) {
      const n=Math.min(131072,size-p)
      parts.push(u32(8*n+2+Number(p+n===size)).subarray(0,3),Buffer.from([index===1?alpha:0]))
    }
    return Buffer.concat(parts)
  })
  const table=streams.map((s,i)=>join(u64(s.length),u64(sizes[i])))
  return join(Buffer.from('NGSP'),u32(4),u32(count),Buffer.from([3,12,0,6]),u32(32),
    Buffer.alloc(12),...table,...streams)
}

export function gaussianPLY(binary=false,count=1,degree=0) {
  const fields = ['x','y','z','scale_0','scale_1','scale_2','rot_0','rot_1','rot_2','rot_3',
    'f_dc_0','f_dc_1','f_dc_2','opacity']
  const values = [0,0,0,-1,-2,-2,1,0,0,0,1.3,-1.4,-1.4,6]
  for (let i=0;i<[0,9,24,45][degree];i++) {
    fields.push('f_rest_'+i)
    values.push(i===1 ? .75 : 0)
  }
  const header = Buffer.from('ply\nformat '+(binary?'binary_little_endian':'ascii')+' 1.0\nelement vertex '+count+'\n'+
    fields.map(f=>'property float '+f+'\n').join('')+'end_header\n')
  if (!binary) return join(header,Buffer.from((values.join(' ')+'\n').repeat(count)))
  const data = Buffer.alloc(4*values.length*count)
  for (let i=0;i<count;i++) for (let j=0;j<values.length;j++) data.writeFloatLE(values[j],4*(i*values.length+j))
  return join(header,data)
}

export const examples = Object.fromEntries(Object.entries({
  'sky.png':sky,'sky.hdr':hdr,'sky.exr':exr(),'red.splat':splat(),'red.ksplat':ksplat(2),
  'v1.spz':spz(1),'v2.spz':spz(2),'v3.spz':spz(3),'v4.spz':spz(4),
  'ascii.ply':gaussianPLY(),'binary.ply':gaussianPLY(true,1,3),
}).map(([name,data])=>[name,data.toString('base64')]))
