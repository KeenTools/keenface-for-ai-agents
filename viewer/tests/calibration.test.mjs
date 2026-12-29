// SPDX-License-Identifier: Apache-2.0
import test from 'node:test'
import { strict as assert } from 'node:assert'
import { readFile } from 'node:fs/promises'
import { build } from 'esbuild'
import { panel } from './fixture.mjs'

const bundle = await build({
  stdin: { contents: `
    export { calibrate, CalibrationError } from './src/calibration.ts'
    export { travel } from './src/transition.ts'
    export { parseGLB } from './src/gltf.ts'
    export { scene } from './src/scene.ts'
    export { Camera } from './src/camera.ts'
  `, resolveDir:process.cwd() },
  bundle:true, platform:'node', format:'esm', write:false,
})
const { calibrate, CalibrationError, parseGLB, scene, travel, Camera } = await import('data:text/javascript;base64,' +
  Buffer.from(bundle.outputFiles[0].contents).toString('base64'))

// This rational rotation mixes all three axes. Aim the camera at the center
// of the fitted scene from a distance of four normalized units.
function camera(fit, rounded=false) {
  const rotation = [[2,-10,11],[14,5,2],[-5,10,10]].map(row =>
    row.map(x => rounded ? Number((x/15).toFixed(4)) : x/15))
  return {
    photo:23, image_size:[2048,1327], note:'initial',
    intrinsics: { fx:1830.25, fy:1271.5, cx:868.5, cy:523.375 },
    camera_to_world: [
      ...rotation.map((r,i) => [...r, (4*r[2]-fit.origin[i])/fit.scale]),
      [0,0,0,1],
    ],
  }
}

// Evaluate the column-major matrices exactly as the vertex shader would.
function transform(m,[x,y,z,w=1]) {
  return [0,1,2,3].map(i => x*m[i]+y*m[4+i]+z*m[8+i]+w*m[12+i])
}

function screen({view,projection}, point, width, height) {
  const [x,y,z,w] = transform(projection,transform(view,point))
  assert.ok(w>0 && Math.abs(z)<w, 'visible point was depth-clipped')
  return [(1+x/w)*width/2,(1-y/w)*height/2]
}

// Independent reference: camera-space point -> source photo pixels -> CSS.
// No GL matrices, normalized scene coordinates or fitted bounds in this path.
function pixels({image_size:[w,h],intrinsics:{fx,fy,cx,cy}}, [x,y,z], [width,height,zoom,panX,panY]) {
  const u = cx+fx*x/(-z), v = cy-fy*y/(-z)
  return [
    width/2 + panX*width + (u-w/2)*height/h*zoom,
    height/2 + panY*height + (v-h/2)*height/h*zoom,
  ]
}

function close(actual,expected,tolerance=.002) {
  assert.ok(Math.abs(actual-expected)<tolerance, actual+' differs from '+expected)
}

test('orbit centers use world coordinates after nested transforms, independently of framing and lighting',()=>{
  const bytes = panel({maps:false,edit(j){
    j.nodes = [
      {matrix:[0,1,0,0, -1,0,0,0, 0,0,1,0, 1,3,-4,1],children:[1]},
      {translation:[-1,2,1],scale:[2,.5,1],mesh:0},
    ]
  }})
  const file = parseGLB(new Uint8Array(bytes).buffer)
  const stage = [807,527,{left:67,right:28,top:15,bottom:77}]
  const view = {yaw:23,pitch:-11}
  for (const profile of ['object','portrait']) {
    const model = scene(file,{profile})
    const auto = new Camera(model,view)
    assert.deepEqual(auto.centerPoint,[-1,2,-3])
    const home = auto.matrices(...stage)
    auto.rotate(-38,24)
    const base = auto.matrices(...stage)
    for (const [center,normalized] of [['origin',[.5,-1,1.5]], [[-1.25,2.5,-2.75],[-.125,.25,.125]]]) {
      const camera = new Camera(model,view,center)
      assert.deepEqual(camera.centerPoint,center==='origin' ? [0,0,0] : center)
      assert.deepEqual(camera.matrices(...stage),home)
      const initial = screen(home,normalized,...stage)
      camera.rotate(-38,24)
      const moved = camera.matrices(...stage)
      const projected = camera.project(moved,...stage)
      const actual = screen(moved,normalized,...stage)
      close(actual[0],initial[0])
      close(actual[1],initial[1])
      close(projected.x,actual[0])
      close(projected.y,actual[1])
      assert.notDeepEqual(moved.view,base.view)
      for (let i=0;i<3;i++) close(moved.view[12+i]+moved.offset[i],base.view[12+i]+(i===2?base.distance:0))
      camera.setCenter([-.9,2.2,-3])
      assert.deepEqual(camera.matrices(...stage),moved)
      camera.reset()
      assert.deepEqual(camera.matrices(...stage),home)
      assert.deepEqual(camera.center,[-.9,2.2,-3])
      camera.rotate(-38,24)
      camera.setCenter('auto')
      assert.deepEqual(camera.matrices(...stage),base)
    }
  }
})

test('auto preserves the nearby portrait origin and the object bounds at different scales',()=>{
  for (const scale of [.001,1,1000]) {
    const bytes = panel({maps:false,edit(j){
      j.nodes[0].translation = [.2*scale,-.25*scale,.1*scale]
      j.nodes[0].scale = [scale,scale,scale]
    }})
    const file = parseGLB(new Uint8Array(bytes).buffer)
    for (const profile of ['object','portrait']) {
      const model = scene(file,{profile})
      const auto = new Camera(model), manual = new Camera(model,{},'auto')
      if (profile==='portrait') assert.deepEqual(auto.centerPoint,[0,0,0])
      else auto.centerPoint.forEach((v,i)=>close(v/scale,[.2,-.25,.1][i],1e-6))
      assert.equal(auto.home.yaw,profile==='portrait'?30:0)
      for (const c of [auto,manual]) c.rotate(41,15)
      const stage = [380,790,{left:20,right:20,top:30,bottom:30}]
      assert.deepEqual(auto.matrices(...stage),manual.matrices(...stage))
    }
  }
})

test('portrait turns keep a fixed pivot and stay clear of asymmetric controls after resize',()=>{
  const source = panel({maps:false,edit(j,p,w) {
    // A narrow face with a deep profile, offset from its authored origin.
    p.attributes.POSITION = w.accessor(new Float32Array([
      -.45,-1,-.9, .45,-1,.9, .45,1,.9, -.45,1,-.9,
    ]),'VEC3',{min:[-.45,-1,-.9],max:[.45,1,.9]})
    j.nodes[0].translation = [.16,.23,.24]
  }})
  const model = scene(parseGLB(new Uint8Array(source).buffer),{profile:'portrait'})
  const {mesh,model:matrix} = model.draws[0]
  const vertices = Array.from({length:4},(_,i)=>transform(matrix,mesh.points.subarray(i*3,i*3+3)))
  for (const pitch of [0,18,-27]) {
    const camera = new Camera(model,{pitch})
    for (const [w,h,pad] of [[320,440,{left:9,right:68,top:22,bottom:47}],
        [640,290,{left:65,right:18,top:9,bottom:75}],[230,630,{left:7,right:56,top:78,bottom:40}]]) {
      const stage = [w,h,pad]
      const home = camera.matrices(...stage)
      const pivot = camera.project(home,w,h)
      close(pivot.x,(w+pad.left-pad.right)/2)
      let left = w, right = 0, top = h, bottom = 0
      for (let angle=0; angle<360; angle+=5) {
        const pose = camera.matrices(...stage)
        const current = camera.project(pose,w,h)
        close(current.x,pivot.x)
        close(current.y,pivot.y)
        assert.equal(pose.distance,home.distance)
        for (const vertex of vertices) {
          const [x,y] = screen(pose,vertex,w,h)
          left = Math.min(left,x)
          right = Math.max(right,x)
          top = Math.min(top,y)
          bottom = Math.max(bottom,y)
        }
        camera.rotate(5,0)
      }
      assert.ok(left>=pad.left-.01 && right<=w-pad.right+.01)
      assert.ok(top>=pad.top-.01 && bottom<=h-pad.bottom+.01)
      assert.ok(Math.max((right-left)/(w-pad.left-pad.right),(bottom-top)/(h-pad.top-pad.bottom)) > .7)
      camera.reset()
      assert.deepEqual(camera.matrices(...stage),home)
    }
  }
})

test('a tall portrait slot retains depth precision for overlapping surfaces',()=>{
  const model=scene(parseGLB(new Uint8Array(panel({maps:false})).buffer),{profile:'portrait'})
  const camera=new Camera(model,{yaw:0,fov:10})
  for (const width of [48,96,240]) {
    const {view,projection}=camera.matrices(width,4096,{left:8,right:12,top:40,bottom:60})
    const level=z=>{
      const p=transform(projection,transform(view,[0,0,z]))
      assert.ok(Math.abs(p[2])<p[3])
      return Math.round((p[2]/p[3]+1)*.5*(2**24-1))
    }
    assert.ok(level(-1)-level(1)>100_000)
    assert.notEqual(level(0),level(.001))
  }
})

test('remote pivots preserve the opening shot and keep the mesh inside the depth range on a half turn',()=>{
  const model = scene(parseGLB(new Uint8Array(panel({maps:false})).buffer))
  const stage = [501,619,{left:28,right:26,top:23,bottom:67}]
  const home = new Camera(model).matrices(...stage)
  assert.equal(new Camera(model,{},[0,0,4.8]).project(home,...stage),undefined)
  const grazing = new Camera(model,{},[1e19,0,4.8-Number.EPSILON*4])
  grazing.rotate(-90,0)
  const far = grazing.matrices(...stage)
  for (const pose of [far,travel(home,far,.5)]) {
    assert.ok([...pose.view,...pose.projection,...pose.offset].every(Number.isFinite))
  }
  const oblique = new Camera(model,{},[.13,-.09,3.8])
  const pin = oblique.project(home,...stage)
  for (let i=0;i<24;i++) {
    oblique.rotate(15,0)
    const pose = oblique.matrices(...stage)
    const current = oblique.project(pose,...stage)
    close(current.x,pin.x)
    close(current.y,pin.y)
    for (const x of [-1,1]) screen(pose,[x,0,0],...stage)
  }
  for (const z of [-200,-7,8,200]) {
    const camera = new Camera(model,{},[0,0,z])
    assert.deepEqual(camera.matrices(...stage),home)
    assert.equal(!!camera.project(home,...stage),z<0)
    camera.rotate(180,0)
    const pose = camera.matrices(...stage)
    if (z<0) assert.ok(pose.distance>10)
    for (const x of [-1,0,1]) for (const y of [-1,0,1]) screen(pose,[x,y,0],...stage)
    camera.reset()
    assert.deepEqual(camera.matrices(...stage),home)
  }
})

test('yaw, pitch, roll, off-axis intrinsics and scene fit preserve source pixels across resizes', () => {
  for (const fit of [
    {scale:.003,origin:[-.21,.09,.31]},
    {scale:.615,origin:[3.67,-6,8.5]},
    {scale:94.5,origin:[0,0,0]},
  ]) for (const rounded of [false,true]) {
    const lens = camera(fit,rounded)
    const calibrated = calibrate(lens,23,fit)
    const [w,h] = lens.image_size
    for (const stage of [
      [w,h,1,0,0], [420,560,1,0,0], [1280,478,.5,-.12,.105],
      [831,611,2.75,.21,-.32], [307,805,8,-1.1,.08], [w,h,1,0,0],
    ]) {
      const [width,height,zoom,panX,panY] = stage
      const frame = calibrated.frame(...stage)
      const b = frame.bounds
      close(b.width,w*height*zoom/h)
      close(b.height,height*zoom)
      close(b.x,width/2+width*panX)
      close(b.y,height/2+height*panY)
      close(frame.distance,4)
      for (const [x,y,z] of [[0,0,-4],[.47,.66,-3.2],[-.93,.26,-4.55],[.34,-.51,-4.83]]) {
        // Start with known camera coordinates. Transform forward into the
        // original GLB, even for slightly rounded (non-orthogonal) rotations.
        const point = [x/fit.scale,y/fit.scale,z/fit.scale]
        const world = lens.camera_to_world.slice(0,3).map(([a,b,c,d]) =>
          a*point[0]+b*point[1]+c*point[2]+d)
        const normalized = world.map((v,i) => v*fit.scale+fit.origin[i])
        const actual = screen(frame,normalized,width,height)
        const expected = pixels(lens,point,stage)
        close(actual[0],expected[0])
        close(actual[1],expected[1])
      }
    }
  }
})

test('every quantized Orbit 35 vertex lands at its original GLB pixel after scene normalization', async () => {
  const bytes = await readFile('dist/orbit-35.glb')
  const {draws,origin,size} = scene(parseGLB(new Uint8Array(bytes).buffer))
  const fit = { origin, scale:2/Math.max(...size) }
  const lens = camera(fit)
  const stage = [937,695,1.83,-.07,.13]
  const frame = calibrate(lens,23,fit).frame(...stage)
  const jsonSize = bytes.readUInt32LE(12)
  const doc = JSON.parse(bytes.toString('utf8',20,20+jsonSize))
  const rows = lens.camera_to_world
  let peak = 0, count = 0
  for (const [k,primitive] of doc.meshes[0].primitives.entries()) {
    const {mesh,model} = draws[k]
    const accessor = doc.accessors[primitive.attributes.POSITION]
    const view = doc.bufferViews[accessor.bufferView]
    assert.equal(accessor.componentType,5122)
    assert.equal(accessor.normalized,true)
    for (let j=0; j<accessor.count; j++) {
      const start = 28+jsonSize+view.byteOffset+j*view.byteStride
      // Independently decode the signed shorts and the original node scale.
      const delta = [0,1,2].map(i =>
        bytes.readInt16LE(start+2*i)/32767*doc.nodes[0].scale[i]-rows[i][3])
      // The exact rotation in this test is orthogonal: inverse R = transpose R.
      const local = [0,1,2].map(i => delta[0]*rows[0][i]+delta[1]*rows[1][i]+delta[2]*rows[2][i])
      const [u,v] = pixels(lens,local,stage)
      const normalized = transform(model,mesh.points.subarray(j*3,j*3+3))
      const [x,y] = screen(frame,normalized,stage[0],stage[1])
      peak = Math.max(peak,Math.abs(x-u),Math.abs(y-v))
      count++
    }
  }
  assert.ok(count>10000)
  assert.ok(peak<.001,'maximum reprojection error was '+peak+' px')
})

test('a larger, identically framed original uses the same projection when its lens is scaled in pixels', () => {
  const fit = {scale:.45,origin:[.1,-.2,.15]}
  const lens = camera(fit)
  const original = {
    ...lens, image_size:lens.image_size.map(n=>n*3),
    intrinsics:Object.fromEntries(Object.entries(lens.intrinsics).map(([k,n])=>[k,n*3])),
  }
  const stage = [721,865,3.7,-.15,.27]
  const source = calibrate(lens,23,fit).frame(...stage)
  const larger = calibrate(original,23,fit).frame(...stage)
  assert.deepEqual(larger.view,source.view)
  assert.deepEqual(larger.projection,source.projection)
  for (const k of ['x','y','width','height']) close(larger.bounds[k],source.bounds[k])
})

test('calibration snapshots the host arrays and ignores unrelated source metadata', () => {
  const fit = {scale:.68,origin:new Float32Array([.1,-.2,.15])}
  const lens = camera(fit)
  const original = structuredClone({fit,lens})
  const pair = calibrate(lens,23,fit)
  assert.deepEqual({fit,lens},original)
  const stage = [674,511,1.73,.12,-.14]
  const expected = structuredClone(pair.frame(...stage))
  lens.note = 'ignored'
  assert.deepEqual(calibrate(lens,23,fit).frame(...stage),expected)
  lens.image_size.fill(1)
  lens.intrinsics.fx = NaN
  lens.intrinsics.cy = 0
  for (const row of lens.camera_to_world) row.fill(0)
  fit.origin.fill(0)
  fit.scale = 10
  pair.frame(100,70,3,-1,2)
  assert.deepEqual(pair.size,original.lens.image_size)
  assert.deepEqual(pair.frame(...stage),expected)
})

test('invalid camera slots, dimensions, lenses and non-rigid poses give a calibration error', () => {
  const fit = {scale:1,origin:[0,0,0]}
  const lens = camera(fit)
  const reject = value => assert.throws(() => calibrate(value,23,fit),
    e => e instanceof CalibrationError && e.code === 'calibration')
  for (const value of [null,undefined,{}, {...lens,photo:22}, {...lens,photo:'23'}, {...lens,intrinsics:null}]) {
    reject(value)
  }
  for (const image_size of [[],[10],[1,2,3],[1,0],[-1,5],[2.5,4],['1',2],[1,Infinity],[20000,1]]) {
    reject({...lens,image_size})
  }
  for (const values of [
    {fx:0},{fy:-1},{fx:Number.MIN_VALUE},{fy:1e-8},{cx:NaN},{cy:Infinity},{fx:'42'},{cx:1e12},
  ]) reject({...lens,intrinsics:{...lens.intrinsics,...values}})
  const m = lens.camera_to_world
  for (const camera_to_world of [
    null, m.flat(), m.slice(0,3), [null,...m.slice(1)], [m[0].slice(1),...m.slice(1)],
    [m[0],m[0],m[2],m[3]], [m[0].map(x=>-x),...m.slice(1)],
    [[1,.01,0,0],[0,1,0,0],[0,0,1,4],m[3]], [[2,0,0,0],...m.slice(1)],
    [...m.slice(0,3),[0,0,.01,1]], [...m.slice(0,3),[0,0,0,0]],
    ...[NaN,Infinity,1e70].map(t => [[...m[0].slice(0,3),t],...m.slice(1)]),
  ]) reject({...lens,camera_to_world})
})

test('dolly and zoom keep a registered plane inside the depth range throughout travel',()=>{
  const lens=z=>calibrate({
    photo:0,image_size:[800,640],intrinsics:{fx:z*250,fy:z*250,cx:400,cy:320},
    camera_to_world:[[1,0,0,0],[0,1,0,0],[0,0,1,z],[0,0,0,1]],
  },0,{scale:1,origin:[0,0,0]}).frame(800,640,1,0,0)
  const near=lens(4), far=lens(16)
  for (let i=0;i<=100;i++) {
    const pose=travel(near,far,i/100)
    const [x,y]=screen(pose,[1,.5,0],800,640)
    close(x,650)
    close(y,195)
  }
})

test('changing crop and off-axis lenses keeps the projected center and aspect stable through the turn',()=>{
  const frame=(z,x,y,zoom,panX,panY)=>calibrate({
    photo:0,image_size:[800,640],intrinsics:{fx:250*z,fy:250*z,cx:400+250*x,cy:320-250*y},
    camera_to_world:[[1,0,0,x],[0,1,0,y],[0,0,1,z],[0,0,0,1]],
  },0,{scale:1,origin:[0,0,0]}).frame(800,640,zoom,panX,panY)
  const from=frame(5,-.4,.15,3,.1,-.07), to=frame(11,.8,-.4,1,-.08,.12)
  for (let i=0;i<=40;i++) {
    const t=i/40, f=t*t*(3-2*t)
    const pose=travel(from,to,t)
    close(pose.relativeZoom,3**(1-f))
    const [x,y]=screen(pose,[0,0,0],800,640)
    close(x,800*(.6-.18*f))
    close(y,640*(.43+.19*f))
    const [right,top]=screen(pose,[1,1,0],800,640)
    close(right-x,y-top)
    close(right-x,250*3**(1-f))
  }
})
