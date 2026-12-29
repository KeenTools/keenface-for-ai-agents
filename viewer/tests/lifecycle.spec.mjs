// SPDX-License-Identifier: Apache-2.0
import { test, expect } from '@playwright/test'
import { sandbox, load } from './browser.mjs'
import { panel, cards } from './fixture.mjs'

const textured = panel().toString('base64')
const plain = panel({ maps:false }).toString('base64')

test('failed widget setup releases global listeners without notifying a host that got no handle', async ({page}) => {
  await page.goto('/frame.html')
  const result = await page.evaluate(async ()=>{
    const {createViewer} = await import('./viewer.js')
    const host = document.querySelector('main')
    const subscriptions = [], errors = [], calls = []
    const add = EventTarget.prototype.addEventListener
    const context = HTMLCanvasElement.prototype.getContext
    EventTarget.prototype.addEventListener = function(type,listener,options) {
      if ((this===window || this===document) && options?.signal) subscriptions.push([type,options.signal])
      return add.call(this,type,listener,options)
    }
    function attempt(options) {
      try { createViewer(host,{...options,onChange:()=>calls.push('change')}) }
      catch (e) { errors.push(e.code ?? e.message) }
    }
    try {
      attempt({renderQuality:'invalid'})
      attempt({appearance:{contrast:99}})
      attempt({settingsPanel(){ throw Error('panel') }})
      attempt({settingsPanel:v=>v.destroy(),inspectorPanel:()=>calls.push('inspector')})
      HTMLCanvasElement.prototype.getContext = () => null
      attempt({})
    } finally {
      HTMLCanvasElement.prototype.getContext = context
      EventTarget.prototype.addEventListener = add
    }
    await Promise.resolve()
    const active = subscriptions.filter(([,signal])=>!signal.aborted).map(([type])=>type)
    return {errors,calls,active,children:host.childElementCount}
  })
  expect(result).toEqual({errors:['input','settings','panel','disposed','gpu'],calls:[],active:[],children:0})
})

test('a panel may start a load before the host gets its handle without early or duplicate notifications', async ({page})=>{
  await page.goto('/frame.html')
  const result = await page.evaluate(async encoded=>{
    const {createViewer} = await import('./viewer.js')
    const bytes = Uint8Array.from(atob(encoded),c=>c.charCodeAt(0)).buffer
    const events = []
    for (const start of ['panel','host','later']) {
      let viewer, loading
      const changes = []
      viewer = createViewer(document.querySelector('main'),{
        settingsPanel(v) { if (start==='panel') loading = v.load(bytes) },
        onChange(state) {
          changes.push(!viewer ? 'early' : state.destroyed ? 'closed' : state.loading ? 'loading' : state.model ? 'ready' : 'idle')
        },
      })
      if (start==='later') await Promise.resolve()
      await (loading ?? viewer.load(bytes))
      viewer.destroy()
      viewer.destroy()
      events.push(changes)
    }
    return events
  },plain)
  const expected = ['loading','ready','closed']
  expect(result).toEqual([expected,expected,['idle',...expected]])
})

test('coalesces input, idles and redraws a replaced hidden model on show', async ({page}) => {
  await sandbox(page)
  await load(page,panel())
  const result = await page.evaluate(async encoded => {
    await frame()
    await frame()
    const start = viewer.frames
    await new Promise(resolve => setTimeout(resolve,350))
    const idle = viewer.frames
    for (let i=0;i<40;i++) viewer.rotate(1,0)
    await frame()
    const rotated = viewer.frames
    const host = document.querySelector('main')
    host.hidden = true
    await viewer.load(unpack(encoded))
    viewer.setMode('solid')
    await frame()
    await frame()
    const hidden = viewer.frames
    host.hidden = false
    for (let i=0;i<5;i++) await frame()
    const shown = viewer.frames
    const pixel = await readMode('solid')
    return { start,idle,rotated,hidden,shown,pixel }
  },plain)
  expect(result.idle).toBe(result.start)
  expect(result.rotated).toBe(result.idle + 1)
  expect(result.hidden).toBe(result.rotated)
  expect(result.shown).toBe(result.hidden + 1)
  expect(result.pixel[0]).toBeGreaterThan(150)
})

test('last load wins, buffers are snapshotted, all bitmaps and GL objects are released', async ({page}) => {
  await page.goto('/frame.html')
  const stats = await page.evaluate(async ([a,b]) => {
    const { createViewer } = await import('./viewer.js')
    const decode = s => Uint8Array.from(atob(s),c=>c.charCodeAt(0)).buffer
    const api = WebGL2RenderingContext.prototype
    const live = {}, made = {}
    for (const name of ['Buffer','Texture','Sampler','VertexArray','Shader','Program','Framebuffer','Renderbuffer']) {
      const create = api['create'+name], dispose = api['delete'+name]
      const active = new Set()
      live[name] = made[name] = 0
      api['create'+name] = function(...args) {
        const resource = create.apply(this,args)
        active.add(resource)
        made[name]++
        live[name] = active.size
        return resource
      }
      api['delete'+name] = function(resource) {
        if (!active.delete(resource)) throw new Error('Double dispose of '+name)
        live[name] = active.size
        return dispose.call(this,resource)
      }
    }
    const original = window.createImageBitmap
    const close = ImageBitmap.prototype.close
    let opened = 0, closed = 0, active = 0, maxActive = 0
    let release
    const held = new Promise(resolve => release = resolve)
    window.createImageBitmap = async (...args) => {
      active++
      maxActive = Math.max(maxActive,active)
      const b = await original(...args)
      opened++
      await held
      return b
    }
    ImageBitmap.prototype.close = function() {
      closed++
      active--
      return close.call(this)
    }
    const v = createViewer(document.querySelector('main'), { imageConcurrency:2 })
    const started = v.load(decode(a)).catch(e => e.name)
    while (!opened) await new Promise(r=>setTimeout(r,3))
    const jobs = Array.from({ length:10 }, () =>
      v.load(new Blob([decode(b)])).catch(e=>e.name))
    const input = decode(a)
    const winner = v.load(input, {profile:'portrait',primitives:[
      {mesh:0,primitive:1,surface:'eye'}, {mesh:0,primitive:2,surface:'eye'},
    ]})
    new Uint8Array(input).fill(0)
    release()
    const aborted = await Promise.all([started,...jobs])
    const model = await winner
    const tiles = Array.from(document.querySelectorAll('.kf-chip canvas'),c=>c.width)
    const preview = { ...live }
    v.setMode('solid')
    await new Promise(requestAnimationFrame)
    v.setMode('wireframe')
    await new Promise(requestAnimationFrame)
    const peak = { ...live }
    // Switch from the rest bake to live depth and back before replacing.
    v.setMode('solid')
    v.setPartVisible(1,false)
    await new Promise(requestAnimationFrame)
    v.setPartVisible(1,true)
    await new Promise(requestAnimationFrame)
    const glError = v.canvas.getContext('webgl2').getError()
    await v.load(decode(b))
    const afterSwap = { ...live }
    const interrupted = v.load(decode(a)).catch(e=>e.name)
    await Promise.resolve()
    v.destroy()
    v.destroy()
    const status = await interrupted
    const disposed = await v.load(decode(b)).catch(e=>e.code)
    return { live,made,peak,preview,tiles,glError,afterSwap,opened,closed,maxActive,aborted,status,disposed,
      textures:model.textures,empty:!document.querySelector('canvas'),model:v.model }
  },[cards().toString('base64'),plain])
  expect(stats.aborted).toEqual(Array(11).fill('AbortError'))
  expect(stats.status).toBe('AbortError')
  expect(stats.disposed).toBe('disposed')
  expect(stats.maxActive).toBe(2)
  expect(stats.opened).toBeGreaterThanOrEqual(4)
  expect(stats.opened).toBe(stats.closed)
  expect(stats.textures).toBe(3)
  expect(stats.glError).toBe(0)
  expect(stats.tiles.length).toBeGreaterThan(0)
  expect(stats.tiles.every(size=>size>0 && size<=96)).toBe(true)
  // Three.js keeps three scratch framebuffers for the context and one
  // depth map per spotlight. Only the portrait owns the three skin passes.
  expect(stats.preview.Renderbuffer).toBe(0)
  expect(stats.preview.Framebuffer).toBe(9)
  expect(stats.preview.Texture).toBe(19)
  expect(stats.peak.Texture).toBe(23) // One matcap and openness for three meshes
  expect(stats.peak.Framebuffer).toBe(9)
  expect(stats.peak.Renderbuffer).toBe(0)
  expect(stats.afterSwap.Texture).toBe(11)
  expect(stats.afterSwap.Framebuffer).toBe(6)
  expect(stats.empty).toBe(true)
  expect(stats.model).toBeNull()
  for (const key of Object.keys(stats.live)) {
    if (key === 'Sampler') expect(stats.made[key]).toBe(0) // Texture parameters are part of the Three.js cache key.
    else expect(stats.made[key]).toBeGreaterThan(0)
    expect(stats.live[key]).toBe(0)
  }
})

test('an importer can retry or destroy from its abort listener without reviving a superseded load', async ({page}) => {
  await page.goto('/frame.html')
  const result = await page.evaluate(async encoded => {
    const {createViewer} = await import('./viewer.js')
    const bytes = Uint8Array.from(atob(encoded),c=>c.charCodeAt(0)).buffer
    const outcome = promise => promise.then(model=>model.name,error=>error.name)
    const frame = () => new Promise(requestAnimationFrame)
    async function run(retry) {
      const delayed = Promise.withResolvers()
      const changes = [], previews = []
      let latest
      const v = createViewer(document.querySelector('main'),{
        importers:[{extensions:['local'],load(_, {signal}) {
          signal.addEventListener('abort',()=>{
            if (retry) latest = outcome(v.load(bytes,{name:'latest.glb'}))
            else v.destroy()
          },{once:true})
          // A host converter can take arbitrarily long to release its input.
          return delayed.promise
        }}],
        onChange:state=>changes.push(state.destroyed ? 'destroyed' : state.loading ? 'loading' : state.model?.name),
        mapPreviews:model=>previews.push(model.name),
      })
      const first = outcome(v.load(bytes,{format:'local'}))
      const second = outcome(v.load(new Blob([bytes]),{name:'superseded.glb'}))
      const status = await Promise.race([first,frame().then(()=>'blocked')])
      const skipped = await second
      if (latest) await latest
      delayed.resolve(bytes)
      await frame()
      const model = v.model?.name ?? null
      v.destroy()
      return {status,skipped,model,changes,previews}
    }
    return [await run(true),await run(false)]
  },plain)
  const canceled = {status:'AbortError',skipped:'AbortError'}
  expect(result).toEqual([
    {...canceled,model:'latest.glb',changes:['loading','loading','latest.glb','destroyed'],previews:['latest.glb']},
    {...canceled,model:null,changes:['loading','destroyed'],previews:[]},
  ])
})

test('destroying in a load callback stops the importer, frame and preview callbacks that follow', async ({page}) => {
  await page.goto('/frame.html')
  const result = await page.evaluate(async encoded => {
    const {createViewer} = await import('./viewer.js')
    const bytes = Uint8Array.from(atob(encoded),c=>c.charCodeAt(0)).buffer
    const results = []
    for (const stop of ['loading','padding','frame','previews']) {
      const events = []
      function record(name) {
        events.push(name)
        if (name===stop) v.destroy()
      }
      const v = createViewer(document.querySelector('main'),{
        importers:[{extensions:['local'],async load() { record('import'); return bytes }}],
        onChange:state=>record(state.destroyed ? 'destroyed' : state.loading ? 'loading' : 'loaded'),
        padding() { record('padding'); return {left:0,top:0,right:0,bottom:0} },
        onFrame:()=>record('frame'),
        mapPreviews:()=>record('previews'),
      })
      const status = await v.load(bytes,{format:'local'}).then(()=>'loaded',error=>error.name)
      await new Promise(requestAnimationFrame)
      results.push([status,...events])
    }
    return results
  },plain)
  expect(result).toEqual([
    ['AbortError','loading','destroyed'],
    ['AbortError','loading','import','padding','destroyed'],
    ['AbortError','loading','import','padding','frame','destroyed'],
    ['AbortError','loading','import','padding','frame','previews','destroyed'],
  ])
})

test('synchronous teardown during focus and mode changes is final',async ({page})=>{
  await page.goto('/frame.html')
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  const rows=await page.evaluate(async encoded=>{
    const {createViewer}=await import('./viewer.js')
    const host=document.querySelector('main')
    const rows=[]
    for (const stop of ['press','button','inspect']) {
      let terminal=0, captures=0
      const v=createViewer(host,{onChange:state=>{ if (state.destroyed) terminal++ }})
      await v.load(Uint8Array.from(atob(encoded),c=>c.charCodeAt(0)).buffer)
      const canvas=v.canvas
      const close=()=>v.destroy()
      if (stop==='press') {
        canvas.setPointerCapture=()=>{ captures++ }
        canvas.addEventListener('focus',close,{once:true})
        canvas.dispatchEvent(new PointerEvent('pointerdown',{pointerId:1,buttons:1}))
      } else if (stop==='button') {
        const button=host.querySelector('[data-mode=solid]')
        button.addEventListener('focus',close,{once:true})
        button.click()
      } else {
        canvas.addEventListener('kfinspectchange',close,{once:true})
        v.setMode('solid')
      }
      rows.push([terminal,captures,canvas.hasAttribute('data-dragging'),canvas.isConnected])
    }
    return rows
  },plain)
  expect(errors).toEqual([])
  expect(rows).toEqual(Array(3).fill([1,0,false,false]))
})

test('a failed first GPU draw leaves the old scene active and a retry is clean', async ({page}) => {
  await sandbox(page)
  await load(page,panel({maps:false}))
  const result = await page.evaluate(async data => {
    const previous = viewer.model
    const desired = await readMode('solid')
    const before = viewer.camera
    const get = gl.getError.bind(gl)
    const draw = gl.drawElements.bind(gl)
    const check = gl.getProgramParameter.bind(gl)
    let fail = false, rejectLink = true
    // Simulate a driver reporting link failure without generating invalid
    // shader source. Restore the driver before retrying the very same asset.
    gl.getProgramParameter = (program,pname) => {
      if (pname === gl.LINK_STATUS && rejectLink) {
        rejectLink = false
        return false
      }
      return check(program,pname)
    }
    const attempt = async () => {
      const code = await viewer.load(unpack(data)).then(()=>null,e=>e.code)
      const mode = viewer.mode, same = previous === viewer.model, camera = viewer.camera
      const pixel = await readMode('solid')
      return {code,mode,same,camera,pixel}
    }
    const link = await attempt()
    gl.getProgramParameter = check
    gl.drawElements = (...args) => {
      draw(...args)
      if (!gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING)) {
        gl.drawElements = draw
        fail = true
      }
    }
    gl.getError = () => {
      if (!fail) return get()
      fail = false
      return gl.OUT_OF_MEMORY
    }
    const memory = await attempt()
    gl.getError = get
    gl.drawElements = draw
    const retry = await viewer.load(unpack(data))
    return {link,memory,before,desired,ok:retry === viewer.model && retry !== previous,error:get()}
  },textured)
  for (const [attempt,code] of [[result.link,'shader'],[result.memory,'memory']]) {
    expect(attempt).toEqual({mode:'solid',same:true,camera:result.before,pixel:result.desired,code})
  }
  expect(result.ok).toBe(true)
  expect(result.error).toBe(0)
})

test('failed loads retain the previous model and mode without leaking a resource URI', async ({page}) => {
  const requests = [], log = []
  page.on('request', req => requests.push(req.url()))
  page.on('console', m => log.push(m.text()))
  await sandbox(page)
  await load(page,panel())
  const bad = [
    panel({ edit(j) { j.images[0].uri='https://invalid.example/blocked?marker=private-test' } }),
    panel({ edit(j) { j.extensionsRequired=['KHR_draco_mesh_compression'] } }),
    panel({ edit(j,_p,w) {
      const bytes = w.blocks[j.images[0].bufferView]
      bytes.writeUInt32BE(0x7fffffff,16)
    } }),
    panel({ edit(j,_p,w) { w.blocks[j.images[0].bufferView].fill(0,32) } }),
    Buffer.from('not a model'),
  ]
  const outcome = await page.evaluate(async inputs => {
    const before = viewer.model
    viewer.setMode('roughness')
    const codes = []
    for (const input of inputs) {
      try { await viewer.load(unpack(input)) } catch (e) { codes.push(e.code) }
    }
    return { codes, same:viewer.model===before, mode:viewer.mode, pixel:await readMode(viewer.mode) }
  },bad.map(b=>b.toString('base64')))
  expect(outcome.codes).toEqual(['external','codec','limit','image','format'])
  expect(outcome.same).toBe(true)
  expect(outcome.mode).toBe('roughness')
  expect(outcome.pixel[0]).toBe(64)
  expect([...log,...requests,await page.locator('body').innerText()].join(' ')).not.toMatch(/private-test|invalid\.example/)
  await expect(page.getByRole('alert')).toBeVisible()
})

test('two viewers are independent, and a caller-owned canvas can be mounted again', async ({page}) => {
  await sandbox(page)
  const result = await page.evaluate(async encoded => {
    await viewer.load(unpack(encoded))
    const canvas = document.createElement('canvas')
    document.body.append(canvas)
    const first = api.createCore(canvas)
    await first.load(unpack(encoded))
    first.rotate(40,30)
    first.setMode('normal')
    const original = viewer.camera
    first.destroy()
    await frame()
    const next = api.createCore(canvas)
    await next.load(unpack(encoded))
    const result = [original.yaw,viewer.mode,next.frames,canvas.getContext('webgl2').isContextLost()]
    next.destroy()
    canvas.remove()
    return result
  },textured)
  expect(result).toEqual([0,'textured',1,false])
})

test('WebGL context restore keeps the original camera and inspection mode', async ({ page }) => {
  await sandbox(page)
  await page.evaluate(()=>{
    viewer.destroy()
    window.maps=[]
    viewer=api.createViewer(document.querySelector('main'),{controls:false,
      onFrame:b=>{ window.projected=b.pivot },
      mapPreviews:(_,tiles,sources)=>maps.push(sources.get('roughness'))})
    window.gl=viewer.canvas.getContext('webgl2')
  })
  await load(page,panel())
  const before=await page.evaluate(async () => {
    viewer.setMode('roughness')
    viewer.rotate(18,6)
    viewer.setCenter([.3,-.25,.25])
    viewer.rotate(-12,5)
    await frame()
    window.loss = gl.getExtension('WEBGL_lose_context')
    loss.loseContext()
    return projected
  })
  await expect.poll(()=>page.evaluate(()=>viewer.error?.code)).toBe('lost')
  expect(await page.evaluate(()=>maps[0].at(0))).toBeUndefined()
  await page.evaluate(()=>loss.restoreContext())
  await expect.poll(()=>page.evaluate(()=>!viewer.error && !viewer.loading && viewer.mode==='roughness')).toBe(true)
  expect(await page.evaluate(()=>!maps[0].at(0) && maps[1].at(0).width)).toBe(4)
  expect(await page.evaluate(()=>viewer.camera.yaw)).toBe(6)
  expect(await page.evaluate(()=>viewer.centerPoint)).toEqual([.3,-.25,.25])
  expect(await page.evaluate(()=>projected)).toEqual(before)
  expect((await page.evaluate(()=>readMode('roughness')))[0]).toBe(64)
})

test('optional render targets can fail without losing the model or poisoning later loads',async ({page})=>{
  await sandbox(page)
  const result = await page.evaluate(async encoded=>{
    const error = gl.getError.bind(gl), image = gl.texImage2D.bind(gl)
    const storage = gl.texStorage2D.bind(gl)
    const counters = [0,0,0]
    let failed = false
    gl.texImage3D = () => { failed=true; counters[0]++ }
    // Fail allocation of the 24-bit depth attachment used by the PCF maps.
    gl.texStorage2D = (...args) => {
      if (args[2] !== gl.DEPTH_COMPONENT24) return storage(...args)
      failed=true
      counters[1]++
    }
    gl.texImage2D = (...args) => {
      if (args[2] !== gl.DEPTH_COMPONENT24) return image(...args)
      failed=true
      counters[2]++
    }
    gl.getError = () => {
      if (!failed) return error()
      failed=false
      return gl.OUT_OF_MEMORY
    }
    const source = unpack(encoded)
    await viewer.load(source)
    const lit = await readMode('textured')
    const clay = await readMode('solid')
    const replacement = await viewer.load(source)
    const final = await readMode('textured')
    viewer.destroy()
    return {lit,clay,final,profile:replacement.profile,counters,warnings:replacement.warnings}
  },plain)
  expect(result.counters[0]).toBe(0)
  expect(result.counters[1] + result.counters[2]).toBeGreaterThanOrEqual(1)
  expect(result.warnings).toContain('Shadow comparison failed on this device. Rendering without shadows.')
  expect(result.lit[0]).toBeGreaterThan(10)
  expect(result.clay[0]).toBeGreaterThan(100)
  expect(result.profile).toBe('object')
  expect(result.lit).toEqual(result.final)
})

test('wireframe allocation failure cannot reuse an incomplete edge buffer on retry',async ({page})=>{
  await sandbox(page)
  const outcome=await page.evaluate(async encoded=>{
    const bytes=unpack(encoded)
    await viewer.load(bytes)
    const upload=gl.bufferData.bind(gl),error=gl.getError.bind(gl)
    let failed=false
    gl.bufferData=()=>{failed=true}
    gl.getError=()=>{
      if (!failed) return error()
      failed=false
      return gl.OUT_OF_MEMORY
    }
    viewer.setMode('wireframe')
    await frame()
    const first=[viewer.mode,viewer.error?.code]
    gl.bufferData=upload
    gl.getError=error
    viewer.setMode('wireframe')
    await frame()
    const again=[viewer.mode,viewer.error?.code]
    await viewer.load(bytes)
    viewer.setMode('wireframe')
    await frame()
    return {first,again,last:viewer.mode,error:gl.getError()}
  },plain)
  expect(outcome).toEqual({first:['solid','memory'],again:['solid','memory'],last:'wireframe',error:0})
})

for (const basic of [true,false]) test(basic
  ? 'a broken shadow comparator falls back to sampling depth on every replacement'
  : 'a complete depth framebuffer that always samples dark disables only shadows', async ({page})=>{
  await sandbox(page)
  const result=await page.evaluate(async ({data,basic})=>{
    const read=gl.readPixels.bind(gl)
    const source=gl.shaderSource.bind(gl)
    const shaders=[]
    gl.shaderSource=(shader,code)=>{
      if (code.includes('spotShadowMap[')) shaders.push(code)
      source(shader,code)
    }
    let probes=0
    gl.readPixels=(x,y,w,h,format,type,out,...rest)=>{
      read(x,y,w,h,format,type,out,...rest)
      if (w===1 && h===1 && gl.getParameter(gl.READ_FRAMEBUFFER_BINDING)) {
        probes++
        if (!basic || probes===1) out[0]=0
      }
    }
    const model=await viewer.load(unpack(data))
    const color=await readMode('textured')
    const again=await viewer.load(unpack(data))
    return {warnings:model.warnings,again:again.warnings,color,probes,gl:gl.getError(),
      basic:shaders.some(s=>s.includes('#define SHADOWMAP_TYPE_BASIC')),
      ternary:shaders.some(s=>/\?\s*getShadow\(\s*spotShadowMap/.test(s))}
  },{data:plain,basic})
  expect(result.probes).toBe(2)
  expect(result.color[0]).toBeGreaterThan(10)
  expect(result.gl).toBe(0)
  expect(result.ternary).toBe(false)
  if (basic) expect(result.basic).toBe(true)
  expect(result.again).toEqual(result.warnings)
  expect(result.warnings).toContain(basic
    ? 'Filtered shadow comparison failed on this device. Using basic shadows.'
    : 'Shadow comparison failed on this device. Rendering without shadows.')
})
