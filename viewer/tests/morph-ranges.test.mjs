// SPDX-License-Identifier: Apache-2.0
import test from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { panel } from './fixture.mjs'

const source=await build({
  stdin:{contents:`
    export {addRanges,morphRanges,safeWeights} from './src/morph-ranges.ts'
    export {parseGLB} from './src/gltf.ts'
    export {scene} from './src/scene.ts'
    export {animation} from './src/animation.ts'
    export {Resources} from './src/resources.ts'
    export {buildObject} from './src/objects.ts'
    export {MeshBasicMaterial} from 'three'
  `,resolveDir:process.cwd()},
  bundle:true,platform:'node',format:'esm',write:false,
})
const {addRanges,morphRanges,safeWeights,parseGLB,scene,animation,Resources,buildObject,MeshBasicMaterial}=
  await import('data:text/javascript;base64,'+Buffer.from(source.outputFiles[0].contents).toString('base64'))

const length=12_288
const same=(a,b)=>assert.deepEqual(new Uint32Array(a.buffer),new Uint32Array(b.buffer))

test('ordered sparse morph additions match the dense loop bit for bit',()=>{
  const base=Float32Array.from({length},(_,i)=>Math.sin(i))
  const changes=Array.from({length:7},(_,i)=>{
    const delta=new Float32Array(length)
    delta.fill(-.05*i-.02,i,29+2*i)
    delta[200+i]=.7
    delta.fill(-.8,218,227+i)
    delta[length-1-i]=-.13
    return delta
  })
  const weights=[.01,.2857,-.94,.6,-.231,1,-1]
  const ranges=morphRanges(base,changes)
  assert.ok(safeWeights(weights))
  const a=base.slice(),b=base.slice()
  for (const [i,delta] of changes.entries()) {
    assert.ok(ranges[i].byteLength<=delta.byteLength/64)
    for (let j=0;j<length;j++) a[j]+=weights[i]*delta[j]
    addRanges(b,delta,weights[i],ranges[i])
    same(a,b)
  }
})

test('dense, small and fragmented morphs stay on the original path',()=>{
  const base=new Float32Array(length)
  const dense=new Float32Array(length).fill(1)
  const sparse=dense.slice().fill(0,40)
  const fragmented=Float32Array.from({length},(_,i)=>i%36===0?1:0)
  assert.equal(morphRanges(base,[undefined,dense,fragmented]),undefined)
  assert.equal(morphRanges(base.subarray(0,300),[sparse.subarray(0,300)]),undefined)
  const ranges=morphRanges(base,[dense,sparse,undefined])
  assert.equal(ranges[0],undefined)
  assert.deepEqual([...ranges[1]],[0,40])
})

test('signed zero or a possible negative underflow disables zero skipping',()=>{
  const base=new Float32Array(length)
  const sparse=new Float32Array(length)
  sparse[100]=.75
  base[0]=-0
  assert.equal(morphRanges(base,[sparse]),undefined)
  base[0]=0
  const tiny=new Float32Array(length)
  tiny[0]=2**-90
  assert.equal(morphRanges(base,[sparse,tiny]),undefined)
  assert.equal(safeWeights([1,-(2**-73)]),false)
  assert.equal(safeWeights([0,Infinity]),false)
  assert.equal(safeWeights([0,-1,.3]),true)
})

test('refresh keeps newly supplied eye deltas outside the original runs',()=>{
  const base=new Float32Array(length)
  base[0]=-1
  base[3]=1
  const sparse=new Float32Array(length)
  sparse[75]=1
  const file=panel({maps:false,edit(j,p,w){
    p.mode=0
    delete p.indices
    p.attributes={POSITION:w.accessor(base,'VEC3',{min:[-1,0,0],max:[1,0,0]})}
    p.targets=[{POSITION:w.accessor(sparse,'VEC3',{min:[0,0,0],max:[1,0,0]})}]
  }})
  const model=scene(parseGLB(Uint8Array.from(file).buffer))
  const pool=new Resources()
  try {
    const rig=animation(model,pool)
    const {deform,sync}=buildObject(model,model.draws[0],0,rig,pool.own(new MeshBasicMaterial()),pool,new Map())
    rig.setMorph(0,.5)
    sync(0)
    const positions=deform.positions
    assert.equal(positions.output[75],.5)
    const next=new Float32Array(length)
    next[length-1]=.25
    positions.changes[0]=next
    deform.refresh()
    assert.equal(positions.output[75],0)
    assert.equal(positions.output[length-1],.125)
  } finally {pool.dispose()}
})
