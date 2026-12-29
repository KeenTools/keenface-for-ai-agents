// SPDX-License-Identifier: Apache-2.0
import test from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { clips } from './multi-clip-fixture.mjs'

const output=await build({
  stdin:{contents:`
    export { parseGLB } from './src/gltf.ts'
    export { scene } from './src/scene.ts'
    export { animation } from './src/animation.ts'
    export { Resources } from './src/resources.ts'
  `,resolveDir:process.cwd()},
  bundle:true,platform:'node',format:'esm',write:false,
})
const { animation, parseGLB, scene, Resources }=await import('data:text/javascript;base64,'+
  Buffer.from(output.outputFiles[0].contents).toString('base64'))

function open(t,definitions) {
  const pool=new Resources()
  t.after(()=>pool.dispose())
  const file=parseGLB(new Uint8Array(clips(definitions)).buffer)
  return animation(scene(file),pool)
}

const height=rig=>Array.from(rig.entries.values(),e=>e.node.position.y)
const weights=rig=>Array.from(rig.entries.values(),e=>e.weights[0])

test('play all skips an overlapping first take and combines adjacent and independent nodes',t=>{
  const rig=open(t)
  assert.equal(rig.canPlayAll,true)
  assert.equal(rig.state.playing,false)
  assert.equal('activeClips' in rig.state,false)
  rig.playAll()
  assert.deepEqual(rig.state.activeClips,[1,3,5])
  assert.ok(Object.isFrozen(rig.state.activeClips))
  assert.equal(rig.state.clip,3)
  rig.seek(1.5)
  assert.deepEqual(height(rig),[1,.5,.75])
  rig.pause()
  rig.advance(.25)
  assert.equal(rig.state.time,1.5)
  rig.setSpeed(2)
  rig.play()
  rig.advance(.375)
  assert.deepEqual(height(rig),[1,.75,1])
  rig.playAll()
  assert.equal(rig.state.time,2.25)
  rig.advance(.375)
  assert.deepEqual(height(rig),[0,0,0])
  rig.setLoop(false)
  assert.equal(rig.advance(2),true)
  assert.equal(rig.state.playing,false)
  assert.equal(rig.state.time,3)
  assert.deepEqual(height(rig),[1,1,1])
  rig.playAll()
  assert.equal(rig.state.time,0)
  assert.deepEqual(height(rig),[0,0,0])
  rig.seek(1)
  rig.play(2)
  assert.equal('activeClips' in rig.state,false)
  assert.deepEqual(height(rig),[0,0,0])
  rig.advance(.5)
  assert.ok(rig.entries.get(0).node.quaternion.z>.7)
  rig.playAll()
  assert.equal(rig.entries.get(0).node.quaternion.z,0)
  rig.seek(20)
  assert.equal(rig.state.time,3)
  rig.setMorph(0,.8)
  rig.restPose()
  assert.equal(rig.state.playing,false)
  assert.equal('activeClips' in rig.state,false)
  assert.deepEqual(height(rig),[0,0,0])
  assert.deepEqual(weights(rig),[.125,.25,.375])
})

test('the restored clock keeps its group and accepts a later single-clip snapshot',t=>{
  const rig=open(t), fresh=open(t)
  rig.setClip(0)
  rig.seek(.5)
  const solo=rig.snapshot()
  rig.playAll()
  rig.seek(1.25)
  const saved=structuredClone(rig.snapshot())
  fresh.restore(saved)
  assert.deepEqual(fresh.state,rig.state)
  assert.ok(Object.isFrozen(fresh.state.activeClips))
  assert.deepEqual(height(fresh),height(rig))
  fresh.advance(.25)
  assert.deepEqual(height(fresh),[1,.5,.75])
  fresh.restore(solo)
  assert.deepEqual(fresh.state,solo.state)
  assert.deepEqual(height(fresh),[.125,.125,.125])
  fresh.play()
  fresh.advance(.5)
  assert.deepEqual(height(fresh),[.25,.25,.25])
})

test('overlapping transforms and still poses never make a playable group',t=>{
  for (const definitions of [[],[['One',1,[1]]],
    [['Still',0,[0]],['Move',1,[1]],['Spin',2,[1,'rotation']]]]) {
    const rig=open(t,definitions)
    if (definitions.length) rig.play(definitions.length-1)
    const before=rig.snapshot()
    assert.equal(rig.canPlayAll,false)
    assert.throws(()=>rig.playAll(),{code:'animation'})
    assert.deepEqual(rig.snapshot(),before)
  }
})

test('a late compatible pair survives conflicts spanning multiple words',t=>{
  const many=Array.from({length:63},(_,i)=>['Take '+i,1,[0],[1],[2]])
  const rig=open(t,[...many,['Arm',1,[0]],['Wrist',2,[1]],['Dup',2,[0]],['Pedal',1,[2]]])
  rig.playAll()
  assert.deepEqual(rig.state.activeClips,[63,64,66])
})

test('weight followers honor authored channels, including zero and simultaneous clips',t=>{
  const rig=open(t,[
    ['Eye',1,[0,'weights']],
    ['Shell',1,[1,'weights',0]],
    ['Together',1,[1,'weights',.5],[0,'weights']],
    ['Shell transform',1,[1],[0,'weights']],
    ['No eyes',1,[2]],
  ])
  rig.followWeight(0,0,1,0)
  assert.throws(()=>rig.followWeight(0,1,1,0),{code:'animation'})
  rig.play(0)
  rig.advance(.5)
  assert.deepEqual(weights(rig),[.5,.5,.375])
  rig.playAll()
  assert.deepEqual(rig.state.activeClips,[0,1,4])
  rig.seek(.5)
  assert.deepEqual(weights(rig),[.5,0,.375])
  rig.setClip(2)
  rig.seek(.75)
  assert.deepEqual(weights(rig),[.75,.375,.375])
  rig.setClip(3)
  rig.seek(1)
  assert.deepEqual(weights(rig),[1,1,.375])
  rig.setClip(4)
  rig.seek(1)
  assert.deepEqual(weights(rig),[.125,.25,.375])
  rig.setMorph(0,.875)
  assert.deepEqual(weights(rig),[.875,.875,.875])
})
