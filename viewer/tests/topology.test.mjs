// SPDX-License-Identifier: Apache-2.0
import test from 'node:test'
import { strict as assert } from 'node:assert'
import { build } from 'esbuild'

const bundle = await build({
  entryPoints: ['src/topology.ts'], bundle: true, platform: 'node', format: 'esm', write: false,
})
const { wireTopology, maxTopologyTriangles } = await import('data:text/javascript;base64,' +
  Buffer.from(bundle.outputFiles[0].contents).toString('base64'))

function mesh(points, order, mode = 4, normals) {
  const size = order?.length ?? points.length/3
  return {
    points: new Float32Array(points), attributes: [undefined, normals && new Float32Array(normals)],
    indices: order && new Uint32Array(order), mode, triangles: mode === 4 ? size/3 : size-2,
  }
}

const edge = (a,b) => Math.min(a,b) + '/' + Math.max(a,b)
function segments({ lines }) {
  const edges = new Set()
  for (let i = 0; i < lines.length; i += 2) edges.add(edge(lines[i],lines[i+1]))
  return edges
}

const square = [0,0,0, 1,0,0, 1,1,0, 0,1,0]
const split = [0,1,2, 0,2,3]

test('a cell retains its boundary, in lists, triangle strips and fans', () => {
  for (const [indices,mode] of [[split,4], [[0,1,3,2],5], [[0,1,2,3],6]]) {
    const data = mesh(square,indices,mode)
    const result = wireTopology(data)
    assert.equal(result.source,'inferred')
    assert.equal(result.pairs,1)
    assert.equal(result.lines.length,8)
    assert.deepEqual(segments(result),new Set(['0/1','1/2','2/3','0/3']))
    assert.deepEqual([...data.indices],indices)
    assert.deepEqual([...data.points],square)
    assert.equal(wireTopology(data,'triangles').lines.length,12)
  }
  const two = mesh([...square, 3,0,0, 4,0,0, 4,1,0, 3,1,0],
    [0,1,3,2, 2,4, 4,5,7,6],5)
  const result = wireTopology(two)
  assert.equal(result.pairs,2)
  assert.equal(result.lines.length,16)
  assert.ok(!segments(result).has('2/4'), 'degenerate strip connectors are not surface edges')
})

test('split vertices weld across smooth seams, but preserve hard normals and separated sheets', () => {
  const flat = split.flatMap(i=>square.slice(i*3,i*3+3))
  flat[9] = -0
  const normals = Array.from({ length:6 },(_,i)=>i<3 ? [0,0,1] : [0,.1,.99]).flat()
  for (const indices of [undefined,[0,1,2,3,4,5]]) {
    const data = mesh(flat,indices,4,normals)
    const topology = wireTopology(data)
    assert.equal(topology.pairs,1)
    assert.deepEqual(segments(topology),new Set(['0/1','1/2','4/5','3/5']))
    data.attributes[1].set([1,0,0, 1,0,0, 1,0,0],9)
    assert.equal(wireTopology(data).pairs,0)
  }
  const moved = mesh(flat)
  moved.points[11] = 1e-8
  assert.equal(wireTopology(moved).pairs,0)
})

test('preserves folds, concavities, inconsistent winding and nonmanifold junctions', () => {
  const fold = mesh([-1,0,0, 1,0,0, 0,1,0, 0,0,1],[0,1,2, 1,0,3])
  const concave = mesh([0,0,0, 1,0,0, 2,1,0, 2,-1,0],[0,1,2, 1,0,3])
  const reversed = mesh(square,[0,1,2, 2,0,3])
  const junction = mesh([...square, 0,0,1],[...split, 0,2,4])
  for (const data of [fold,concave,reversed,junction]) {
    const result = wireTopology(data)
    assert.equal(result.pairs,0)
    assert.equal(result.source,'triangles')
    assert.ok(segments(result).has(data === fold || data === concave ? '0/1' : '0/2'))
  }
  for (const data of [reversed,junction,mesh(square,[0,1,2, 2,1,0])]) {
    assert.equal(wireTopology(data,new Uint32Array([0,1])).source,'invalid')
  }
})

function grid(w,h,{ shear=0, reorder=false }={}) {
  const points = [], faces = [], expected = new Set()
  for (let y=0;y<=h;y++) for (let x=0;x<=w;x++) {
    points.push(x+shear*y,y,Math.sin(x*.4)*Math.cos(y*.4)*.2)
    const a=x+y*(w+1), b=a+1, d=a+w+1, c=d+1
    if (x<w) expected.add(edge(a,b))
    if (y<h) expected.add(edge(a,d))
    if (x===w || y===h) continue
    if (reorder && (x+y)%2) faces.push([a,b,d],[b,c,d])
    else faces.push([a,b,c],[a,c,d])
  }
  // Separate the halves so consecutive ordinals are no longer useful.
  const indices = reorder ? [...faces.filter((_,i)=>i%2), ...faces.filter((_,i)=>!(i%2))] : faces
  return { data:mesh(points,indices.flat()), expected }
}

test('grid recovery works with short diagonals and with unordered, alternating tessellation', () => {
  for (const config of [{ shear:-.8 },{ reorder:true },{ shear:.2,reorder:true }]) {
    const { data,expected } = grid(23,19,config)
    const result = wireTopology(data)
    assert.equal(result.pairs,23*19)
    assert.deepEqual(segments(result),expected)
    assert.equal(result.lines.length,expected.size*2)
  }
})

test('preserve a crease by default, opt into a consistent split pattern on a posed portrait', () => {
  const points = [], indices = []
  for (let i=0;i<20;i++) {
    for (let j=0;j<4;j++) points.push(square[j*3]+i*2,square[j*3+1], i===9 && j===3 ? 3 : 0)
    indices.push(...split.map(index=>index+4*i))
  }
  const data = mesh(points,indices)
  const result = wireTopology(data)
  assert.equal(result.pairs,19)
  assert.ok(segments(result).has(edge(36,38)))
  const posed = wireTopology(data,undefined,true)
  assert.equal(posed.pairs,20)
  assert.ok(!segments(posed).has(edge(36,38)))
  assert.equal(wireTopology(data,'triangles',true).pairs,0)
})

test('a split sequence can change phase around an isolated triangle', () => {
  // A short three-triangle fan has two possible cuts. Only the last two
  // triangles form a rectangle. The next run starts at an odd ordinal.
  const points = [0,0,0, .5,-.4,0, 1,0,0, 1,1,0, 0,1,0]
  const indices = [0,1,2, 0,2,3, 0,3,4]
  for (let i=0;i<12;i++) {
    for (let j=0;j<4;j++) points.push(square[j*3]+2+i*2,square[j*3+1],0)
    indices.push(...split.map(index=>index+5+4*i))
  }
  const result = wireTopology(mesh(points,indices),undefined,true)
  assert.equal(result.pairs,13)
  assert.ok(segments(result).has(edge(0,2)))
  assert.ok(!segments(result).has(edge(0,3)))
})

test('a latitude grid keeps the triangle fans at both poles', () => {
  for (const [columns,rows] of [[8,8],[32,16],[65,33]]) {
    const points = [0,1,0], indices = [], expected = new Set()
    const south = 1 + columns*(rows-1)
    const vertex = (x,y) => !y ? 0 : y===rows ? south : 1+(y-1)*columns+x%columns
    for (let y=1;y<rows;y++) for (let x=0;x<columns;x++) {
      const theta = x/columns*2*Math.PI, phi = y/rows*Math.PI
      points.push(Math.sin(phi)*Math.cos(theta),Math.cos(phi),Math.sin(phi)*Math.sin(theta))
    }
    points.push(0,-1,0)
    for (let y=0;y<rows;y++) for (let x=0;x<columns;x++) {
      const a=vertex(x,y), b=vertex(x+1,y), c=vertex(x+1,y+1), d=vertex(x,y+1)
      if (a!==b) {
        indices.push(a,b,c)
        expected.add(edge(a,b))
      }
      if (c!==d) indices.push(a,c,d)
      expected.add(edge(a,d))
    }
    for (const portrait of [false,true]) {
      const result = wireTopology(mesh(points,indices),undefined,portrait)
      assert.equal(result.pairs,columns*(rows-2))
      assert.deepEqual(segments(result),expected)
    }
  }
})

test('host pairs resolve ambiguous rhombi and are validated atomically', () => {
  const h = Math.sqrt(3)/2
  const rhombus = mesh([0,0,0, 1,0,0, .5,h,0, .5,-h,0],[0,1,2, 1,0,3])
  assert.equal(wireTopology(rhombus).pairs,0)
  const explicit = wireTopology(rhombus,new Uint32Array([1,0]))
  assert.equal(explicit.source,'provided')
  assert.equal(explicit.pairs,1)
  assert.ok(!segments(explicit).has('0/1'))

  const { data } = grid(3,1)
  const raw = wireTopology(data,'triangles')
  const partial = wireTopology(data,new Uint32Array([1,0]))
  assert.equal(partial.pairs,1)
  assert.ok(segments(partial).has(edge(1,6)), 'other cells were intentionally left unchanged')
  assert.deepEqual(wireTopology(data,new Uint32Array()).lines,raw.lines)
  for (const list of [[0],[0,0],[0,5],[0,1,0,1],[0,1,2,6],[0,1,2,3,4,5,0,1]]) {
    const result = wireTopology(data,new Uint32Array(list))
    assert.equal(result.source,'invalid')
    assert.equal(result.pairs,0)
    assert.deepEqual(result.lines,raw.lines)
  }
})

test('the adjacency budget falls back to the ordinary triangle wire', () => {
  const n = maxTopologyTriangles + 1
  const indices = new Uint32Array(n*3)
  for (let i=0;i<n;i++) indices.set([0,1,2],i*3)
  const result = wireTopology(mesh(square,indices))
  assert.equal(result.source,'limit')
  assert.equal(result.pairs,0)
  assert.equal(result.lines.length,6*n)
})
