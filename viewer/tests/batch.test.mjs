// SPDX-License-Identifier: Apache-2.0
import test from 'node:test'
import { strict as assert } from 'node:assert'
import { build } from 'esbuild'
import { tiles } from './batch-fixture.mjs'

const entry=await build({
  stdin:{contents:`
    export {parseGLB} from './src/gltf.ts'
    export {scene} from './src/scene.ts'
    export {animation} from './src/animation.ts'
    export {Resources} from './src/resources.ts'
    export {buildObject} from './src/objects.ts'
    export {instances} from './src/instances.ts'
    export {Scene as World,Matrix4,MeshDepthMaterial,MeshPhysicalMaterial,PerspectiveCamera} from 'three'
  `,resolveDir:process.cwd()},
  loader:{'.glsl':'text'}, bundle:true, platform:'node', format:'esm', write:false,
})
const {parseGLB,scene,animation,Resources,buildObject,instances,World,Matrix4,
  MeshDepthMaterial,MeshPhysicalMaterial,PerspectiveCamera}=
  await import('data:text/javascript;base64,'+Buffer.from(entry.outputFiles[0].contents).toString('base64'))

function setup(t,options={},budget=8*1024**2) {
  const model=scene(parseGLB(new Uint8Array(tiles(options)).buffer),{profile:'object'})
  const pool=new Resources(), world=new World(), shared=new Map()
  t.after(()=>pool.dispose())
  const rig=animation(model,pool)
  let callbacks=0
  const parts=model.draws.map((draw,index)=>{
    const binding=buildObject(model,draw,index,rig,pool.own(new MeshPhysicalMaterial()),pool,shared)
    const {object}=binding
    object.castShadow=object.receiveShadow=true
    object.customDepthMaterial=pool.own(new MeshDepthMaterial())
    object.onBeforeRender=()=>callbacks++
    world.add(object)
    return {...draw,...binding}
  })
  const before=parts.map(({mesh})=>mesh.attributes.map(attr=>attr?.slice()))
  const update=instances(world,parts,pool,budget)
  function sync({enabled=true,explode=0,hidden=[],shear=-1}={}) {
    rig.root.updateMatrixWorld(true)
    for (const [i,part] of parts.entries()) {
      part.object.visible=!hidden.includes(i)
      if (part.object.visible) part.sync(explode)
      if (i===shear) part.object.matrix.elements[4]+=.1
    }
    update(enabled,rig.revision,explode)
  }
  const batches=world.children.filter(o=>o.isBatchedMesh)
  return {pool,world,rig,parts,sync,batches,before,callbacks:()=>callbacks}
}

for (const indexed of [true,false]) test('rigid tiles preserve local geometry, indexed='+indexed,t=>{
  const {parts,before,batches,sync}=setup(t,{indexed})
  assert.equal(batches.length,1)
  const [batch]=batches
  sync()
  assert.equal(batch.instanceCount,parts.length)
  assert.equal(batch.material,parts[0].object.material)
  assert.equal(batch.castShadow,true)
  assert.equal(batch.receiveShadow,true)
  assert.equal(batch.customDepthMaterial,parts[0].object.customDepthMaterial)
  assert.equal(batch.frustumCulled || batch.perObjectFrustumCulled || batch.sortObjects,false)
  assert.equal(!!batch.geometry.index,indexed)
  for (const [i,{mesh,object}] of parts.entries()) {
    assert.equal(object.visible,false)
    assert.equal(mesh.points,mesh.attributes[0])
    for (const [slot,key] of [[0,'position'],[1,'normal'],[3,'uv']]) {
      const local=mesh.attributes[slot]
      assert.deepEqual(local,before[i][slot])
      assert.equal(local,object.geometry.attributes[key].array)
      assert.equal(local.buffer,batch.geometry.attributes[key].array.buffer)
      assert.equal(local.byteOffset,i*local.byteLength)
    }
    if (indexed) {
      assert.deepEqual([...mesh.indices],[0,1,2,0,2,3])
      assert.equal(object.geometry.index.array,mesh.indices)
      assert.deepEqual([...batch.geometry.index.array.subarray(i*6,i*6+6)],[...mesh.indices].map(x=>x+4*i))
    }
  }
})

test('shadow and color passes follow motion, visibility, shear, explode and diagnostics',t=>{
  const {parts,world,rig,sync,batches:[batch],callbacks}=setup(t)
  const camera=new PerspectiveCamera()
  const render=()=>batch.onBeforeRender({},world,camera,batch.geometry,batch.material,null)
  const shadow=()=>batch.onBeforeShadow({},world,camera,camera,batch.geometry,batch.customDepthMaterial,null)
  const checkPose=()=>{
    for (const [i,{object}] of parts.entries()) if (batch.getVisibleAt(i))
      assert.deepEqual(batch.getMatrixAt(i,new Matrix4()).elements,object.matrix.elements.map(Math.fround))
  }
  sync()
  shadow()
  assert.equal(batch._multiDrawCount,12)
  render()
  assert.equal(callbacks(),1)
  checkPose()
  const version=batch._matricesTexture.version
  sync()
  assert.equal(batch._matricesTexture.version,version)
  rig.seek(.25)
  sync({hidden:[0],explode:.2})
  render()
  assert.equal(batch._multiDrawCount,11)
  assert.equal(batch.getVisibleAt(0),false)
  checkPose()
  sync({explode:.2,shear:5})
  shadow()
  assert.equal(batch.getVisibleAt(0),true)
  assert.equal(batch.getVisibleAt(5),false)
  assert.equal(parts[5].object.visible,true)
  assert.equal(batch._multiDrawCount,11)
  checkPose()
  rig.seek(.9)
  sync({enabled:false})
  assert.equal(batch.visible,false)
  assert.ok(parts.every(p=>p.object.visible))
  sync()
  shadow()
  assert.equal(batch.getVisibleAt(2),false)
  assert.equal(parts[2].object.visible,true)
  assert.equal(batch._multiDrawCount,11)
  checkPose()
  rig.restPose()
  sync({hidden:parts.map((_,i)=>i)})
  assert.equal(batch.visible,false)
  sync()
  render()
  assert.equal(batch._multiDrawCount,12)
  checkPose()
})

test('unsupported hardware, small groups, alpha and separate materials keep ordinary draws',t=>{
  for (const [options,budget] of [
    [{},0], [{count:7}], [{separate:true}],
    [{edit:j=>{j.materials[0].alphaMode='MASK'}}], [{edit:j=>{j.materials[0].alphaMode='BLEND'}}],
  ]) {
    const {parts,batches,sync}=setup(t,options,budget)
    sync()
    assert.equal(batches.length,0)
    assert.ok(parts.every(p=>p.object.visible))
  }
})

test('shared primitives, morphs, skin, extra UVs and vertex colors stay independent',t=>{
  const {world,parts,batches,sync}=setup(t,{count:14,edit(j,w) {
    const primitives=j.meshes.map(m=>m.primitives[0])
    primitives[0].attributes.TEXCOORD_1=primitives[0].attributes.TEXCOORD_0
    primitives[1].attributes.COLOR_0=primitives[1].attributes.NORMAL
    primitives[2].targets=[{POSITION:primitives[2].attributes.POSITION}]
    primitives[3].attributes.TANGENT=w.accessor(new Float32Array(4*4).fill(.5),'VEC4')
    j.skins=[{joints:[5]}]
    j.nodes[4].skin=0
    primitives[4].attributes.JOINTS_0=w.accessor(new Uint8Array(16),'VEC4')
    primitives[4].attributes.WEIGHTS_0=w.accessor(new Float32Array([1,0,0,0, 1,0,0,0, 1,0,0,0, 1,0,0,0]),'VEC4')
    j.scenes[0].nodes.push(j.nodes.push({mesh:5})-1)
  }})
  const repeated=world.children.filter(o=>o.isInstancedMesh)
  assert.equal(repeated.length,1)
  assert.equal(batches.length,1)
  assert.equal(batches[0].instanceCount,8)
  sync()
  assert.equal(repeated[0].count,2)
  assert.deepEqual(parts.filter(p=>p.object.visible).map(p=>p.node),[0,1,2,3,4])
  sync({enabled:false})
  assert.ok(parts.every(p=>p.object.visible))
  assert.equal(batches[0].visible || repeated[0].visible,false)
})

function allocation(batch) {
  const attributes=Object.values(batch.geometry.attributes)
  return attributes.reduce((n,a)=>n+a.array.byteLength,0)+(batch.geometry.index?.array.byteLength??0)+
    batch._matricesTexture.image.data.byteLength+batch._indirectTexture.image.data.byteLength+
    [batch._multiDrawCounts,batch._multiDrawStarts,batch._mergedDrawCounts,
      batch._mergedDrawStarts,batch._mergedDrawInstanceCounts].reduce((n,a)=>n+a.byteLength,0)
}

test('budgets account for padded texture sizes, 32-bit indices and all groups together',t=>{
  const padded={count:17}
  const dense={count:8,edit(j,w) {
    const n=8192
    const positions=new Float32Array(n*3)
    positions.set([-1,-1,0, 1,-1,0, 1,1,0, -1,1,0])
    const attributes={
      POSITION:w.accessor(positions,'VEC3',{min:[-1,-1,0],max:[1,1,0]}),
      NORMAL:w.accessor(new Float32Array(n*3),'VEC3'),
      TEXCOORD_0:w.accessor(new Float32Array(n*2),'VEC2'),
    }
    for (const mesh of j.meshes) mesh.primitives[0].attributes=attributes
  }}
  for (const options of [padded,dense]) {
    const {batches:[batch]}=setup(t,options)
    assert.equal(batch.geometry.index.array.BYTES_PER_ELEMENT,options===dense?4:2)
    const bytes=allocation(batch)
    assert.equal(setup(t,options,bytes).batches.length,1)
    assert.equal(setup(t,options,bytes-1).batches.length,0)
  }
  const group={count:16,edit(j) {
    j.materials.push(structuredClone(j.materials[0]))
    for (const mesh of j.meshes.slice(8)) mesh.primitives[0].material=1
  }}
  const {batches}=setup(t,group)
  assert.equal(batches.length,2)
  assert.notEqual(batches[0].material,batches[1].material)
  const {parts,sync,batches:limited}=setup(t,group,batches.map(allocation).reduce((a,b)=>a+b)-1)
  sync()
  assert.equal(limited.length,1)
  assert.equal(parts.filter(p=>p.object.visible).length,8)
})

test('pool releases the batch geometry, lookup textures and shared resources once',t=>{
  const {pool,batches:[batch]}=setup(t)
  const resources=[batch.geometry,batch._matricesTexture,batch._indirectTexture,batch.material,batch.customDepthMaterial]
  const counts=resources.map(()=>0)
  resources.forEach((value,i)=>value.addEventListener('dispose',()=>counts[i]++))
  pool.dispose()
  pool.dispose()
  assert.deepEqual(counts,[1,1,1,1,1])
})
