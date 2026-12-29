// SPDX-License-Identifier: Apache-2.0
import test from 'node:test'
import assert from 'node:assert/strict'

// Exercise the actual host helper with a peer that can send malformed replies.
// The browser tests cover the deployed child and window/origin matching.
const origin = 'https://viewer.example'
async function connect(t,respond) {
  const events = new EventTarget()
  globalThis.window = events
  globalThis.document = {baseURI:'https://host.example/',querySelector:()=>null}
  const {connectFrame} = await import('../examples/parent.js')
  const frame = {contentWindow:{postMessage(message,target) {
    assert.equal(target,origin)
    respond(message,receive)
  }}}
  function receive(data) {
    events.dispatchEvent(Object.assign(new Event('message'),{source:frame.contentWindow,origin,data}))
  }
  const client = connectFrame(frame,origin+'/frame.html',1000)
  t.after(()=>{
    client.destroy()
    delete globalThis.window
    delete globalThis.document
  })
  receive({type:'kf:ready',v:1})
  await client.ready
  return client
}

test('playback requests have exact fields and invalid arguments do not consume IDs',async t=>{
  const sent=[]
  const client=await connect(t,(message,reply)=>{
    sent.push(message)
    reply({type:'kf:updated',v:1,id:message.id})
  })
  for (const index of [-1,.5,'1',Number.MAX_SAFE_INTEGER+1]) await assert.rejects(client.setClip(index))
  for (const seconds of [Infinity,NaN,null,'0.5']) await assert.rejects(client.seek(seconds))
  await assert.rejects(client.setSpeed('1'))
  await assert.rejects(client.setLoop(0))
  await client.playAll()
  await client.pause()
  await client.seek(1.23456)
  await client.setSpeed(.5)
  await client.setLoop(false)
  await client.play()
  await client.setClip(3)
  await client.restPose()
  assert.deepEqual(sent,[
    {type:'kf:play-all',v:1,id:1}, {type:'kf:pause',v:1,id:2},
    {type:'kf:seek',v:1,id:3,seconds:1.23456}, {type:'kf:speed',v:1,id:4,speed:.5},
    {type:'kf:loop',v:1,id:5,loop:false}, {type:'kf:play',v:1,id:6},
    {type:'kf:clip',v:1,id:7,index:3}, {type:'kf:rest',v:1,id:8},
  ])
})

test('only bounded, consistent playback summaries reach the embedding app',async t=>{
  const playback={clip:3,time:1.25,playing:false,speed:1,loop:true}
  const state={
    mode:'solid',modes:['solid','wireframe'],fov:'auto',parts:3,morphs:1,clips:6,canPlayAll:true,
    playback:{...playback,activeClips:[1,3,5]},
    inspection:{explode:0,turntable:0,wireOverlay:false,skeleton:false,weights:false,
      checker:false,hasSkeleton:false,hasWeights:false},
  }
  const invalid=[
    {canPlayAll:false}, {canPlayAll:1}, {clips:4097}, {clips:1,playback:{...playback,clip:0}},
    {clips:0,canPlayAll:false,playback:{...playback,clip:-1,time:0,playing:true}},
    {name:'file'}, {modes:new Array(2)},
    ...[undefined,null,'0,3',[3],[1,1,3],[3,1],[1,5],[-1,3],[1,3,6],[1.5,3],[1,3,'5'],[1,,3],
      Object.assign([1,3],{name:'file'}),new Array(4097)].map(activeClips=>({playback:{...playback,activeClips}})),
    ...[{clip:-1},{clip:6},{speed:0},{time:Infinity},{time:-1},{playing:1},{clipName:'untrusted'}]
      .map(value=>({playback:{...playback,...value}})),
  ]
  let valid=state
  const client=await connect(t,({type,id},reply)=>{
    assert.equal(type,'kf:state')
    const status=state=>reply({type:'kf:status',v:1,id,state})
    for (const patch of invalid) status({...state,...patch})
    status(valid)
  })
  assert.deepEqual(await client.getState(),state)
  valid={...state,playback}
  assert.deepEqual(await client.getState(),valid)
  valid={...state,clips:0,canPlayAll:false,playback:{...playback,clip:-1,time:0}}
  assert.deepEqual(await client.getState(),valid)
})
