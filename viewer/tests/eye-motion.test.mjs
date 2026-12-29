// SPDX-License-Identifier: Apache-2.0
import test from 'node:test'
import { strict as assert } from 'node:assert'
import { build } from 'esbuild'
import { panel } from './fixture.mjs'

const entry = await build({
  stdin: { contents: `
    export { parseGLB } from './src/gltf.ts'
    export { scene } from './src/scene.ts'
    export { animation } from './src/animation.ts'
    export { Resources } from './src/resources.ts'
    export { buildObject, followEyes } from './src/objects.ts'
    export { MeshBasicMaterial } from 'three'
  `, resolveDir: process.cwd() },
  bundle: true, platform:'node', format:'esm', write:false,
})
const {parseGLB,scene,animation,Resources,buildObject,followEyes,MeshBasicMaterial} =
  await import('data:text/javascript;base64,'+Buffer.from(entry.outputFiles[0].contents).toString('base64'))

const angle=.43, c=Math.cos(angle), s=Math.sin(angle)
const base=[-1,-1,0,1,-1,0,1,1,0,-1,1,0]
const shellBase=base.map((v,i)=>i%3===2 ? .06 : v*1.03)
function move(values) {
  const result=[]
  for(let i=0;i<values.length;i+=3) {
    const [x,y,z]=values.slice(i,i+3)
    result.push(c*x+s*z+.015,y-.007,-s*x+c*z+.022)
  }
  return result
}
const delta=move(base).map((v,i)=>v-base[i])
const near=(actual,expected)=>actual.forEach((v,i)=>assert.ok(Math.abs(v-expected[i])<1e-5,
  'Component '+i+' received '+v+', expected '+expected[i]))

// A single additive eye target, a neutral blink and an authored shell target
// all use the same zero accessor wherever the exporter supplies no movement.
function exercise({split=false,different=false,initial=0}={}) {
  const file=panel({maps:false,edit(j,p,w) {
    const vec=values=>w.accessor(new Float32Array(values),'VEC3')
    const zero=vec(Array(12).fill(0))
    const offset=split ? .2 : 0
    const index=vec(shellBase.map((v,i)=>i%3===0?v-offset:v))
    const names=['eyeLookOutLeft','eyeBlinkLeft','eyeLookUpLeft']
    const values=[initial,0,0]
    const main=j.meshes[0]
    main.weights=values
    main.extras={targetNames:names}
    const look={POSITION:vec(delta)}
    p.targets=[look,look,look]
    const authored=vec(Array(12).fill(.02))
    const outer={...p,attributes:{...p.attributes,POSITION:index},
      targets:[{POSITION:zero,NORMAL:zero},{POSITION:zero,NORMAL:zero},{POSITION:authored}]}
    if(different) outer.attributes.TEXCOORD_0=w.accessor(new Float32Array([0,0,1,0,1,1,0,1]),'VEC2')
    if(split) {
      outer.targets.reverse()
      j.meshes.push({primitives:[outer],weights:[...values].reverse(),extras:{targetNames:[...names].reverse()}})
      j.nodes.push({mesh:1,translation:[offset,0,0]})
      j.scenes[0].nodes.push(1)
    } else main.primitives.push(outer)
  }})
  const bytes=new Uint8Array(file)
  const model=scene(parseGLB(bytes.buffer),{profile:'portrait',primitives:[
    {mesh:0,primitive:0,surface:'eye'},{mesh:split?1:0,primitive:split?0:1,surface:'cornea'},
  ]})
  const pool=new Resources()
  try {
    const rig=animation(model,pool), shared=new Map()
    const parts=model.draws.map((draw,index)=>({...draw,...buildObject(model,draw,index,rig,
      pool.own(new MeshBasicMaterial()),pool,shared)}))
    const shell=parts[1]
    followEyes(parts,rig,model.reader)
    const snapshot=()=>{
      const values=Array.from(shell.mesh.points,(v,i)=>split && i%3===0?v+.2:v)
      const normal=shell.mesh.attributes[1].slice(0,3)
      return {values,normal}
    }
    const start=snapshot()
    const pose=(index,value=1)=>{
      rig.resetMorphs()
      rig.setMorph(0,0)
      rig.setMorph(index,value)
      for (const part of parts) part.sync(0)
      return snapshot()
    }
    const result={start,look:pose(0),half:pose(0,.5),blink:pose(1),author:pose(2)}
    assert.deepEqual(bytes,new Uint8Array(file))
    return result
  } finally {pool.dispose()}
}

for (const split of [false,true]) test('matching eye and shell transfer only empty look targets'+(split?' across transformed nodes':''),()=>{
  const {start,look,half,blink,author}=exercise({split,initial:.25})
  near(start.values,shellBase.map((v,i)=>v+.25*delta[i]))
  near(look.values,shellBase.map((v,i)=>v+delta[i]))
  near(look.normal,[s,0,c])
  near(half.values,shellBase.map((v,i)=>v+.5*delta[i]))
  near(blink.values,shellBase)
  near(author.values,shellBase.map(v=>v+.02))
})

test('different UV correspondence uses the eye rotation and translation in shell space',()=>{
  const {look,blink}=exercise({split:true,different:true})
  near(look.values,move(shellBase))
  near(look.normal,[s,0,c])
  near(blink.normal,[0,0,1])
})
