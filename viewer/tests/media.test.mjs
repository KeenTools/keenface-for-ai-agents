// SPDX-License-Identifier: Apache-2.0
import test from 'node:test'
import assert from 'node:assert/strict'
import { gzipSync, gunzipSync } from 'node:zlib'
import { build } from 'esbuild'
import { denseSPZ4, exr, gaussianPLY, gridSPZ, hdr, image, ksplat, sky, splat, spz } from './media-fixtures.mjs'

const source = await build({
  stdin:{contents:[
    "export { identifyMedia } from './src/media'",
    "export { MediaView, readCamera } from './src/media/camera'",
    "export { PerspectiveCamera, Vector3 } from 'three'",
    "export { decodeSplats } from './src/media/splats'",
    "export { ordering } from './src/media/gaussian'",
    "export { previewCount } from './src/media/files'",
    "export { sampleRows } from './src/media/spz'",
    "export { decodeImage } from './src/media/images'",
  ].join('\n'),resolveDir:process.cwd()},
  bundle:true, platform:'node', format:'esm', write:false,
})
const { identifyMedia, decodeSplats, ordering, previewCount, sampleRows, decodeImage,
  MediaView, readCamera, PerspectiveCamera, Vector3 } = await import(
  'data:text/javascript;base64,'+Buffer.from(source.outputFiles[0].contents).toString('base64'))
const signal = new AbortController().signal
const bytes = data => Uint8Array.from(data).buffer
const parse = (data,format,abort=signal)=>decodeSplats(bytes(data),format,8192,abort)
const decode = data=>decodeImage(bytes(data),true,false,{bytes:192*1024**2,edge:4096},signal)

test('splat fly poses preserve source coordinates, projection and navigation after fitting',()=>{
  const space={center:[5,9,-1],scale:2}
  const camera=new PerspectiveCamera()
  const input={position:[4,9,-1],direction:[3,4,0],fov:96}
  const pose=readCamera(input)
  input.position[0]=100
  input.direction[1]=0
  const view=MediaView.fly(pose,space)
  function snapshot(fly=true) {
    view.place(camera,1.5,false,fly)
    return view.snapshot(camera,space)
  }
  const close=(actual,expected)=>actual.forEach((v,i)=>assert.ok(Math.abs(v-expected[i])<1e-10))
  const initial=snapshot()
  assert.ok(Object.isFrozen(initial) && Object.isFrozen(initial.position) && Object.isFrozen(initial.direction))
  assert.deepEqual(initial.position,[4,9,-1])
  close(initial.direction,[.6,.8,0])
  assert.equal(initial.fov,96)
  assert.ok(Math.abs(camera.projectionMatrix.elements[5]-1/Math.tan(48*Math.PI/180))<1e-10)
  view.move(0,0,-1,1)
  close(snapshot().position,[4.3,9.4,-1])
  view.pivot([4.3,9.4,-2],space,camera)
  close(snapshot().direction,[0,0,-1])
  assert.equal(snapshot().fov,96)
  view.switchMode(camera,false)
  const orbit=snapshot(false)
  assert.equal(orbit.fov,38)
  close(orbit.position,[4.3,9.4,-1])
  close(orbit.pivot,[4.3,9.4,-2])
  view.switchMode(camera,true)
  close(snapshot().position,orbit.position)
  assert.equal(snapshot().fov,38)
})

test('splat fly poses accept the fitted center and vertical or scaled directions',()=>{
  const space={center:[4,-7,11],scale:.25}
  const camera=new PerspectiveCamera()
  const center=MediaView.fly(readCamera('center'),space)
  center.place(camera,1,false,true)
  const start=center.snapshot(camera,space)
  assert.deepEqual(start.position,space.center)
  assert.equal(start.direction[2],-1)
  assert.equal(start.fov,75)
  assert.equal(start.roll,0)
  assert.equal(start.pivot,null)
  center.switchMode(camera,false)
  center.place(camera,1,false,false)
  assert.ok(camera.position.z>1)
  assert.equal(camera.fov,38)
  for (const [direction,expected,fov] of [
    [[0,Number.MIN_VALUE,0],[0,1,0],10],[[0,-2,0],[0,-1,0],120],
    [[0,0,9],[0,0,1],75],[[Number.MAX_VALUE,0,-Number.MAX_VALUE],[Math.SQRT1_2,0,-Math.SQRT1_2],85],
  ]) {
    const view=MediaView.fly(readCamera({position:space.center,direction,fov}),space)
    view.place(camera,.75,false,true)
    const snapshot=view.snapshot(camera,space)
    assert.equal(snapshot.fov,fov)
    snapshot.direction.forEach((v,i)=>assert.ok(Math.abs(v-expected[i])<1e-10))
  }
})

test('splat fly poses reject invalid coordinates, zero directions and out-of-range fields of view',()=>{
  const space={center:[0,0,0],scale:2}
  const valid={position:[0,0,0],direction:[0,0,-1]}
  assert.equal(readCamera(valid).fov,75)
  for (const pose of [
    null,undefined,'inside',[],{}, {...valid,other:0}, {...valid,direction:[0,0,0]}, {...valid,up:[0,0,0]},
    {...valid,position:[51,0,0]},
    ...[NaN,Infinity,-1,0,9.9,120.1,'75',null].map(fov=>({...valid,fov})),
    ...[null,1,[1,2],[1,2,3,4],[1,,2],[1,NaN,2],[0,0,Infinity],[1,'2',3]]
      .flatMap(value=>[{...valid,position:value},{...valid,direction:value},{...valid,up:value}]),
  ]) assert.throws(()=>MediaView.fly(readCamera(pose),space),{code:'camera'})
})

test('splat up axes keep the first frame, local motion, roll and drag aligned in capture space',()=>{
  const space={center:[2,4,0],scale:1}
  const camera=new PerspectiveCamera()
  const close=(a,b)=>assert.ok(a.distanceTo(b)<1e-10)
  for (const [up,direction] of [
    [[0,-3,0],[0,0,-1]], [[0,0,2],[0,1,0]], [[0,0,-1],[0,1,0]],
    [[2,-3,4],[-2,1,-1]], [[1e-12,-1,0],[1,1,-2]],
  ]) {
    const pose=readCamera({position:space.center,direction,up})
    const reference=new Vector3(...up).normalize()
    const forward=new Vector3(...direction).normalize()
    const right=forward.clone().cross(reference).normalize()
    const vertical=right.clone().cross(forward)
    up.fill(0)
    const view=MediaView.fly(pose,space)
    const place=()=>view.place(camera,1,false,true)
    const axis=(...xyz)=>new Vector3(...xyz).applyQuaternion(camera.quaternion)
    place()
    const first=view.snapshot(camera,space)
    assert.ok(Object.isFrozen(first.up))
    close(new Vector3(...first.up),reference)
    close(new Vector3(...first.direction),forward)
    assert.equal(first.roll,0)
    close(axis(0,1,0),vertical)
    close(axis(1,0,0),right)
    view.move(0,1,0,1)
    place()
    close(camera.position,vertical)
    view.move(0,-1,0,1)
    view.move(1,0,0,1)
    place()
    close(camera.position,right)
    view.move(-1,0,0,1)
    view.rotate(-10,0)
    place()
    assert.ok(axis(0,0,-1).dot(right)>0)
    view.rotate(10,-10)
    place()
    assert.ok(axis(0,0,-1).dot(vertical)>0)
    view.rotate(0,10)
    view.roll=90
    place()
    close(axis(0,0,-1),forward)
    close(axis(1,0,0),vertical)
    view.move(1,0,0,1)
    place()
    close(camera.position,vertical)
  }
})

test('splat up changes preserve the eye, look, custom pivot and lens across fly and orbit',()=>{
  const space={center:[4,-4,2],scale:2}
  const camera=new PerspectiveCamera()
  const view=MediaView.fly(readCamera({position:[4,-4,3],direction:[0,0,-1],fov:82}),space)
  const snapshot=(fly=true)=>{
    view.place(camera,1,false,fly)
    return view.snapshot(camera,space)
  }
  snapshot()
  view.pivot([4.1,-3.9,2],space,camera)
  view.roll=23
  const start=snapshot()
  const same=(state,fov)=>{
    assert.equal(state.roll,23)
    assert.equal(state.fov,fov)
    for (const key of ['position','direction','pivot']) {
      state[key].forEach((value,i)=>assert.ok(Math.abs(value-start[key][i])<1e-10))
    }
  }
  view.setUp([0,-Number.MAX_VALUE,0],camera)
  same(snapshot(),82)
  assert.deepEqual(view.up,[0,-1,0])
  view.switchMode(camera,false)
  same(snapshot(false),38)
  view.setUp([1,-3,6],camera)
  same(snapshot(false),38)
  const before=snapshot(false)
  assert.throws(()=>view.setUp([0,0,0],camera),{code:'camera'})
  assert.deepEqual(snapshot(false),before)
  view.switchMode(camera,true)
  same(snapshot(),38)
  view.setUp([0,0,Number.MIN_VALUE],camera)
  const center=MediaView.fly(readCamera('center',view.up),space)
  center.place(camera,1,false,true)
  assert.deepEqual(center.up,[0,0,1])
  assert.ok(Math.abs(center.snapshot(camera,space).direction[1]-1)<1e-10)
})

test('splat up and direction may be parallel, antiparallel or close to a pole',()=>{
  const space={center:[0,0,0],scale:1}
  const camera=new PerspectiveCamera()
  for (const up of [[0,0,1],[0,0,-1],[1,2,-3],[0,-1,0]]) {
    for (const sign of [-1,1]) {
      const direction=up.map(v=>sign*v)
      const view=MediaView.fly(readCamera({position:space.center,up,direction}),space)
      const forward=new Vector3(...direction).normalize()
      for (const yaw of [0,90,-180,360]) {
        view.rotate(yaw,0)
        view.place(camera,1,false,true)
        assert.ok(camera.getWorldDirection(new Vector3()).distanceTo(forward)<1e-10)
      }
      view.rotate(0,sign*10)
      view.place(camera,1,false,true)
      assert.ok(Math.abs(camera.getWorldDirection(new Vector3()).dot(forward)-Math.cos(Math.PI/18))<1e-10)
    }
  }
})

test('local media routing distinguishes skies, map sets, Gaussian PLY and ordinary model inputs',async()=>{
  const canvas = new File([image],'tile.png'), panorama = new File([sky],'room.png')
  assert.deepEqual(await identifyMedia([canvas]),{baseColor:canvas})
  assert.equal(await identifyMedia([panorama]),panorama)
  const normal = new File([image],'wall_normalGL_2K.png')
  const orm = new File([image],'wall_ORM.png')
  const environment = new File([hdr],'studio.hdr')
  assert.deepEqual(await identifyMedia([normal,canvas,orm,environment]),{normal,baseColor:canvas,orm,environment})
  assert.equal(await identifyMedia([canvas,normal,normal]),undefined)
  assert.equal(await identifyMedia([new File(['mesh'],'wall.obj'),normal]),undefined)
  const points = new File(['ply\nproperty float x\nend_header\n'],'point.ply')
  const gaussian = new File([gaussianPLY(true)],'point.ply')
  assert.equal(await identifyMedia([points]),undefined)
  assert.equal(await identifyMedia([gaussian]),gaussian)
})

test('short map names require a separate token or an explicit case boundary',async()=>{
  for (const name of ['farm.png','storm.png','warm.png','FARM.png','storm_2K.png','Macao.png','manor.png']) {
    const file=new File([sky],name)
    assert.equal(await identifyMedia([file]),file,name)
  }
  for (const [name,key] of [
    ['ORM.png','orm'], ['tile_ARM_2k.png','orm'], ['tileORM.png','orm'], ['tileOrm.png','orm'],
    ['tile_ao.png','occlusion'], ['tileAO.png','occlusion'], ['tile.nor.png','normal'], ['tileNRM.png','normal'],
    ['tile_occlusion_roughness_metallic.png','orm'],
  ]) {
    const file=new File([sky],name)
    assert.deepEqual(await identifyMedia([file]),{[key]:file},name)
  }
})

test('HDR and EXR decoders check row sizes, layout and the allocation budget',async()=>{
  for (const data of [hdr,exr()]) {
    const {texture,width,height} = await decode(data)
    assert.deepEqual([width,height],[2,1])
    assert.equal(texture.image.data.length,8)
    assert.equal(texture.flipY,false)
    texture.dispose()
    await assert.rejects(decode(data.subarray(0,-1)))
    await assert.rejects(decodeImage(bytes(data),true,false,{edge:4096,bytes:15},signal),{code:'limit'})
  }
  const deep = exr()
  deep[5] = 8
  await assert.rejects(decode(deep),{code:'format'})
  const limit = Buffer.from('#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 10000 +X 20000\n')
  await assert.rejects(decode(limit),{code:'limit'})
})

test('SPZ, SPLAT, KSPLAT and both Gaussian PLY encodings preserve covariance and color',async()=>{
  const assets = [[splat(),'splat'],[gaussianPLY(),'ply'],[gaussianPLY(true),'ply'],
    ...[0,1,2].map(level=>[ksplat(level),'ksplat']),
    ...[1,2,3,4].map(version=>[spz(version),'spz'])]
  for (const [data,format] of assets) {
    const {pixels,count} = await parse(data,format)
    assert.equal(count,1)
    assert.ok((pixels[3]>>>16)>200)
    assert.ok(pixels[4]>pixels[7] && pixels[7]>0)
    assert.ok(pixels[10]>.95)
    await assert.rejects(parse(data.subarray(0,Math.floor(data.length/2)),format))
  }
  const large = await parse(gaussianPLY(true,16385,3),'ply')
  assert.equal(large.count,16385)
  assert.equal(large.terms,15)
  assert.equal(large.pixels[16384*12+3],large.pixels[3])
  assert.equal(large.harmonics[16384*15*4+4],224)
})

test('bounded decompression and fixed-width readers reject invalid counts and non-finite data',async()=>{
  const raw = gunzipSync(spz())
  raw.writeUInt32LE(3_000_001,8)
  await assert.rejects(parse(gzipSync(raw),'spz'),{code:'limit'})
  const tooMuch = Buffer.concat([gunzipSync(spz()),Buffer.alloc(1)])
  await assert.rejects(parse(gzipSync(tooMuch),'spz'),{code:'decode'})
  const wrongTOC = spz(4)
  wrongTOC.writeBigUInt64LE(123456789n,40)
  await assert.rejects(parse(wrongTOC,'spz'),{code:'decode'})
  const invalid = splat()
  invalid.writeFloatLE(NaN,12)
  await assert.rejects(parse(invalid,'splat'),{code:'decode'})
  const huge = gaussianPLY().toString().replace('vertex 1','vertex 1000001')
  await assert.rejects(parse(Buffer.from(huge),'ply'),{code:'limit'})
  await assert.rejects(parse(gaussianPLY(true),'ply',AbortSignal.abort()),{name:'AbortError'})
})

test('depth bins preserve ties and sample the full cloud at the performance limit',()=>{
  const pixels = new Float32Array(4*12)
  for (const [i,z] of [.5,-.4,.15,.15].entries()) pixels[12*i+2]=z
  const order = ordering({count:4,pixels})
  order.sort(0,0,1,4)
  assert.deepEqual([...order.ids],[1,2,3,0])
  order.sort(0,0,-1,4)
  assert.deepEqual([...order.ids],[0,2,3,1])
  assert.equal(previewCount,500_000)
  const count=previewCount+100
  const subset=ordering({count,pixels:new Float32Array(count*12)})
  subset.sort(0,0,1,previewCount)
  assert.equal(subset.ids[0],0)
  assert.ok(subset.ids[previewCount-1]>=count-2)
})

test('streamed previews preserve records across arbitrary chunk and attribute boundaries',()=>{
  const count=37, keep=7
  for (const stride of [1,3,4,6,9,32]) {
    const bytes=Uint8Array.from({length:count*stride+20},(_,i)=>i)
    const expected=Buffer.concat(Array.from({length:keep},(_,i)=>{
      const p=7+Math.floor(i*count/keep)*stride
      return bytes.subarray(p,p+stride)
    }))
    for (const step of [1,4,19,256,2048]) {
      const result=Buffer.alloc(keep*stride)
      for (let p=0;p<bytes.length;p+=step) sampleRows(result,bytes.subarray(p,p+step),p-7,count,stride)
      assert.deepEqual(result,expected)
    }
  }
})

test('large gzip and Zstandard captures are sampled before allocating Three.js geometry',async()=>{
  const count=2_281_943
  for (const data of [await gridSPZ(count),denseSPZ4(count)]) {
    const packed = await parse(data,'spz')
    assert.equal(packed.sourceCount,count)
    assert.equal(packed.count,500_000)
    assert.equal(packed.terms,0)
    assert.equal(packed.harmonics,undefined)
    assert.ok(packed.pixels.byteLength<25_000_000)
    assert.ok(packed.pixels[(packed.count-1)*12+10]>.8)
  }
})
