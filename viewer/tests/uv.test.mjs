// SPDX-License-Identifier: Apache-2.0
import test from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'

const output = await build({entryPoints:['src/uv.ts'],write:false,bundle:true,format:'esm'})
const {mappedUV,uvOutline,uvCoverage,uvResolution,maxUVFaces,maxUVGroups} =
  await import('data:text/javascript;base64,'+Buffer.from(output.outputFiles[0].contents).toString('base64'))

const tile = textureGroup=>({
  textureGroup,uv:new Float32Array([0,0,1,0,1,1,0,1]),indices:new Uint32Array([0,1,2,0,2,3]),
})

test('UV overlap compares only parts with the same image placement',()=>{
  const separate=uvCoverage([tile(0),tile(1)])
  assert.equal(separate.groups,2)
  assert.equal(separate.coverage,100)
  assert.equal(separate.overlap,0)
  assert.ok(!separate.mask.some(Boolean))
  const shared=uvCoverage([tile(0),tile(0)])
  assert.equal(shared.groups,1)
  assert.equal(shared.coverage,100)
  assert.equal(shared.overlap,100)
  assert.ok(shared.mask.every(Boolean))
})

test('UV measurements pool occupied and repeated area across groups, including the mask',()=>{
  const quarter=mappedUV({...tile(1),transform:[.5,0,0,.5,.25,.25]})
  const sample=uvCoverage([quarter,tile(2),quarter,quarter])
  assert.equal(sample.coverage,62.5)
  assert.equal(sample.overlap,20)
  assert.equal(sample.mask.reduce((sum,n)=>sum+n,0),uvResolution**2/4)
  assert.equal(sample.mask[0],0)
  assert.equal(sample.mask[uvResolution*(uvResolution/2)+uvResolution/2],1)
  // Two overlaid groups at the same coordinates still contribute twice to
  // the area metrics, while the combined highlight is drawn only once.
  const repeated=uvCoverage([quarter,quarter,tile(2),tile(2)])
  assert.equal(repeated.overlap,100)
  assert.ok(repeated.mask.every(Boolean))
})

test('unmapped parts keep independent tiles and their own repeated triangles',()=>{
  const stacked={...tile(),indices:new Uint32Array([0,1,2,0,2,3,0,1,2,0,2,3])}
  const sample=uvCoverage([stacked,tile(),tile(0)])
  assert.equal(sample.unmapped,2)
  assert.equal(sample.groups,3)
  assert.equal(sample.coverage,100)
  assert.equal(sample.overlap,100/3)
  const flat=uvCoverage([{uv:new Float32Array([0,0,1,1,2,2])}])
  assert.equal(flat.flat,1)
  assert.equal(flat.outside,1)
  assert.equal(flat.coverage,0)
  assert.equal(flat.overlap,0)
})

test('UV work limits cover the whole selection and never return partial percentages',()=>{
  assert.equal(uvCoverage(Array.from({length:maxUVGroups+1},(_,i)=>tile(i))),null)
  assert.equal(uvCoverage([{...tile(),indices:new Uint32Array(3*(maxUVFaces+1))}]),null)
  const many=Array.from({length:8000},(_,i)=>tile(i%2))
  assert.equal(uvCoverage(many),null)
  assert.equal(uvCoverage([{uv:new Float32Array([0,0,NaN,1,1,1])}]),null)
})

test('map transforms rotate, scale and offset UVs without changing the model',()=>{
  const uv = new Float32Array([0,0,1,0,1,1,0,1])
  const raw={uv}
  assert.equal(mappedUV(raw),raw)
  const result=mappedUV({uv,transform:[0,.5,-.25,0,.75,.25]})
  assert.deepEqual([...result.uv],[.75,.25,.75,.75,.5,.75,.5,.25])
  assert.deepEqual([...uv],[0,0,1,0,1,1,0,1])
})

test('UV boundaries remove internal edges across winding changes, normal seams and duplicate charts',()=>{
  const uv=new Float32Array([0,0,1,0,1,1,0,1])
  const expected=['0,0/0,1','0,0/1,0','0,1/1,1','1,0/1,1']
  for (const order of [[0,1,2,0,2,3],[0,1,2,3,2,0],[0,1,2,0,2,3,2,1,0,3,2,0,0,0,1]]) {
    for (const layout of [
      {uv,indices:new Uint32Array(order)},
      {uv:new Float32Array(order.flatMap(i=>[uv[i*2],uv[i*2+1]]))},
    ]) {
      const pairs=uvOutline(layout)
      const point=i=>layout.uv[pairs[i]*2]+','+layout.uv[pairs[i]*2+1]
      const edges=[]
      for(let i=0;i<pairs.length;i+=2) edges.push([point(i),point(i+1)].sort().join('/'))
      assert.deepEqual(edges.sort(),expected)
    }
  }
})
