// SPDX-License-Identifier: Apache-2.0
import test from 'node:test'
import { strict as assert } from 'node:assert'
import { build } from 'esbuild'
import { MeshoptEncoder } from 'meshoptimizer/encoder'
import { zipSync } from 'three/addons/libs/fflate.module.js'
import validator from 'gltf-validator'
import { glb, png, Writer } from '../model/pack.mjs'

const source = await build({
  stdin: { contents: "export * from './src/formats'; export { parseGLB } from './src/gltf';" +
    "export { checkPLY } from './src/formats/guard'; export { scene } from './src/formats/scene';" +
    "export { Files } from './src/formats/files'; export { Resources } from './src/formats/resources';" +
    "export { SourceInfo } from './src/formats/polygons'", resolveDir: process.cwd() },
  bundle: true, platform: 'node', format: 'esm', write: false,
})
const { formats, createFormats, parseGLB, SourceInfo, checkPLY, scene, Files, Resources } =
  await import('data:text/javascript;base64,' +
  Buffer.from(source.outputFiles[0].contents).toString('base64'))
const load = (format, value, files = [], signal = new AbortController().signal) =>
  formats.load(new Blob([value]), { format, name: 'model.' + format, files, signal })
const triangle = new Float32Array([0,0,0, 1,0,0, 0,1,0])
const bitmap = png(2, 2, () => [128,42,12,255])
const model = () => {
  const writer = new Writer()
  const position = writer.accessor(triangle, 'VEC3', { min:[0,0,0], max:[1,1,0] })
  writer.json.meshes[0].primitives.push({ attributes: { POSITION: position } })
  return writer.json
}

test('source topology sums FBX polygon records and omits partial declarations', () => {
  const info = new SourceInfo()
  info.asciiFBX('PolygonVertexIndex: *7 {\n a: 0,1,-3,\n 2,3,4,-6\n}\nPolygonVertexIndex: *5 { a: 0,1,2,3,-5 }')
  assert.deepEqual(info.extras().kfSourceTopology, { triangles:1, quads:1, ngons:1 })
  info.asciiFBX('PolygonVertexIndex: *5 { a: 0,1,2,3 }')
  assert.equal(info.extras(), undefined)
  const broken = new SourceInfo()
  broken.binaryFBX(new Uint8Array(new Int32Array([0,1,-3,3,4,5]).buffer), 6, false)
  assert.equal(broken.extras(), undefined)
  assert.throws(() => broken.binaryFBX(new Uint8Array(0), 0xffffffff, true), { code:'limit' })
})
const local = uri => {
  const json = model()
  json.buffers[0].uri = uri
  return JSON.stringify(json)
}
const validate = async data => {
  const { issues } = await validator.validateBytes(new Uint8Array(data))
  assert.equal(issues.numErrors, 0, JSON.stringify(issues.messages))
  return parseGLB(data)
}

test('repack local glTF sidecars without dropping targets, names, extras or image bytes', async () => {
  const input = model()
  input.buffers[0].uri = 'buffers/head%20model.bin'
  input.images = [{ uri:'textures/paint.png' }]
  input.meshes[0].primitives[0].targets = [{ POSITION: 0 }]
  input.meshes[0].extras = { targetNames: ['Smile'] }
  input.nodes[0].name = 'Original'
  const output = await load('gltf', JSON.stringify(input), [
    new File([triangle], 'head model.bin'), new File([bitmap], 'paint.png'),
  ])
  const { json, bin } = await validate(output)
  assert.deepEqual(json.images, [{ bufferView:1, mimeType:'image/png' }])
  assert.deepEqual(json.meshes, input.meshes)
  assert.equal(json.nodes[0].name, 'Original')
  assert.deepEqual([...bin.slice(0, triangle.byteLength)], [...new Uint8Array(triangle.buffer)])
  assert.deepEqual([...bin.slice(triangle.byteLength, triangle.byteLength + bitmap.length)], [...bitmap])
})

test('data URIs and ZIP directories resolve without a page or network', async () => {
  const bytes = Buffer.from(triangle.buffer)
  await validate(await load('gltf', local('data:application/octet-stream;base64,' + bytes.toString('base64'))))
  const archive = zipSync({
    'folder/model.gltf': Buffer.from(local('../geometry/model.bin')),
    'geometry/model.bin': bytes, 'other/model.bin': Buffer.alloc(0),
  })
  await validate(await load('zip', archive))
})

test('a display label cannot move a File or change the directory used for its companions', async () => {
  const file = new File([local('model.bin')], 'scene/head.gltf')
  const files = [new File([triangle], 'scene/model.bin'), new File([], 'elsewhere/model.bin')]
  for (const name of ['Artist: head', 'elsewhere/display.gltf']) {
    const bytes = await formats.load(file, { name, format:'gltf', files, signal:new AbortController().signal })
    await validate(bytes)
  }
})

test('only flat multi-file picks may recover a lost directory by basename', async () => {
  const source = local('textures/model.bin')
  const bytes = Buffer.from(triangle.buffer)
  await validate(await load('gltf', source, [new File([bytes], 'model.bin')]))
  await assert.rejects(load('gltf', source, [new File([bytes], 'other/model.bin')]), { code:'external' })
  for (const path of ['model.bin','other/model.bin']) {
    const archive = zipSync({ 'head.gltf':Buffer.from(source), [path]:bytes })
    await assert.rejects(load('zip', archive), { code:'external' })
  }
})

for (const name of ['EXT_meshopt_compression', 'KHR_meshopt_compression']) {
  test('decode ' + name + ' views without requiring an uncompressed fallback', async () => {
    await MeshoptEncoder.ready
    const bytes = new Uint8Array(triangle.buffer)
    const encoded = MeshoptEncoder.encodeGltfBuffer(bytes, 3, 12, 'ATTRIBUTES')
    const doc = model()
    doc.extensionsRequired = doc.extensionsUsed = [name]
    doc.buffers.unshift({ byteLength: encoded.length })
    doc.bufferViews[0].buffer = 1
    doc.bufferViews[0].extensions = { [name]: {
      buffer: 0, byteLength: encoded.length, count: 3, byteStride: 12, mode:'ATTRIBUTES',
    } }
    const { json, bin } = await validate(await load('glb', glb(doc, encoded)))
    assert.equal(json.buffers.length, 1)
    assert.equal(json.extensionsRequired, undefined)
    assert.equal(json.bufferViews[0].extensions, undefined)
    assert.deepEqual([...bytes], [...bin])
    doc.buffers[0].uri = 'mesh.bin'
    await validate(await load('gltf', JSON.stringify(doc), [new File([encoded], 'mesh.bin')]))
    doc.bufferViews[0].extensions[name].count = 0xffffffff
    await assert.rejects(load('gltf', JSON.stringify(doc), [new File([encoded], 'mesh.bin')]), { code:'damaged' })
  })
}

test('reject remote, ambiguous, missing and out-of-scope paths even with a matching basename', async () => {
  const files = [new File([triangle], 'mesh.bin')]
  for (const uri of ['https://outside.invalid/mesh.bin', '//outside.invalid/mesh.bin',
    'file:///mesh.bin', 'blob:mesh.bin', '..%2fmesh.bin', '%2fmesh.bin', 'unknown.bin']) {
    await assert.rejects(load('gltf', local(uri), files), { code:'external' })
  }
  await assert.rejects(load('gltf', local('mesh.bin'), [
    new File([triangle], 'a/mesh.bin'), new File([triangle], 'b/mesh.bin'),
  ]), { code:'external' })
  await assert.rejects(load('zip', zipSync({ '../model.gltf': Buffer.alloc(0) })), { code:'external' })
  await assert.rejects(load('zip', zipSync({ 'a.obj':Buffer.alloc(0), 'b.obj':Buffer.alloc(0) })), { code:'input' })
})

test('reject oversized declarations and canceled loads before conversion', async () => {
  await assert.rejects(load('ply', 'ply\nformat ascii 1.0\nelement vertex 5000000\nend_header\n'), { code:'limit' })
  await assert.rejects(load('fbx', 'FBXVersion: 7400\nVertices: *200000000 {'), { code:'limit' })
  await assert.rejects(load('bvh', 'HIERARCHY\nROOT Root\nMOTION\nFrames: 2000000\nFrame Time: 0.1\n'), { code:'limit' })
  await assert.rejects(load('dae', '<!DOCTYPE COLLADA><COLLADA/>'), { code:'external' })
  await assert.rejects(load('gltf', local('x'), [], AbortSignal.abort()), { name:'AbortError' })
  await assert.rejects(load('gltf', 'invalid'), { code:'damaged' })
  await assert.rejects(load('unknown', ''), { code:'format' })
})

function plyHeader(format, countType, extra = '') {
  return ['ply','format ' + format + ' 1.0','comment unit \u00b5m','element vertex 3','property float x',
    'property float y','property float z','element face 1','property list ' + countType + ' int vertex_indices',
    extra + 'end_header',''].join('\n')
}

test('PLY checks the declared records before decoding, including 32-bit list counts', () => {
  const rows = '0 0 0\n1 0 0\n0 1 0\n3 0 1 2\n'
  for (const type of ['uchar','ushort','uint','uint32','int','int32']) {
    const data = Buffer.from(plyHeader('ascii',type) + rows)
    assert.deepEqual(checkPLY(data), { vertices:3, indices:3 })
  }
  const valid = plyHeader('ascii','uint') + rows
  for (const source of [valid.replace('face 1','face 2'),valid.replace('3 0 1 2',''),
    valid.replace('3 0 1 2','4 0 1 2'),valid.replace('3 0 1 2','3 0 1 3'),
    valid.replace('3 0 1 2','-1'),valid + '3 0 1 2\n']) {
    assert.throws(() => checkPLY(Buffer.from(source)), { code:'damaged' })
  }
  assert.throws(() => checkPLY(Buffer.from(valid.replace('3 0 1 2','65536'))), { code:'limit' })
  assert.throws(() => checkPLY(Buffer.from(valid.replace('3 0 1 2','5 0 1 2 0 1'))), { code:'format' })
})

test('binary PLY validates both byte orders and skips fixed-width properties at exact byte offsets', () => {
  for (const little of [true,false]) {
    const header = plyHeader(little ? 'binary_little_endian' : 'binary_big_endian','int32')
    const bytes = Buffer.alloc(triangle.byteLength + 16)
    const view = new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength)
    triangle.forEach((v,i) => view.setFloat32(i*4,v,little))
    ;[3,0,1,2].forEach((v,i) => view.setInt32(triangle.byteLength + 4*i,v,little))
    const file = Buffer.concat([Buffer.from(little ? header : header.replaceAll('\n','\r\n')),bytes])
    const info = new SourceInfo()
    assert.deepEqual(checkPLY(file,info), { vertices:3, indices:3 })
    assert.deepEqual(info.extras().kfSourceTopology, { triangles:1, quads:0, ngons:0 })
    assert.throws(() => checkPLY(file.subarray(0,-1)), { code:'damaged' })
    assert.throws(() => checkPLY(file.subarray(0,-17)), { code:'damaged' })
  }
})

test('PLY face colors and per-corner UVs expand into triangles, not points', async t => {
  const header = plyHeader('ascii','uint32',
    'property uchar red\nproperty uchar green\nproperty uchar blue\nproperty list uchar float texcoord\n')
  const data = new TextEncoder().encode(header + '0 0 0\n1 0 0\n0 1 0\n3 0 1 2 255 0 0 6 0 0 1 0 0 1\n')
  const files = new Files(data.buffer,'colors.ply',[],new AbortController().signal)
  const resources = new Resources(files)
  t.after(() => resources.dispose())
  const mesh = await scene('ply',data,files,resources,new SourceInfo())
  t.after(() => { mesh.geometry.dispose(); mesh.material.dispose() })
  assert.equal(mesh.isMesh,true)
  assert.equal(mesh.geometry.index,null)
  for (const key of ['position','color','uv']) assert.equal(mesh.geometry.getAttribute(key).count,3)
})

// Stub codecs exercise the application contract only. These opaque payloads
// intentionally contain no bundled Draco/Basis decoder or third-party assets.
test('host Draco callback supplies typed indexed attributes and preserves names', async () => {
  const json = model()
  const payload = Buffer.from('local Draco input')
  const extension = 'KHR_draco_mesh_compression'
  json.extensionsRequired = json.extensionsUsed = [extension]
  json.buffers[0].byteLength = json.bufferViews[0].byteLength = payload.length
  delete json.accessors[0].bufferView
  delete json.bufferViews[0].target
  json.accessors.push({ componentType:5121, type:'VEC3', normalized:true, count:3 },
    { componentType:5123, type:'SCALAR', count:3 })
  const primitive = json.meshes[0].primitives[0]
  json.meshes[0].name = 'Triangle'
  primitive.attributes.COLOR_0 = 1
  primitive.indices = 2
  primitive.extensions = { [extension]: { bufferView:0, attributes:{ POSITION:7, COLOR_0:11 } } }
  const file = new Blob([glb(json, payload)])
  const options = { name:'test.glb', format:'glb', files:[], signal:new AbortController().signal }
  await assert.rejects(formats.load(file, options), { code:'codec' })
  const adapter = createFormats({
    async decodeDraco({ bytes, attributes, indices, mode, signal }) {
      assert.equal(Buffer.from(bytes).toString(), payload.toString())
      assert.equal(attributes.POSITION.id, 7)
      assert.equal(attributes.COLOR_0.normalized, true)
      assert.equal(indices.componentType, 5123)
      assert.equal(mode, 4)
      assert.equal(signal, options.signal)
      structuredClone(bytes.buffer, { transfer:[bytes.buffer] })
      return {
        attributes: { POSITION:triangle, COLOR_0:new Uint8Array([255,0,0, 0,255,0, 0,0,255]) },
        indices: new Uint16Array([0,1,2]),
      }
    },
  })
  const result = await validate(await adapter.load(file, options))
  assert.equal(result.json.meshes[0].name, 'Triangle')
  assert.equal(result.json.extensionsRequired, undefined)
  assert.equal(result.json.bufferViews[result.json.accessors[1].bufferView].byteStride, 4)
  const bad = createFormats({ decodeDraco: () => ({ attributes:{ POSITION:new Uint8Array(9) } }) })
  await assert.rejects(bad.load(file, options), { code:'codec' })
  const failed = createFormats({ decodeDraco: () => { throw Error('private file path') } })
  await assert.rejects(failed.load(file, options), e => e.code === 'codec' && !e.message.includes('private'))
})

test('KTX2 callback receives bounded local bytes, checks output dimensions and respects cancellation', async () => {
  const json = model()
  const extension = 'KHR_texture_basisu'
  json.extensionsRequired = json.extensionsUsed = [extension]
  json.images = [{ uri:'color.ktx2' }]
  json.textures = [{ extensions:{ [extension]: { source:0 } } }]
  json.buffers[0].uri = 'triangle.bin'
  const payload = Buffer.alloc(112)
  payload.write('ab4b5458203230bb0d0a1a0a', 0, 'hex')
  for (const [offset, value] of [[20,2], [24,2], [36,1], [40,1], [80,104], [88,8], [96,8]]) {
    payload.writeUInt32LE(value, offset)
  }
  const controller = new AbortController()
  const options = { format:'gltf', name:'scene.gltf', signal:controller.signal,
    files:[new File([payload], 'color.ktx2'), new File([triangle], 'triangle.bin')] }
  const file = new Blob([JSON.stringify(json)])
  await assert.rejects(formats.load(file, options), { code:'codec' })
  const adapter = createFormats({
    transcodeKTX2({ bytes, width, height, signal }) {
      assert.equal(width, 2)
      assert.equal(height, 2)
      assert.equal(signal, controller.signal)
      assert.deepEqual(Buffer.from(bytes), payload)
      return new Uint8Array(bitmap)
    },
  })
  const result = await validate(await adapter.load(file, options))
  assert.equal(result.json.images[0].mimeType, 'image/png')
  assert.equal(result.json.images[0].uri, undefined)
  assert.deepEqual(result.json.textures, [{ source:0 }])
  const bad = createFormats({ transcodeKTX2: () => new Uint8Array(png(1,1,() => [0,0,0,255])) })
  await assert.rejects(bad.load(file, options), { code:'codec' })
  payload.writeUInt32LE(99999, 20)
  const large = { ...options, files:[new File([payload], 'color.ktx2'), options.files[1]] }
  await assert.rejects(adapter.load(file, large), { code:'limit' })
  const abort = createFormats({ transcodeKTX2() { controller.abort(); return new Uint8Array(bitmap) } })
  await assert.rejects(abort.load(file, options), { name:'AbortError' })
})

test('optional codec fallbacks do not require a decoder or the unused Basis file', async () => {
  const json = model()
  json.extensionsUsed = ['KHR_texture_basisu', 'KHR_draco_mesh_compression']
  json.buffers[0].uri = 'triangle.bin'
  json.meshes[0].primitives[0].extensions = {
    KHR_draco_mesh_compression: { bufferView:0, attributes:{ POSITION:1 } },
  }
  json.images = [{ uri:'unused.ktx2' }, { uri:'fallback.png' }]
  json.textures = [{ source:1, extensions:{ KHR_texture_basisu:{ source:0 } } }]
  const result = await validate(await load('gltf', JSON.stringify(json), [
    new File([triangle], 'triangle.bin'), new File([bitmap], 'fallback.png'),
  ]))
  assert.equal(result.json.extensionsUsed, undefined)
  assert.equal(result.json.textures[0].source, 1)
  assert.equal(result.json.images[1].mimeType, 'image/png')
})

test('BVH frames the first pose, follows horizontal travel and animates translated links', async t => {
  const bvh = [
    'HIERARCHY','ROOT Root','{','OFFSET 0 0 0',
    'CHANNELS 6 Xposition Yposition Zposition Zrotation Yrotation Xrotation',
    'JOINT Hips','{','OFFSET 0 10 0',
    'CHANNELS 6 Xposition Yposition Zposition Zrotation Yrotation Xrotation',
    'JOINT Hand','{','OFFSET 1 0 0',
    'CHANNELS 6 Xposition Yposition Zposition Zrotation Yrotation Xrotation',
    'End Site','{','OFFSET 1 0 0','}','}','}','}',
    'MOTION','Frames: 2','Frame Time: 0.1',
    '2 0 3 0 0 0  0 8 0 90 0 0  0 0 0 0 0 0',
    '3 0 4 0 0 0  5 9 10 90 0 0  0 1 0 0 0 0',
  ].join('\n')
  const bytes = new TextEncoder().encode(bvh)
  const files = new Files(bytes.buffer,'test.bvh',[],new AbortController().signal)
  const resources = new Resources(files)
  t.after(() => resources.dispose())
  assert.throws(()=>createFormats({bvhMotion:'unknown'}),e=>e.code==='input')
  for (const world of [false,true]) {
    const group = await scene('bvh',bytes,files,resources,new SourceInfo(),world)
    t.after(() => group.traverse(o=>{ if (o.isMesh) { o.geometry.dispose(); o.material.dispose() } }))
    const hips = group.getObjectByName('Hips')
    assert.deepEqual(hips.position.toArray(),[0,18,0])
    assert.ok(Math.abs(hips.quaternion.z-Math.SQRT1_2)<.00001)
    assert.equal(group.getObjectByName('Root').children.length,1)
    const tracks = new Map(group.animations[0].tracks.map(track=>[track.name,track.values]))
    assert.deepEqual([...tracks.get('Hips.position')],[0,18,0,5,19,10])
    assert.deepEqual([...tracks.get('Link.position')],[.5,0,0,.5,.5,0])
    assert.ok(Math.abs(tracks.get('Link.scale')[4]-Math.SQRT2)<.00001)
    if (world) assert.equal(tracks.has('Motion.position'),false)
    else assert.deepEqual([...tracks.get('Motion.position')],[0,0,0,-6,0,-11])
  }
})
