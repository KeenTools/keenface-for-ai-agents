// SPDX-License-Identifier: Apache-2.0
import { ViewerError, type ColorLUT } from './api'
import { fields } from './lighting'
import { Data3DTexture, DataUtils, HalfFloatType, LinearFilter } from 'three'

const shape = {dimension:0,size:0,min:0,max:0,data:0}
const decimal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/
const finite = (n:number) => Number.isFinite(n) && Math.abs(n)<=65504

function requireCube(valid:unknown): asserts valid {
  if (!valid) throw new ViewerError('cube')
}

function count(dimension:number,size:number) {
  requireCube(dimension===1 || dimension===3)
  if (!Number.isInteger(size) || size<2 || size>(dimension===1?65536:65)) throw new ViewerError('table')
  return size**dimension
}

function domain(values:readonly number[]) {
  requireCube(Array.isArray(values) && values.length===3 && Reflect.ownKeys(values).length===4)
  const copy = [0,1,2].map(i=>Object.getOwnPropertyDescriptor(values,i)?.value)
  requireCube(copy.every(finite))
  return Object.freeze(copy as number[])
}

export function validateLUT(input:ColorLUT):ColorLUT {
  fields(input,shape,'cube',true)
  const {dimension,size,data} = input
  const n = count(dimension,size)
  const min = domain(input.min), max = domain(input.max)
  requireCube(max.every((x,i)=>x-min[i]>=1e-6 && Math.fround(x)>Math.fround(min[i])))
  // Three floats per entry, with no trailing padding or embedded metadata.
  requireCube(typeof data==='string' && data.length===16*n && !/[^a-zA-Z0-9+/]/.test(data))
  return Object.freeze({dimension,size,min,max,data})
}

// Parse only one Adobe/IRIDAS table. No shaper stacks or inferred color
// spaces. The portable form deliberately discards all text and file names.
export function parseCube(text:string):ColorLUT {
  requireCube(typeof text==='string')
  const limit = 16*1024**2
  if (text.length>limit || new TextEncoder().encode(text).length>limit) throw new ViewerError('table')
  let dimension:1|3 = 1, size = 0, pos = 0, table:DataView|undefined
  let min:number[]|undefined, max:number[]|undefined, title = false
  for (const [raw] of text.matchAll(/[^\r\n]+/g)) {
    const row = raw.trim()
    if (!row || row.startsWith('#')) continue
    requireCube(row.length<=4096)
    if (/^TITLE\s+"[^"]*"\s*(?:#.*)?$/.test(row)) {
      requireCube(!title && !pos)
      title = true
      continue
    }
    const parts = row.split('#',1)[0].trim().split(/\s+/)
    const key = parts[0]
    if (key==='LUT_1D_SIZE' || key==='LUT_3D_SIZE') {
      requireCube(!table && parts.length===2 && /^\d+$/.test(parts[1]))
      dimension = key==='LUT_1D_SIZE'?1:3
      size = Number(parts[1])
      table = new DataView(new ArrayBuffer(12*count(dimension,size)))
      continue
    }
    const header = key==='DOMAIN_MIN' || key==='DOMAIN_MAX'
    if (header) parts.shift()
    requireCube(parts.length===3 && parts.every(s=>decimal.test(s)))
    const rgb = parts.map(Number)
    requireCube(rgb.every(finite))
    if (header) {
      requireCube(!pos && !(key==='DOMAIN_MIN'?min:max))
      if (key==='DOMAIN_MIN') min = rgb
      else max = rgb
    } else {
      requireCube(table && pos<table.byteLength)
      for (const value of rgb) {
        table.setFloat32(pos,value,true)
        pos+=4
      }
    }
  }
  requireCube(table && pos===table.byteLength)
  const bytes = new Uint8Array(table.buffer)
  let binary = ''
  for (let i=0;i<pos;i+=16384) binary += String.fromCharCode(...bytes.subarray(i,i+16384))
  return {dimension,size,min:min??[0,0,0],max:max??[1,1,1],data:btoa(binary)}
}

// Construct a replacement texture before releasing the active one. A 1D
// table never needs a texture wider than WebGL 2's guaranteed 3D limit.
export function uploadLUT(lut:ColorLUT) {
  const {size,dimension,data} = lut
  const grid = dimension===3
  const w = grid ? size : Math.min(size,256), h = grid ? size : Math.ceil(size/256), d = grid ? size : 1
  const source = atob(data)
  const bytes = new Uint8Array(source.length)
  for (let i=0;i<bytes.length;i++) bytes[i] = source.charCodeAt(i)
  const view = new DataView(bytes.buffer)
  const floats = new Uint16Array(w*h*d*4)
  for (let i=0;i<bytes.length/4;i++) {
    const n = view.getFloat32(i*4,true)
    requireCube(finite(n))
    const index = Math.floor(i/3)*4 + i%3
    floats[index] = DataUtils.toHalfFloat(n)
    if (i%3 === 2) floats[index+1] = 0x3c00
  }
  const texture = new Data3DTexture(floats,w,h,d)
  texture.type = HalfFloatType
  texture.minFilter = texture.magFilter = LinearFilter
  texture.needsUpdate = true
  return texture
}
