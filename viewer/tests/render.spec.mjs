// SPDX-License-Identifier: Apache-2.0
import { test, expect } from '@playwright/test'
import { panel, inactiveTargets, outlier, rigged, shell, split } from './fixture.mjs'
import { sandbox, load, similar } from './browser.mjs'
import { png } from '../model/pack.mjs'

test.beforeEach(async ({ page }) => { await sandbox(page) })

test('PNG RGB survives alpha zero and low alpha in packed data maps', async ({page}) => {
  for (const alpha of [0,1,3,50,127,161,200,254,255]) {
    await load(page,panel({pixel:()=>[17,64,224,alpha]}))
    const [color,rough,spec] = await page.evaluate(async () =>
      [await readMode('baseColor'),await readMode('roughness'),await readMode('specular')])
    similar(color,[17,64,224,255])
    similar(rough,[64,64,64,255])
    similar(spec,[alpha,alpha,alpha,255])
  }
})

test('GPU output uses raw channels, sRGB, specular alpha, and tangent-free normals', async ({ page }) => {
  const info = await load(page,panel())
  expect(info.modes).toContain('specularColor')
  const result = await page.evaluate(async () => {
    const samples = {}
    for (const mode of viewer.model.modes) samples[mode] = await readMode(mode)
    viewer.rotate(33, -14)
    samples.moved = await readMode('normal')
    return samples
  })
  similar(result.baseColor,[17,64,224,255])
  similar(result.normalRGB,[128,200,232,255])
  similar(result.normal,[128,55,232,255],2)
  similar(result.moved,result.normal,2)
  similar(result.roughness,[64,64,64,255])
  similar(result.metallic,[224,224,224,255])
  similar(result.specular,[161,161,161,255])
  similar(result.specularColor,[17,64,224,255])
  expect(result.textured).not.toEqual(result.baseColor)
  expect(result.textured).not.toEqual(result.solid)
})

test('unlit vertex color and camera-space normals work without textures',async ({page})=>{
  for (const width of [3,4]) {
    const model = panel({maps:false,edit(j,p,w) {
      p.material = 0
      j.materials = [{pbrMetallicRoughness:{baseColorFactor:[1,.5,.5,1]}}]
      const color = [1,.5,0,1].slice(0,width)
      p.attributes.COLOR_0 = w.accessor(new Float32Array(Array(4).fill(color).flat()),'VEC'+width)
    }})
    await load(page,model)
    const samples = await page.evaluate(async () => {
      viewer.setDirection('front')
      const color = await readMode('unlit')
      const normals = await readMode('normals')
      viewer.rotate(32,0)
      const side = await readMode('normals')
      viewer.setLighting({exposure:-3,key:{intensity:0}})
      return {color,normals,side,again:await readMode('unlit')}
    })
    similar(samples.color,[255,137,0,255],2)
    similar(samples.normals,[128,128,255,255],2)
    expect(Math.abs(samples.normals[0]-samples.side[0])).toBeGreaterThan(35)
    expect(samples.again).toEqual(samples.color)
  }
})

test('authored tangent handedness wins in portraits and explicit up/down also work without tangents',async({page})=>{
  for (const sign of [-1,1,0]) {
    const bytes=panel({edit(j,p,w) {
      if (sign) p.attributes.TANGENT=w.accessor(new Float32Array(Array(4).fill([1,0,0,sign]).flat()),'VEC4')
    }})
    const data=await page.evaluate(async src=>{
      const options={view:{yaw:0},primitives:[{mesh:0,primitive:0,surface:'skin'}]}
      const colors={}
      for (const normalY of ['auto','up','down']) {
        await viewer.load(unpack(src),{...options,normalY})
        colors[normalY]=(await readMode('normal'))[1]
        colors.raw=await readMode('normalRGB')
      }
      try { await viewer.load(unpack(src),{normalY:'other'}) } catch(e) { colors.error=e.code }
      return colors
    },bytes.toString('base64'))
    expect(data.error).toBe('input')
    similar(data.raw,[128,200,232,255])
    expect(Math.abs(data.up-(sign===1?200:55))).toBeLessThan(3)
    expect(data.up+data.down).toBeCloseTo(255,0)
    expect(data.auto).toBe(sign ? data.up : data.down)
  }
})

test('UV1 overrides UV0 and independent KHR_texture_transform affects the correct slot', async ({ page }) => {
  await load(page,panel({
    pixel: x => x < 2 ? [64,100,30,50] : [223,170,210,246],
    edit(j,p,w) {
      p.attributes.TEXCOORD_1 = w.accessor(new Float32Array(8).fill(.25),'VEC2')
      j.samplers = [{ minFilter:9728, magFilter:9728, wrapS:33071 }]
      j.textures[0].sampler = 0
      const mat = j.materials[0]
      mat.pbrMetallicRoughness.baseColorTexture.extensions = { KHR_texture_transform:{ texCoord:1 } }
      mat.extensions.KHR_materials_specular.specularTexture = { index:0, texCoord:1,
        extensions:{ KHR_texture_transform:{ offset:[.5,0] } } }
    },
  }))
  const [color, rough, spec] = await page.evaluate(async () => [
    await readMode('baseColor',.65), await readMode('roughness',.65), await readMode('specular',.35),
  ])
  similar(color,[64,100,30,255])
  similar(rough,[170,170,170,255])
  similar(spec,[246,246,246,255])
})

test('different materials keep their own maps, partial maps leave neutral surfaces', async ({ page }) => {
  const info = await load(page,split())
  expect(info.partial).toContain('specular')
  expect(info.partial).not.toContain('baseColor')
  const result = await page.evaluate(async () => [
    await readMode('baseColor',.35), await readMode('baseColor',.65),
    await readMode('roughness',.35), await readMode('roughness',.65),
  ])
  similar(result[0],[17,64,224,255])
  similar(result[1],[244,98,9,255])
  similar(result[2],[64,64,64,255])
  similar(result[3],[109,116,124,255],2)
})

test('BLEND layer stays transparent in inspections, MASK cuts holes in every mode', async ({ page }) => {
  await load(page,shell())
  const [color,rough,solid] = await page.evaluate(async () =>
    [await readMode('baseColor'),await readMode('roughness'),await readMode('solid')])
  similar(color,[23,68,217,255],3)
  similar(rough,[67,68,68,255],2)
  expect(solid[0]).toBeGreaterThan(140)
  await load(page,panel({ edit(j) {
    j.materials[0].alphaMode = 'MASK'
    j.materials[0].alphaCutoff = .8
  } }))
  const alpha = await page.evaluate(async () => {
    const values = []
    for (const mode of viewer.model.modes) values.push((await readMode(mode))[3])
    return values
  })
  expect(alpha.every(x => x === 0)).toBe(true)
})

test('mirrored skins, inactive morphs, default material and indexed outliers are visible', async ({ page }) => {
  for (const file of [rigged(),rigged({ explicit:false }),panel({ maps:false }),inactiveTargets(),outlier()]) {
    const info = await load(page,file)
    expect(info.modes).toEqual(['textured','solid','wireframe','unlit','normals'])
    expect((await page.evaluate(() => readMode('solid',.6,.35)))[3]).toBe(255)
    await expect(page.locator('[data-action=maps]')).toBeHidden()
  }
  await load(page,panel({ edit(j) { j.materials[0].pbrMetallicRoughness.metallicFactor=0 } }))
  await expect(page.locator('[data-mode=metallic]')).toBeHidden()
})

test('unlit base, emission, occlusion and sampling survive shared images', async ({ page }) => {
  await load(page,panel({ edit(j,_p,w) {
    const m = j.materials[0]
    m.pbrMetallicRoughness.baseColorFactor = [1,1,1,1]
    m.extensions = { KHR_materials_unlit:{} }
    m.occlusionTexture = { index:0 }
    m.emissiveTexture = { index:w.texture(png(4,4,()=>[27,126,242,255])) }
  } }))
  const [unlit,ao,emissive] = await page.evaluate(async () =>
    [await readMode('textured'), await readMode('occlusion'), await readMode('emissive')])
  similar(unlit,[17,64,224,255])
  similar(ao,[17,17,17,255])
  similar(emissive,[27,126,242,255])
})

test('axis-aligned cards face the camera by default, explicit angles still win', async ({page}) => {
  const q = Math.SQRT1_2
  for (const rotation of [[q,0,0,q],[-q,0,0,q],[0,-q,0,q],[0,q,0,q],[0,1,0,0]]) {
    await load(page,panel({ edit(j) { j.nodes[0].rotation = rotation } }))
    similar(await page.evaluate(()=>readMode('baseColor')),[17,64,224,255])
  }
  const manual = await page.evaluate(async base64 => {
    await viewer.load(unpack(base64),{view:{ yaw:0 }})
    return viewer.camera
  },panel({ edit(j) { j.nodes[0].rotation = [q,0,0,q] } }).toString('base64'))
  expect(manual.yaw).toBe(0)
  expect(manual.pitch).toBe(0)
})

test('ordinary objects get unfilled, neutral Mesh strokes at a stable resolution', async ({ page }) => {
  const data = await page.request.get('/orbit-35.glb')
  const encoded = (await data.body()).toString('base64')
  const out = await page.evaluate(async base64 => {
    const input = unpack(base64)
    const results = []
    for (const options of [{},{ pixelRatio:1 }]) {
      viewer.destroy()
      window.viewer = api.createViewer(document.querySelector('main'),options)
      window.gl = viewer.canvas.getContext('webgl2')
      await viewer.load(input,{ view:{yaw:-27,pitch:17} })
      const before = gl.drawingBufferWidth
      const raw = new Uint8Array(gl.drawingBufferWidth*gl.drawingBufferHeight*4)
      await readMode('solid')
      gl.readPixels(0,0,gl.drawingBufferWidth,gl.drawingBufferHeight,gl.RGBA,gl.UNSIGNED_BYTE,raw)
      let clay=0
      for (let i=3;i<raw.length;i+=4) if (raw[i]>128) clay++
      await readMode('wireframe')
      gl.readPixels(0,0,gl.drawingBufferWidth,gl.drawingBufferHeight,gl.RGBA,gl.UNSIGNED_BYTE,raw)
      let visible=0, gray=0
      for(let i=0;i<raw.length;i+=4) if(raw[i+3]>128) {
        visible++
        if (raw[i]===raw[i+1] && raw[i]===raw[i+2] && raw[i]>.66*raw[i+3]) gray++
      }
      const width = gl.drawingBufferWidth
      await readMode('textured')
      results.push({before,width,after:gl.drawingBufferWidth,gray:gray/visible,coverage:visible/clay})
    }
    return results
  }, encoded)
  for (const m of out) {
    expect(m.width).toBe(640)
    expect(m.after).toBe(m.before)
    expect(m.gray).toBeGreaterThan(.99)
    expect(m.coverage).toBeGreaterThan(.04)
    expect(m.coverage).toBeLessThan(.7)
  }
})

test('ordinary Clay keeps the authored relief and ignores albedo', async ({page}) => {
  const pixel = async edit => {
    await load(page,panel({edit}))
    return page.evaluate(()=>readMode('solid'))
  }
  const flat = await pixel(j=>{ delete j.materials[0].normalTexture })
  const relief = await pixel()
  const recolored = await pixel(j=>{ j.materials[0].pbrMetallicRoughness.baseColorFactor=[1,0,0,1] })
  expect(Math.abs(flat[0]-relief[0])).toBeGreaterThan(8)
  expect(relief).toEqual(recolored)
  expect(relief[0]).toBe(relief[1])
  expect(relief[0]).toBe(relief[2])
})

test('a masked foreground occludes only covered Mesh strokes and keeps AA on the opaque part', async ({page})=>{
  const plate = visible => panel({edit(j,p,w) {
    const material = j.materials.push({alphaMode:'MASK',alphaCutoff:.5,
      pbrMetallicRoughness:{baseColorFactor:[1,1,1,visible?1:0]}})-1
    const POSITION=w.accessor(new Float32Array([-.8,-.8,.1,.8,-.8,.1,.8,.8,.1,-.8,.8,.1]),
      'VEC3',{min:[-.8,-.8,.1],max:[.8,.8,.1]})
    j.meshes[0].primitives.push({...p,material,attributes:{...p.attributes,POSITION}})
  }}).toString('base64')
  const result=await page.evaluate(async plates=>{
    let strokes=0
    const draw=gl.drawElementsInstanced.bind(gl)
    gl.drawElementsInstanced=(...args)=>{strokes++;draw(...args)}
    const coverage=[]
    for (const data of plates) {
      // Only the rear plate has a diagonal through the center.
      await viewer.load(unpack(data),{primitives:[
        {mesh:0,primitive:0,quadPairs:new Uint32Array()},
        {mesh:0,primitive:1,quadPairs:new Uint32Array([0,1])},
      ]})
      await readMode('wireframe')
      const pixels=new Uint8Array(100*100*4)
      gl.readPixels(gl.drawingBufferWidth/2-50,gl.drawingBufferHeight/2-50,100,100,gl.RGBA,gl.UNSIGNED_BYTE,pixels)
      coverage.push(pixels.filter((v,i)=>i%4===3 && v>48).length)
    }
    return {coverage,strokes,error:gl.getError()}
  },[plate(true),plate(false)])
  expect(result.error).toBe(0)
  expect(result.strokes).toBeGreaterThanOrEqual(2)
  expect(result.coverage[0]).toBe(0)
  expect(result.coverage[1]).toBeGreaterThan(40)
})
