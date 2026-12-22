// SPDX-License-Identifier: Apache-2.0
import test from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { denseSPZ4 } from './media-fixtures.mjs'
import { largeCount, lastPoint } from './media-quality-fixture.mjs'

const source=await build({
  stdin:{contents:[
    "export { decodeSplats } from './src/media/splats'",
    "export { fitsFullSPZ, atlasColumns } from './src/media/quality'",
    "export { ordering } from './src/media/gaussian'",
  ].join('\n'),resolveDir:process.cwd()},
  bundle:true,platform:'node',format:'esm',write:false,
})
const {decodeSplats,fitsFullSPZ,atlasColumns,ordering}=await import(
  'data:text/javascript;base64,'+Buffer.from(source.outputFiles[0].contents).toString('base64'))
const signal=new AbortController().signal
const parse=(data,edge=4096,full=true,request=signal)=>
  decodeSplats(Uint8Array.from(data).buffer,'spz',edge,request,full)

test('full SPZ includes padded atlas rows, the input and sort buffers in the budget',()=>{
  const mib=1024**2
  assert.equal(fitsFullSPZ(2_300_000,40*mib,4096),true)
  assert.equal(fitsFullSPZ(2_300_000,40*mib,2048),false)
  assert.equal(fitsFullSPZ(2_300_000,96*mib,8192),false)
  assert.equal(fitsFullSPZ(2_600_000,1*mib,16384),false)
  assert.equal(fitsFullSPZ(3_000_001,1*mib,16384),false)
  assert.equal(atlasColumns(2_300_000),1024)
  assert.equal(atlasColumns(500_000),512)
})

test('a large SPZ keeps the last record only on a compatible full-quality load',async()=>{
  const bytes=lastPoint()
  for (const [edge,full] of [[4096,false],[2048,true]]) {
    const data=await parse(bytes,edge,full)
    assert.equal(data.count,500_000)
    assert.equal(data.sourceCount,largeCount)
    assert.equal(data.pixels[(data.count-1)*12+10],0)
  }
  const data=await parse(bytes)
  assert.equal(data.count,largeCount)
  assert.equal(data.pixels[(largeCount-2)*12+10],0)
  assert.equal(data.pixels[(largeCount-1)*12+10],1)
  assert.equal(data.pixels.byteLength,Math.ceil(largeCount/1024)*1024*48)
})

test('large SPZ v4 uses the same point budget without retaining SH streams',async()=>{
  const data=await parse(denseSPZ4(largeCount,230))
  assert.equal(data.count,largeCount)
  assert.equal(data.terms,0)
  assert.equal(data.harmonics,undefined)
  assert.ok(Math.abs(data.pixels[(largeCount-1)*12+10]-230/255)<1e-6)
})

test('a canceled large SPZ decode yields and rejects before returning geometry',async()=>{
  const controller=new AbortController()
  const result=parse(lastPoint(),4096,true,controller.signal)
  setTimeout(()=>controller.abort(),0)
  await assert.rejects(result,{name:'AbortError'})
})

test('a canceled depth sort can be replaced without corrupting bins or stable ties',()=>{
  const count=140_001
  const pixels=new Float32Array(count*12)
  for (let i=0;i<count;i++) pixels[12*i+2]=i%2?.5:-.5
  const order=ordering({count,pixels})
  const interrupted=order.steps(0,0,1,count)
  for (let i=0;i<4;i++) assert.equal(interrupted.next().done,false)
  order.sort(0,0,-1,count)
  assert.deepEqual([...order.ids.subarray(0,4)],[1,3,5,7])
  assert.deepEqual([...order.ids.slice(-4)],[139994,139996,139998,140000])
})
