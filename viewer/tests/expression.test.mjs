// SPDX-License-Identifier: Apache-2.0
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { build } from 'esbuild'
import validator from 'gltf-validator'
import { expressionStudy } from '../model/expression.mjs'

const entry = await build({
  stdin: { contents: `
    export { parseGLB } from './src/gltf.ts'
    export { scene } from './src/scene.ts'
    export { animation } from './src/animation.ts'
    export { Resources } from './src/resources.ts'
  `, resolveDir: process.cwd() },
  bundle: true, platform: 'node', format: 'esm', write: false,
})
const { parseGLB, scene, animation, Resources } =
  await import('data:text/javascript;base64,' + Buffer.from(entry.outputFiles[0].contents).toString('base64'))
const bytes = expressionStudy()
const file = parseGLB(new Uint8Array(bytes).buffer)
const model = scene(file)

test('expression study is a self-contained, licensed and valid GLB below 3 MiB', async () => {
  assert.ok(Buffer.isBuffer(bytes) && bytes.length < 3*1024**2)
  const { asset, buffers, images } = file.json
  assert.deepEqual(asset.extras, {
    license:'Apache-2.0',
    licenseText:(await readFile(new URL('../LICENSE',import.meta.url),'utf8')).replaceAll('\r\n','\n'),
  })
  assert.ok([...buffers,...images].every(item => item.uri === undefined))
  const report = await validator.validateBytes(bytes)
  assert.deepEqual(report.issues.messages, [])
})

test('the default profile recognizes skin, two eyes, two corneas and the mouth without hints', () => {
  assert.equal(model.profile, 'portrait')
  const parts = role => model.draws.filter(draw => draw.surface === role)
  assert.equal(parts('skin').length, 1)
  assert.equal(parts('mouth').length, 1)
  assert.equal(parts('eye').length, 2)
  assert.equal(parts('cornea').length, 2)
  for (const eye of parts('eye')) {
    const shell = parts('cornea').find(c => Math.sign(c.center[0]) === Math.sign(eye.center[0]))
    assert.equal(shell.material.alpha, 'BLEND')
    assert.ok(shell.span.every((n,i) => n > eye.span[i]))
  }
  for (const mode of ['baseColor','roughness','occlusion']) assert.ok(model.modes.includes(mode))
})

test('every expression moves real vertices, with linked controls and a seamless clip', t => {
  const pool = new Resources()
  t.after(() => pool.dispose())
  const rig = animation(model,pool)
  for (const { definition,mesh } of model.draws) {
    for (const target of definition.targets ?? []) {
      const positions = model.reader.read(target.POSITION,3,mesh.count)
      const normals = model.reader.read(target.NORMAL,3,mesh.count)
      assert.ok(positions.some(x => Math.abs(x) > .001))
      assert.ok(normals.some(x => Math.abs(x) > .001))
    }
  }
  const names = rig.morphs.map(m => m.name)
  const value = name => rig.morphs[names.indexOf(name)].value
  for (const name of ['eyeBlinkLeft','eyeBlinkRight','mouthSmileLeft','mouthSmileRight',
    'eyeLookLeft','eyeLookUp','eyeLookDown','eyeLookRight','browInnerUp','jawOpen']) {
    assert.equal(names.filter(n => n === name).length,1)
    rig.setMorph(names.indexOf(name),.72)
    const linked = [...rig.entries.values()].filter(entry => entry.names.includes(name))
    if (name !== 'browInnerUp') assert.equal(linked.length,2)
    for (const entry of linked) assert.equal(entry.weights[entry.names.indexOf(name)],.72)
    rig.resetMorphs()
    assert.equal(value(name),0)
  }
  assert.equal(rig.clips.length,1)
  rig.setClip(0)
  const start = rig.morphs
  rig.seek(.48)
  assert.ok(value('eyeLookLeft') > .8)
  rig.seek(1.035)
  assert.ok(value('eyeBlinkLeft') > .99 && value('eyeBlinkRight') > .99)
  rig.seek(1.69)
  assert.ok(value('mouthSmileLeft') > .9 && value('jawOpen') > .5)
  rig.seek(rig.clips[0].duration)
  assert.deepEqual(rig.morphs,start)
})
