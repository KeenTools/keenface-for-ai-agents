// SPDX-License-Identifier: Apache-2.0
import test from 'node:test'
import { strict as assert } from 'node:assert'
import { build } from 'esbuild'
import { panel } from './fixture.mjs'

const entry=await build({
  stdin:{contents:`
    export {parseGLB} from './src/gltf.ts'
    export {scene} from './src/scene.ts'
    export {animation} from './src/animation.ts'
    export {Resources} from './src/resources.ts'
    export {buildObject} from './src/objects.ts'
    export {skinWire} from './src/strokes.ts'
    export {MeshBasicMaterial,Vector3} from 'three'
  `,resolveDir:process.cwd()},
  loader:{'.glsl':'text'}, bundle:true, platform:'node', format:'esm', write:false,
})
const {parseGLB,scene,animation,Resources,buildObject,skinWire,MeshBasicMaterial,Vector3} =
  await import('data:text/javascript;base64,'+Buffer.from(entry.outputFiles[0].contents).toString('base64'))

function part(edit,run) {
  const file=panel({maps:false,edit})
  const model=scene(parseGLB(new Uint8Array(file).buffer))
  const pool=new Resources()
  try {
    const rig=animation(model,pool), draw=model.draws[0]
    const {object,sync}=buildObject(model,draw,0,rig,pool.own(new MeshBasicMaterial()),pool,new Map())
    return run(rig,object,()=>{
      rig.root.updateMatrixWorld(true)
      sync(0)
      object.updateMatrixWorld(true)
      object.skeleton?.update()
    })
  } finally {pool.dispose()}
}
function close(a,b) {
  assert.equal(a.length,b.length)
  a.forEach((v,i)=>assert.ok(Math.abs(v-b[i])<2e-6,'component '+i+' got '+v+', expected '+b[i]))
}
const repeat=a=>new Float32Array([...a,...a,...a,...a])
const slope=(j,p,w)=>{
  p.attributes.TANGENT=w.accessor(repeat([1,0,0,-1]),'VEC4')
  const POSITION=w.accessor(new Float32Array([0,0,-1, 0,0,1, 0,0,1, 0,0,-1]),'VEC3',
    {min:[0,0,-1],max:[0,0,1]})
  p.targets=[{POSITION}]
}

for (const zero of [true,false]) test('motion updates smooth normals and tangents with '+(zero?'zero':'missing')+' deltas',()=>{
  part((j,p,w)=>{
    slope(j,p,w)
    if (zero) p.targets[0].NORMAL=p.targets[0].TANGENT=w.accessor(new Float32Array(12),'VEC3')
  },(rig,object,sync)=>{
    const {normal,tangent,position}=object.geometry.attributes
    for (const x of [1,.5,0,-.8,0]) {
      rig.setMorph(0,x)
      sync()
      const a=1/Math.hypot(1,x)
      close(normal.array,repeat([-x*a,0,a]))
      close(tangent.array,repeat([a,0,x*a,-1]))
      close(position.array,[-1,-1,-x, 1,-1,x, 1,1,x, -1,1,-x])
    }
  })
})

test('coexisting authored shading survives the position-only part of a mixed expression',()=>{
  part((j,p,w)=>{
    slope(j,p,w)
    p.targets.push({
      POSITION:w.accessor(repeat([0,1,0]),'VEC3',{min:[0,1,0],max:[0,1,0]}),
      NORMAL:w.accessor(repeat([0,.6,-.2]),'VEC3'),
    })
  },(rig,object,sync)=>{
    const {normal}=object.geometry.attributes
    rig.setMorph(1,1)
    sync()
    close(normal.array,repeat([0,.6,.8]))
    rig.setMorph(0,1)
    sync()
    close(normal.array,repeat([-.8*Math.SQRT1_2,.6,.8*Math.SQRT1_2]))
    rig.resetMorphs()
    sync()
    close(normal.array,repeat([0,0,1]))
  })
})

test('collapsed triangles and a flipped surface never generate a non-finite frame',()=>{
  part((j,p,w)=>{
    slope(j,p,w)
    p.targets[0].POSITION=w.accessor(new Float32Array([1,0,0, -1,0,0, -1,0,0, 1,0,0]),'VEC3',
      {min:[-1,0,0],max:[1,0,0]})
  },(rig,object,sync)=>{
    const {normal,tangent}=object.geometry.attributes
    for (const t of [1,2,0]) {
      rig.setMorph(0,t)
      sync()
      close(normal.array,repeat([0,0,t===2?-1:1]))
      close(tangent.array,repeat([t===2?-1:1,0,0,-1]))
    }
  })
})

function skinned(mirror,cpu) {
  return part((j,p,w)=>{
    slope(j,p,w)
    j.skins=[{joints:[1,2]}]
    j.nodes[0].skin=0
    j.nodes.push({children:[2],scale:[mirror?-1:1,1,1]}, {translation:[.1,.2,0]})
    j.scenes[0].nodes.push(1)
    p.attributes.JOINTS_0=w.accessor(new Uint8Array(repeat([0,1,0,0])),'VEC4')
    p.attributes.WEIGHTS_0=w.accessor(repeat([.2,cpu?.4:.8,0,0]),'VEC4')
    if(cpu) {
      p.attributes.JOINTS_1=w.accessor(new Uint8Array(repeat([1,0,0,0])),'VEC4')
      p.attributes.WEIGHTS_1=w.accessor(repeat([.4,0,0,0]),'VEC4')
    }
  },(rig,object,sync)=>{
    const frames=[]
    for (const t of [0,.5,1,0]) {
      rig.entries.get(2).node.rotation.y=t*.4
      rig.setMorph(0,t)
      sync()
      const points=object.geometry.attributes.position.array
      const result=new Float32Array(points.length)
      if(!cpu) {
        assert.ok(object.isSkinnedMesh)
        skinWire(object,points,result)
        for(let i=0;i<points.length/3;i++) {
          const vector=object.getVertexPosition(i,new Vector3())
          close(result.subarray(3*i,3*i+3),vector.toArray())
        }
      } else result.set(points)
      for(let i=0;i<points.length;i+=3)
        new Vector3().fromArray(result,i).applyMatrix4(object.matrixWorld).toArray(result,i)
      frames.push(result)
    }
    close(frames[0],frames.at(-1))
    assert.notDeepEqual(frames[0],frames[2])
    return frames
  })
}
for (const mirror of [false,true]) test('wire endpoints follow CPU and GPU skinning (mirrored '+mirror+')',()=>{
  const gpu=skinned(mirror,false), cpu=skinned(mirror,true)
  gpu.forEach((frame,i)=>close(frame,cpu[i]))
})
