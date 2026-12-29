// SPDX-License-Identifier: Apache-2.0
import test from 'node:test'
import { strict as assert } from 'node:assert'
import { build } from 'esbuild'
import { Color } from 'three'
import { panel } from './fixture.mjs'

const entry = await build({
  stdin: { contents: `
    export { parseGLB } from './src/gltf.ts'
    export { scene } from './src/scene.ts'
    export { animation } from './src/animation.ts'
    export { Resources } from './src/resources.ts'
    export { buildObject } from './src/objects.ts'
    export { MeshBasicMaterial } from 'three'
  `, resolveDir:process.cwd() },
  bundle:true, platform:'node', format:'esm', write:false,
})
const {parseGLB,scene,animation,Resources,buildObject,MeshBasicMaterial} =
  await import('data:text/javascript;base64,'+Buffer.from(entry.outputFiles[0].contents).toString('base64'))

// Build the actual vertex attribute on a four-vertex rig. Each vertex lists
// [joint, weight] pairs in the order they appear in consecutive VEC4 sets.
function colors(vertices) {
  const file = panel({maps:false,edit(j,p,w) {
    j.skins = [{joints:[1,2,3,4,5]}]
    j.nodes[0].skin = 0
    j.nodes.push({children:[2,3,4,5]},{},{},{},{})
    j.scenes[0].nodes.push(1)
    for (let set=0; vertices.some(row => row.length > set*4); set++) {
      const joints = new Uint8Array(16), weights = new Float32Array(16)
      vertices.forEach((row,i) => row.slice(set*4,set*4+4).forEach(([joint,weight],k) => {
        joints[4*i+k] = joint
        weights[4*i+k] = weight
      }))
      p.attributes['JOINTS_'+set] = w.accessor(joints,'VEC4')
      p.attributes['WEIGHTS_'+set] = w.accessor(weights,'VEC4')
    }
  }})
  const model = scene(parseGLB(new Uint8Array(file).buffer))
  const pool = new Resources()
  try {
    const rig = animation(model,pool)
    const {object} = buildObject(model,model.draws[0],0,rig,pool.own(new MeshBasicMaterial()),pool,new Map())
    const buffer = object.geometry.getAttribute('jointColor')
    assert.equal(buffer.itemSize,3)
    assert.equal(buffer.count,4)
    return {gpu:!!object.isSkinnedMesh, values:Array.from(buffer.array)}
  } finally { pool.dispose() }
}

const swatch = id => new Color().setHSL((id*.618+.54)%1,.9,.15+.42)
function expectColors(values,...expected) {
  const wanted = expected.flatMap(color => color.toArray())
  assert.equal(values.length,wanted.length)
  values.forEach((v,i) => assert.ok(Math.abs(v-wanted[i])<1e-6,
    'Component '+i+' received '+v+', expected '+wanted[i]))
}

test('GPU skin keeps pure bone colors and blends both sides of a joint', () => {
  const {gpu,values} = colors([
    [[0,1]], [[1,1]], [[0,.5],[1,.5]], [[0,.125],[1,.375],[2,0]],
  ])
  assert.equal(gpu,true)
  expectColors(values,swatch(0),swatch(1),swatch(0).lerp(swatch(1),.5),swatch(0).lerp(swatch(1),.75))
})

test('CPU skin accumulates repeated IDs and every set before normalizing', () => {
  const {gpu,values} = colors([
    [[0,.25],[0,.25],[1,0],[3,0],[0,.5]],
    [[3,0],[0,0],[4,0],[2,0],[1,.4]],
    [[0,.1],[1,.25],[0,.15],[2,0],[1,.5]],
    [[0,.125],[1,.125],[2,.125],[3,.125],[4,.5]],
  ])
  assert.equal(gpu,false)
  const five = swatch(0).add(swatch(1)).add(swatch(2)).add(swatch(3)).multiplyScalar(.125)
    .add(swatch(4).multiplyScalar(.5))
  expectColors(values,swatch(0),swatch(1),swatch(0).lerp(swatch(1),.75),five)
})

test('a vertex with no positive influence is rejected before creating a skin', () => {
  assert.throws(() => colors([[[0,1]],[[1,1]],[[0,0],[1,0]],[[1,1]]]),
    {name:'ViewerError',code:'damaged'})
})
