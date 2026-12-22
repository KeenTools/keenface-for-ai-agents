// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import {chromium} from '@playwright/test'
import {expressionStudy} from '../../model/expression.mjs'
import {widget} from './build.mjs'

const html = (await widget({inspector:true,stream:true})).replaceAll('__KF_ORIGIN__','https://mcp.example')
const browser = await chromium.launch({channel:'chromium'})
try {
  for (const mode of ['authorized','denied','missing']) {
    const page = await browser.newPage()
    const ticket = mode==='missing' ? '' : 'a'.repeat(40)
    const calls = []
    await page.route('**/*',route=>{
      const req=route.request()
      if(req.url()==='https://host.example/') return route.fulfill({contentType:'text/html',body:`
        <script>
        onmessage=e=>{
          const send=m=>e.source.postMessage({jsonrpc:'2.0',...m},e.origin)
          if(e.data.method==='ui/initialize') send({id:e.data.id,result:{protocolVersion:'2026-01-26'}})
          if(e.data.method==='ui/notifications/initialized') send({method:'ui/notifications/tool-result',params:{_meta:{ticket:'${ticket}'}}})
          if(e.data.id===77) document.title='disposed'
        }
        </script><iframe width="360" height="440" sandbox="allow-scripts allow-same-origin" src="https://ui.example/"></iframe>`})
      if(req.url()==='https://ui.example/') return route.fulfill({contentType:'text/html',body:html})
      assert.equal(req.url(),'https://mcp.example/mcp/viewer')
      const headers={'Access-Control-Allow-Origin':'https://ui.example','Access-Control-Allow-Headers':'Authorization','Access-Control-Allow-Methods':'POST'}
      if(req.method()==='OPTIONS') return route.fulfill({status:204,headers})
      calls.push([req.method(),req.headers().authorization])
      return mode==='denied' ? route.fulfill({status:403,headers}) :
        route.fulfill({contentType:'model/gltf-binary',headers,body:Buffer.from(expressionStudy())})
    })
    await page.goto('https://host.example/')
    const frame=page.frameLocator('iframe')
    if(mode==='authorized') {
      await frame.locator('canvas').first().waitFor({timeout:8000})
      await frame.locator('button:visible').first().waitFor({timeout:8000})
    } else await frame.getByText(/3D view unavailable/).waitFor({timeout:5000})
    assert.deepEqual(calls,ticket?[['POST','Bearer '+ticket]]:[])
    await page.evaluate(()=>frames[0].postMessage({jsonrpc:'2.0',id:77,method:'ui/resource-teardown'},'https://ui.example'))
    await page.waitForFunction(()=>document.title==='disposed',null,{timeout:3000})
    assert.equal(await frame.locator('canvas').count(),0)
    await page.close()
    console.log('PASS stream',mode)
  }
} finally { await browser.close() }
