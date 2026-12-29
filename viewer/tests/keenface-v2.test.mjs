// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readHead } from '../examples/keenface-v2-server.mjs'
import { panel } from './fixture.mjs'

const origin = 'https://downloads.example'
const options = {apiKey:'fixture', assetOrigins:[origin]}
const id = 'head_example'
const done = {id, status:'completed', cameras:null}
const ticket = {event:'redirect', data:{url:origin+'/temporary'}}
const file = panel()
function fixture(...responses) {
  const calls = [], delays = []
  return {
    calls, delays,
    async wait(ms) { delays.push(ms) },
    async get(url, init) {
      calls.push({url:new URL(url),init})
      if (!responses.length) throw Error('Unexpected request')
      const next = responses.shift()
      if (next instanceof Error) throw next
      if (next instanceof Response) return next
      return Buffer.isBuffer(next) ? new Response(next) : Response.json(next)
    },
  }
}

test('v2 reads an existing head, preserves camera slots and sends no credentials to storage',async()=>{
  const cameras = {items:[null,{photo:1}]}
  const http = fixture({id,status:'queued'},{id,status:'running'},
    {...done,settings:{texture:'raw'},cameras},
    {event:'retry-after',data:{time_sec:8}},
    new Response(null,{status:429,headers:{'retry-after':'20'}}),
    new Response(null,{status:503,headers:{'retry-after':'1'}}),
    ticket,file)
  const {glb,raw,cameras:received} = await readHead(id,options,http)
  assert.deepEqual(glb,file)
  assert.equal(raw,true)
  assert.deepEqual(received,cameras)
  assert.deepEqual(http.delays,[8000,20000,6000])
  assert.equal(http.calls.length,8)
  for (const [i,{url,init}] of http.calls.entries()) {
    assert.equal(init.redirect,'error')
    assert.equal(init.credentials,'omit')
    assert.equal(init.cache,'no-store')
    assert.equal(init.method ?? 'GET','GET')
    if (i===7) {
      assert.equal(url.href,ticket.data.url)
      assert.equal(init.headers,undefined)
    } else {
      assert.equal(url.href,'https://api.keenface.ai/v2/heads/'+id+(i<3?'?wait=600':
        '/model?mesh_format=glb&blendshapes=arkit&texture=jpg'))
      assert.equal(init.headers.Authorization,'Bearer fixture')
    }
  }
  assert.deepEqual(await readHead(id,options,fixture(done,ticket,file)),{glb:file,raw:false,cameras:null})
})

test('v2 rejects a mismatched job, bad payloads, untrusted download origins and incomplete files',async()=>{
  for (const invalid of ['','..','../head','head?a','a/b','a%2fb']) {
    await assert.rejects(readHead(invalid,options,fixture()),/Configure/)
  }
  for (const bad of [{...done,id:'other'}, {id,status:'deleted'}, {id,status:'failed'}, new Response('bad')]) {
    const http=fixture(bad)
    await assert.rejects(readHead(id,options,http))
    assert.equal(http.calls.length,1)
  }
  for (const url of ['http://downloads.example/x','https://other.example/x',
    'https://downloads.example.other.example','https://user@downloads.example','/local']) {
    const http = fixture(done,{event:'redirect',data:{url}})
    await assert.rejects(readHead(id,options,http))
    assert.equal(http.calls.length,2)
  }
  for (const fileResponse of [file.subarray(0,file.length-4),Buffer.alloc(64),new Response('oversized',
    {headers:{'Content-Length':String(192*1024**2+1)}}),new Response(null,{status:403})]) {
    await assert.rejects(readHead(id,options,fixture(done,ticket,fileResponse)))
  }
  await assert.rejects(readHead(id,options,fixture(done,{event:'retry-after',data:{time_sec:-1}})),/Retry later/)
  const http = fixture(done,ticket,new Error('private storage link'))
  await assert.rejects(readHead(id,options,http),/^Error: Request failed\./)
  const signal = AbortSignal.abort()
  const cancelled=fixture()
  await assert.rejects(readHead(id,{...options,signal},cancelled),{name:'AbortError'})
  assert.equal(cancelled.calls.length,0)
})
