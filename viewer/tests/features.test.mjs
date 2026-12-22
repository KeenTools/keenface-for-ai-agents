// SPDX-License-Identifier: Apache-2.0
import test from 'node:test'
import { strict as assert } from 'node:assert'
import { build } from 'esbuild'

const module = await build({
  entryPoints: ['src/features.ts'], platform: 'node', bundle: true, format:'esm', write:false,
})
const { featureColors } = await import('data:text/javascript;base64,' +
  Buffer.from(module.outputFiles[0].contents).toString('base64'))

function featureLines(mesh,lines,anchors) {
  const colors = featureColors(mesh,lines,anchors)
  const seam = [], details = []
  for (let h=0; colors && h<lines.length; h+=2) {
    const a=lines[h], b=lines[h+1]
    if (colors[a]===1 && colors[b]===1) seam.push(a,b)
    if (colors[a]===2 && colors[b]===2) details.push(a,b)
  }
  return { seam, details }
}

const anchors = [[-.5,0,0],[.5,0,0]]
const key = (a,b) => Math.min(a,b) + '/' + Math.max(a,b)
function edges(lines) {
  const set = new Set()
  for (let i=0; i<lines.length; i+=2) set.add(key(lines[i],lines[i+1]))
  return set
}

// Two bowed sheets joined along the top. The central column drifts across the
// symmetry plane so a test for exact X equality cannot trace it.
function scaffold(dense = false) {
  const points = [], indices = [], center = new Set(), groups = []
  function sheet(w,h,position) {
    const base = points.length/3
    for (let row=0;row<=h;row++) for (let col=0;col<=w;col++) {
      const i = points.length/3
      points.push(...position(col,row))
      if (col) indices.push(i-1,i)
      if (row) indices.push(i-w-1,i)
    }
    return base
  }
  for (const front of [true,false]) {
    const base = sheet(16,40,(col,row)=>[
      (col-8)/8 + .025*Math.sin(row*.25),1.5-row*.1,(front ? .23 : -1.8)-.002*(col-8)**2,
    ])
    for (let row=1;row<=40;row++) center.add(key(base+8+(row-1)*17,base+8+row*17))
    if (!front) {
      for (let i=0;i<=16;i++) indices.push(i,base+i)
      center.add(key(8,base+8))
    }
  }
  if (dense) {
    // Synthetic sample-density peaks and two distractor patches.
    for (const [x,y,z] of [[-.5,0,.15],[.5,0,.15],[0,-1,.3],[-1.25,-.3,-1],[1.25,-.3,-1],
      [0,-.3,.2],[0,-1,-1.6]]) {
      const dx = x === 0 ? .055 : .015
      const base = sheet(12,8,(i,j)=>[x+(i-6)*dx,y+(j-4)*.012,z])
      groups.push([base,points.length/3])
    }
  }
  return { mesh:{ points:new Float32Array(points),attributes:[] },
    lines:new Uint32Array(indices),center,groups }
}

test('a continuous central chain crosses the crown and connects both sheets', () => {
  const { mesh,lines,center } = scaffold()
  const original = lines.slice()
  const { seam,details } = featureLines(mesh,lines,anchors)
  assert.deepEqual(edges(seam),center)
  assert.equal(seam.length,2*center.size)
  assert.deepEqual(lines,original)
  const all = edges(lines)
  for (const e of edges(details)) {
    assert.ok(all.has(e))
    assert.ok(!center.has(e))
  }
})

test('welded connectivity survives an exporter duplicating every vertex', () => {
  const { mesh,lines,center } = scaffold()
  const points = new Float32Array(lines.length*3)
  for (let i=0;i<lines.length;i++) points.set(mesh.points.subarray(lines[i]*3,lines[i]*3+3),i*3)
  const expanded = new Uint32Array(lines.length).map((_,i)=>i)
  const { seam } = featureLines({ ...mesh,points },expanded)
  assert.deepEqual(edges(seam.map(i=>lines[i])),center)
})

test('a density peak alone never colors a cheek, ear or detached accessory', () => {
  const { mesh,lines } = scaffold(true)
  for (const eyes of [anchors,anchors.toReversed(),undefined]) {
    assert.equal(featureLines(mesh,lines,eyes).details.length,0)
  }
})

// A skewed grid of closed rings. Only the outside connects to the larger
// sheet. The opening is intentionally offset from the geometric eye center.
function annulus(connected=true) {
  const {mesh,lines} = scaffold()
  const points = [...mesh.points], pairs = [...lines], start = points.length/3
  const steps = 20
  for (let row=0; row<6; row++) {
    for (let j=0; j<steps; j++) {
      const t = 2*Math.PI*j/steps
      const x = (.135+.028*row)*Math.cos(t)
      points.push(.59+x,.085+(.045+.012*row)*Math.sin(t)+.14*x,.16+.08*x)
      const id = start+row*steps+j
      pairs.push(id,start+row*steps+(j+1)%steps)
      if (row) pairs.push(id-steps,id)
    }
  }
  if (connected) pairs.push(start+5*steps,16)
  return {mesh:{points:new Float32Array(points)},lines:new Uint32Array(pairs),start,steps}
}

test('ink stops at a closed edge loop and survives reversed, fully split seams', () => {
  const {mesh,lines,start,steps} = annulus()
  const colors = featureColors(mesh,lines,anchors)
  const patch = colors.slice(start)
  assert.ok(patch.slice(0,4*steps).every(i=>i===2))
  assert.ok(patch.slice(4*steps).every(i=>i===0))
  const reversed = lines.toReversed()
  const points = new Float32Array(reversed.length*3)
  for (let i=0;i<reversed.length;i++) points.set(mesh.points.subarray(reversed[i]*3,reversed[i]*3+3),i*3)
  const ink = featureColors({points},reversed.map((_,i)=>i),anchors.toReversed())
  assert.deepEqual(ink,Uint8Array.from(reversed,i=>colors[i]))
})

test('open strips, detached rings and paths around a cut do not flood the other side', () => {
  for (const detached of [true,false]) {
    const {mesh,lines,start,steps} = annulus(!detached)
    // An extra path from the opening to the main body invalidates the cut.
    const rejoined = detached ? lines : new Uint32Array([...lines,start,15])
    assert.equal(featureLines(mesh,rejoined,anchors).details.length,0)
    const open = []
    for (let h=0;h<lines.length;h+=2) {
      const [a,b] = [lines[h],lines[h+1]]
      if (a>=start && b>=start && a-b===steps-1) continue
      open.push(a,b)
    }
    assert.equal(featureLines(mesh,new Uint32Array(open),anchors).details.length,0)
  }
})

test('uniform scaling, translation and eye order do not move the central guide', () => {
  const { mesh,lines,center } = scaffold(true)
  const shift = [12,-4,3]
  for (const scale of [.001,8,500]) {
    const transform = (v,i) => v*scale + shift[i%3]
    const moved = { ...mesh,points:mesh.points.map(transform) }
    const eyes = anchors.toReversed().map(p=>p.map(transform))
    const { seam } = featureLines(moved,lines,eyes)
    assert.deepEqual(edges(seam),center)
  }
})

test('empty, flat and over-budget geometry return no invented features', () => {
  for (const points of [[],[0,0,0,1,0,0,1,1,0],new Float32Array(3*300000)]) {
    const result = featureLines({ points:new Float32Array(points) },
      points.length ? new Uint32Array([0,1,1,2,2,0]) : new Uint32Array())
    assert.equal(result.seam.length+result.details.length,0)
  }
})
