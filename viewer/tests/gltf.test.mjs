// SPDX-License-Identifier: Apache-2.0
import test from 'node:test'
import { strict as assert } from 'node:assert'
import { readFile } from 'node:fs/promises'
import { build } from 'esbuild'
import validator from 'gltf-validator'
import { deflateSync } from 'node:zlib'
import { png, pngChunk } from '../model/pack.mjs'
import { panel, outlier, rigged, shell, split, inactiveTargets } from './fixture.mjs'

// Test the exact loader sources without adding a second TypeScript runtime.
const entry = await build({
  stdin: { contents: `
    export * from './src/gltf.ts'
    export * from './src/scene.ts'
    export * from './src/profile.ts'
    export * from './src/geometry.ts'
    export * from './src/images.ts'
    export * from './src/png.ts'
    export * from './src/camera.ts'
  `, resolveDir: process.cwd() },
  bundle: true, platform: 'node', format: 'esm', write: false,
})
const { parseGLB, scene, classify, edges, imageSource, straightPNG, Camera } =
  await import('data:text/javascript;base64,' + Buffer.from(entry.outputFiles[0].contents).toString('base64'))
const parse = bytes => parseGLB(new Uint8Array(bytes).buffer)
const inspect = bytes => scene(parse(bytes))

test('Khronos validator accepts all authored assets and skin variations', async () => {
  const model = await readFile('dist/orbit-35.glb')
  for (const input of [model, panel(), outlier(), rigged(), rigged({ explicit:false }),
    shell(), split(), inactiveTargets()]) {
    const report = await validator.validateBytes(input)
    assert.equal(report.issues.numErrors, 0, JSON.stringify(report.issues))
    const unexpected = report.issues.messages.filter(m => m.severity === 1 &&
      m.code !== 'MESH_PRIMITIVE_GENERATED_TANGENT_SPACE')
    assert.deepEqual(unexpected, [])
  }
  const s = inspect(model)
  assert.ok(s.triangles > 10000)
  assert.equal(s.draws.length, 4)
  assert.ok(s.modes.includes('specular'))
  assert.ok(s.modes.includes('normalRGB'))
})

test('no material, no active maps, optional features and defaults', () => {
  const basic = ['textured','solid','wireframe','unlit','normals']
  assert.deepEqual(inspect(panel({ maps:false })).modes, basic)
  const inactive = panel({ edit(j,p) {
    j.meshes.push({ primitives:[{ ...p }] })
    delete p.material
    j.nodes.push({ mesh:1 })
    j.scenes.push({ nodes:[1] })
  } })
  assert.deepEqual(inspect(inactive).modes, basic)
  const factors = panel({ maps:false, edit(j,p) {
    p.material = 0
    j.materials = [{ extensions: { KHR_materials_specular: { specularFactor:.6 } } }]
    j.extensionsUsed = ['KHR_materials_specular', 'VENDOR_extra']
  } })
  assert.deepEqual(inspect(factors).modes, basic)
  assert.equal(inspect(factors).warnings.length, 1)
  assert.equal(inspect(panel({ edit(j) {
    j.materials[0].pbrMetallicRoughness.metallicFactor = 0
  } })).modes.includes('metallic'),false)
})

test('material binding preserves UV sets, transforms, sampling and color spaces', () => {
  const glb = panel({ edit(j,p) {
    p.attributes.TEXCOORD_1 = p.attributes.TEXCOORD_0
    j.samplers = [{ minFilter:9728, magFilter:9728, wrapS:33071 }]
    j.textures[0].sampler = 0
    j.materials[0].pbrMetallicRoughness.baseColorTexture.extensions = {
      KHR_texture_transform: { texCoord:1, offset:[.25,.5], scale:[.5,.75], rotation:Math.PI/2 },
    }
  } })
  const [base,normal,rough,spec,specColor] = inspect(glb).draws[0].material.slots
  assert.equal(base.uv,1)
  assert.equal(base.wrapS,33071)
  assert.equal(base.minFilter,9728)
  assert.equal(base.matrix[1],.5)
  assert.equal(base.matrix[3],-.75)
  assert.equal(base.matrix[6],.25)
  assert.equal(normal.uv,0)
  assert.equal(rough.textureKey,spec.textureKey)
  assert.equal(base.textureKey,specColor.textureKey)
  assert.notEqual(base.textureKey,rough.textureKey)
})

test('active scene loads sparse, normalized and interleaved geometry with node instances', () => {
  const data = panel({ maps:false, edit(j,p,w) {
    const a = j.accessors[p.attributes.POSITION]
    a.bufferView = w.view(new Float32Array([-1,-1,0,42, 1,-1,0,42, 1,1,0,42, -1,1,0,42]))
    j.bufferViews[a.bufferView].byteStride = 16
    a.sparse = { count:1,
      indices:{ bufferView:w.view(new Uint8Array([2])), componentType:5121 },
      values:{ bufferView:w.view(new Float32Array([2,2,0])) } }
    p.attributes.COLOR_0 = w.accessor(new Uint8Array(16).fill(128), 'VEC4', { normalized:true })
    const TRANSLATION = w.accessor(new Float32Array([-2,0,0,2,0,0]), 'VEC3')
    j.nodes[0].extensions = { EXT_mesh_gpu_instancing:{ attributes:{ TRANSLATION } } }
  } })
  const s=inspect(data)
  assert.equal(s.triangles,4)
  assert.equal(s.draws[0].mesh, s.draws[1].mesh)
  assert.deepEqual([...s.draws[0].mesh.points].slice(6,9),[2,2,0])
  assert.ok(Math.abs(s.draws[0].mesh.attributes[5][0]-128/255)<1e-6)
  assert.ok(s.draws[1].center[0]>s.draws[0].center[0])
})

test('initial pose respects morph weights, skinning, mirrored joints and extra inverse binds', () => {
  assert.deepEqual(inspect(inactiveTargets()).draws[0].mesh.min,[-1,-1,0])
  const file = parse(inactiveTargets())
  file.json.nodes[0].weights = new Array(51).fill(0)
  file.json.nodes[0].weights[2] = .125
  assert.deepEqual(scene(file).draws[0].mesh.min,[11.5,11.5,12.5])
  for (const explicit of [true,false]) {
    const d = inspect(rigged({ explicit })).draws[0]
    assert.equal(d.mirrored,true)
    assert.equal(d.mesh.points[0],1)
  }
  const also = parse(rigged({ mirrored:false }))
  also.json.nodes[1].translation = [5,0,0]
  assert.equal(scene(also).draws[0].mesh.points[0],4)
})

test('camera ignores unreferenced vertices and frames asymmetric scenes', () => {
  const s = inspect(outlier())
  const c = new Camera(s)
  assert.equal(s.draws[0].mesh.max[0],1)
  const { bounds } = c.matrices(800,500,{ left:10, right:10, top:20, bottom:20 })
  assert.ok(Math.abs(bounds.width-460)<.01)
  assert.equal(bounds.x,400)
  assert.equal(bounds.y,250)
})

test('wire indices for list, strip and fan and modes for points and lines', () => {
  const data = { triangles:2 }
  assert.deepEqual([...edges({ ...data,mode:5 })],[0,1,1,2,2,0,1,2,2,3,3,1])
  assert.deepEqual([...edges({ ...data,mode:6 })],[0,1,1,2,2,0,0,2,2,3,3,0])
  assert.deepEqual([...edges({ ...data,mode:4,indices:new Uint32Array([2,1,0,2,3,1]) })],
    [2,1,1,0,0,2,2,3,3,1,1,2])
  for (const mode of [0,1,2,3]) {
    const s=inspect(panel({ maps:false, edit(_j,p) { p.mode = mode } }))
    assert.ok(!s.modes.includes('wireframe'))
  }
})

test('reject malformed GLB, unsafe references, required codecs and bad ranges before rendering', () => {
  const bad = [
    ['external', j=>{ j.images[0].uri='https://invalid.example/blocked.png' }],
    ['external', j=>{ j.buffers[0].uri='file:///invalid' }],
    ['external', j=>{ j.images[0].uri='data:image/png;base64,AA==' }],
    ['extension', j=>{ j.extensionsRequired=['VENDOR_missing'] }],
    ...['KHR_draco_mesh_compression','EXT_meshopt_compression','KHR_texture_basisu']
      .map(ext=>['codec', j=>{ j.extensionsRequired=[ext] }]),
    ['format', j=>{ j.asset.minVersion='2.1' }],
    ['damaged', j=>{ j.bufferViews[0].byteOffset=4294967296 }],
    ['damaged', j=>{ j.nodes[0].children=[0] }],
    ['damaged', j=>{ j.nodes[0].mesh=-1 }],
    ['damaged', j=>{ j.accessors[0].byteOffset=1 }],
    ['damaged', j=>{ j.accessors[0].count=4.5 }],
    ['damaged', j=>{ j.bufferViews[0].byteStride=8 }],
    ['damaged', (j,p,w)=>{ p.indices=w.accessor(new Uint16Array([0,1,4]),'SCALAR',{},true) }],
    ['limit', j=>{ j.nodes=Array.from({length:98},(_,i)=>i===97 ? {mesh:0} : {children:[i+1]}) }],
    ['limit', (j,p)=>{ j.nodes[0].scale=[0,0,0]; j.meshes[0].primitives=Array(4097).fill(p) }],
    ['uv', j=>{ j.materials[0].normalTexture.texCoord=2 }],
  ]
  for (const [code,edit] of bad) assert.throws(()=>inspect(panel({ edit })),{ code })
  assert.throws(()=>parse(Buffer.alloc(100)),{ code:'format' })
  assert.throws(()=>parse(panel().subarray(0,-4)),{ code:'damaged' })
  const truncated = panel()
  truncated.writeUInt32LE(0xfffffff0,12)
  assert.throws(()=>parse(truncated),{ code:'damaged' })
})

test('image dimensions and signatures are checked before decode', () => {
  const data = parse(panel())
  assert.equal(imageSource(data,0,4096).width,4)
  const base = data.json.bufferViews[data.json.images[0].bufferView].byteOffset
  const dv = new DataView(data.bin.buffer,data.bin.byteOffset)
  dv.setUint32(base+16,32768)
  assert.throws(()=>imageSource(data,0,8192),{ code:'limit' })
  dv.setUint32(base,1)
  assert.throws(()=>imageSource(data,0,8192),{ code:'image' })
})

test('straight-alpha PNG fallback reverses all scanline filters and enforces the pixel budget', async () => {
  for (const channels of [2,4]) {
    const width = 7, height = 5
    const header = png(width,height,()=>Array(channels).fill(0),channels).subarray(0,33)
    const makePNG = scanlines => {
      const bytes = deflateSync(scanlines)
      return Buffer.concat([header,pngChunk('IDAT',bytes.subarray(0,4)),pngChunk('IDAT',bytes.subarray(4)),
        pngChunk('IEND',Buffer.alloc(0))])
    }
    const rows = Array.from({ length:height },(_,y)=>Array.from(
      { length:width*channels },(_,x)=>(x*137 + y*59 + x*y*17) % 256))
    const encoded = []
    const expected = []
    for (const [y,row] of rows.entries()) {
      encoded.push(y)
      for (const [x,v] of row.entries()) {
        const a = row[x-channels] ?? 0, b = rows[y-1]?.[x] ?? 0, c = rows[y-1]?.[x-channels] ?? 0
        const distance = n => Math.abs(a+b-c-n)
        const closest = [a,b,c].sort((u,v)=>distance(u)-distance(v))[0]
        encoded.push((v - [0,a,b,Math.floor((a+b)/2),closest][y]) & 255)
        if (channels===2 && x%2===0) expected.push(v,v)
        expected.push(v)
      }
    }
    const decode = (values,signal=new AbortController().signal) =>
      straightPNG(makePNG(Buffer.from(values)),width,height,signal)
    assert.deepEqual([...(await decode(encoded)).pixels],expected)
    await assert.rejects(decode(encoded.slice(0,-1)),{ code:'image' })
    await assert.rejects(decode([...encoded,0]),{ code:'image' })
    await assert.rejects(decode([5,...encoded.slice(1)]),{ code:'image' })
    await assert.rejects(decode(encoded,AbortSignal.abort()),{ name:'AbortError' })
  }
})

test('auto profile uses paired spatial extents, respects hints and rejects ambiguous sets', () => {
  // Bare bounds only. No images, material names or model data.
  const part = (center,span,alpha='OPAQUE')=>({
    center,span,surface:'surface',mesh:{triangles:600},material:{alpha},
  })
  const boxes = ()=>[
    part([0,0,0],[.6,1,.68]),
    part([-.09,.18,.22],[.07,.07,.07]),
    part([.09,.18,.22],[.07,.07,.07]),
    part([.09,.18,.22],[.072,.072,.072],'BLEND'),
    part([0,.01,.21],[.2,.08,.14]),
  ]
  const set = boxes()
  assert.equal(classify(set),'portrait')
  assert.deepEqual(set.map(d=>d.surface),['skin','eye','eye','cornea','mouth'])
  assert.equal(classify(boxes().slice(0,2)),'object')
  const extra = boxes()
  extra.push(extra[1])
  assert.equal(classify(extra),'object')
  const offCenter = boxes()
  offCenter[1].center[1] = .07
  assert.equal(classify(offCenter),'object')
  const forced = boxes()
  forced[1].hint = {surface:'surface'}
  assert.equal(classify(forced),'object')
  assert.equal(classify(boxes(),'object'),'object')
  const solo = [boxes()[0]]
  assert.equal(classify(solo,'portrait'),'portrait')
  assert.equal(solo[0].surface,'surface')
})

test('every surface respects authored metal and the glTF default, with or without a packed texture', () => {
  for (const [metal,packed] of [[undefined,false],[undefined,true],[0,false],[.4,false],[1,true]]) {
    const bytes=panel({edit(json,primitive) {
      const m=json.materials[0].pbrMetallicRoughness
      m.metallicFactor=metal
      if (!packed) delete m.metallicRoughnessTexture
      json.meshes[0].primitives.push({...primitive})
    }})
    const [skin,other]=scene(parse(bytes),{primitives:[{mesh:0,primitive:0,surface:'skin'}]}).draws
    assert.equal(skin.material.surface[0],metal ?? 1)
    assert.equal(skin.material,other.material)
    assert.equal(other.material.surface[0],metal ?? 1)
  }
})
