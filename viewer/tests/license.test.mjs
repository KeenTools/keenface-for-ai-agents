// SPDX-License-Identifier: Apache-2.0
import test from 'node:test'
import assert from 'node:assert/strict'
import { copyFile, mkdir, mkdtemp, readFile, rmdir, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deflateSync, gzipSync, inflateSync } from 'node:zlib'
import { png, pngChunk } from '../model/pack.mjs'
import { checkDeclaration, checkDirectory, checkModules, checkSample, checkShots, entries } from '../scripts/provenance.mjs'
import { audit, bundledPackages, notices } from '../scripts/licenses.mjs'
import { verifyThreeInput } from '../scripts/bundle.mjs'

test('offline verification tolerates a platform byte and rejects a different embedded asset', () => {
  const original = Buffer.from('one sample')
  function page(data,os) {
    const packed = gzipSync(data.map((b,i)=>i<8?b:b-data[i-8]))
    packed[9] = os
    return '<script data-encoding="delta8-gzip" id="orbit">'+packed.toString('base64')+'</script>'
  }
  const template = checkSample(page(original,10),original)
  assert.equal(checkSample(page(original,3),original),template)
  assert.notEqual(checkSample(page(original,3)+'changed',original),template)
  assert.throws(()=>checkSample(page(original,3).replace('delta8-gzip','gzip'),original),/encoding/)
  assert.throws(()=>checkSample(page(Buffer.from('another'),3),original),/Embedded model/)
})

test('standalone builds use the platform-neutral gzip header for both samples', async () => {
  for (const name of ['Viewer','Match','Expressions','Check']) {
    const html = await readFile(join('dist','KeenFace-'+name+'.html'),'utf8')
    const header = html.match(/data-encoding="delta8-gzip" id="orbit">([A-Za-z0-9+/]{16})/)?.[1]
    assert.ok(header,name)
    assert.equal(Buffer.from(header,'base64')[9],255,name)
  }
})

test('unexpected files and directories block distribution without deleting them',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'glb-output-'))
  const other=join(dir,'extra.js'), folder=join(dir,'unrelated')
  try {
    await assert.rejects(checkDirectory(dir),/Incomplete/)
    await writeFile(other,'keep')
    await assert.rejects(checkDirectory(dir,false),/Unexpected/)
    assert.equal(await readFile(other,'utf8'),'keep')
    await unlink(other)
    await mkdir(folder)
    await assert.rejects(checkDirectory(dir,false),/Unexpected/)
  } finally {
    await unlink(other).catch(e=>{ if (e.code!=='ENOENT') throw e })
    await rmdir(folder).catch(e=>{ if (e.code!=='ENOENT') throw e })
    await rmdir(dir)
  }
})

test('camera, pixel, container and trailing content substitutions fail the offline audit', () => {
  const image = png(30,30,()=>[11,43,77],3)
  const shots = {cameras:{items:[{photo:0}]},photos:[image]}
  const page = (photo=image,cameras=shots.cameras,extra={}) =>
    '<script id="shots">'+JSON.stringify({cameras,photos:[photo.toString('base64')],...extra})+'</script>'
  const pack = data => Buffer.concat([image.subarray(0,33),pngChunk('IDAT',data),image.subarray(-12)])
  const pixels = inflateSync(image.subarray(41,-16))
  const reference = checkShots(page(),shots)
  assert.equal(checkShots(page(pack(deflateSync(pixels,{level:0}))),shots),reference)
  assert.throws(()=>checkShots(page(image,{items:[null]}),shots),/camera data/)
  assert.throws(()=>checkShots(page(image,shots.cameras,{extra:1}),shots),/sample content/)
  const changed = Buffer.from(image)
  changed[16] ^= 1
  assert.throws(()=>checkShots(page(changed),shots),/photo container/)
  const extra = Buffer.concat([image.subarray(41,-16),Buffer.from([0])])
  assert.throws(()=>checkShots(page(pack(extra)),shots),/photo pixels/)
  pixels[1]++
  assert.throws(()=>checkShots(page(pack(deflateSync(pixels))),shots),/photo pixels/)
})

test('each entry retains its own third-party notices and isolates the test host', async () => {
  const reviewed = await audit()
  const { license, thirdParty, host } = reviewed
  const [viewer, formats, media, standalone, testHost] = await Promise.all(
    ['viewer','formats','media','standalone','test-host'].map(target => notices(target,reviewed)))
  for (const name of ['core','photo','mcp']) assert.equal(await notices(name,reviewed),viewer)
  for (const text of [viewer,standalone]) assert.match(text,/Copyright 2026 KeenTools\./)
  for (const text of [formats,media,testHost]) assert.doesNotMatch(text,/Copyright 2026 KeenTools\./)
  for (const text of [viewer, formats, media, standalone, testHost]) {
    assert.ok(text.includes(license))
    assert.ok(text.endsWith('\n'))
    assert.doesNotMatch(text, /\*\/|<\/script|\r/i)
  }
  assert.ok(standalone.endsWith(thirdParty))
  assert.match(await notices('three',reviewed), /gl-matrix 3\.4\.4/)
  for (const text of [viewer, formats, media, standalone]) {
    assert.match(text, /Three\.js 0\.188\.0/)
    assert.match(text, /Mapbox/)
    assert.match(text, /Boost Software License - Version 1\.0/)
    assert.match(text, /Real-Time Polygonal-Light Shading with Linearly Transformed Cosines/)
    assert.doesNotMatch(text, /modelcontextprotocol|zod|playwright/i)
  }
  for (const text of [formats, media]) {
    assert.match(text, /Arjun Barrett/)
    assert.match(text, /Photopea/)
    assert.doesNotMatch(text, /gl-matrix/)
  }
  assert.match(formats, /Arseny Kapoulkine/)
  const helper = (await readFile('node_modules/esbuild/LICENSE.md','utf8')).replaceAll('\r\n','\n')
  for (const text of [formats,standalone]) assert.ok(text.includes(helper))
  for (const text of [viewer,media]) assert.doesNotMatch(text,/Evan Wallace/)
  assert.doesNotMatch(formats, /Zstandard|OpenEXR/)
  assert.doesNotMatch(media, /meshoptimizer/)
  for (const name of ['Don McCurdy','Yann Collet','Syoyo Fujita','Industrial Light & Magic']) {
    assert.ok(media.includes(name))
  }
  assert.match(viewer, /gl-matrix 3\.4\.4/)
  assert.doesNotMatch(viewer, /fflate|meshoptimizer|Zstandard|OpenEXR/)
  assert.ok(testHost.endsWith(host))
  assert.doesNotMatch(testHost, /gl-matrix/)
  assert.match(testHost, /content-type 1\.0\.5/)
  assert.match(testHost, /Douglas Christopher Wilson/)
  for (const name of ['viewer','core','photo','standalone','mcp']) {
    assert.deepEqual(bundledPackages(name), ['gl-matrix','three'])
  }
  for (const name of ['formats','media','three']) assert.deepEqual(bundledPackages(name), ['three'])
  for (const name of ['settings','inspector']) assert.deepEqual(bundledPackages(name), [])
  assert.deepEqual(bundledPackages('test-host'), [
    '@modelcontextprotocol/client', '@modelcontextprotocol/core', '@modelcontextprotocol/ext-apps', 'zod',
  ])
  assert.throws(() => bundledPackages('constructor'), /Unknown build target/)
  await assert.rejects(notices('other'), /Unknown build target/)
})

test('Three.js add-ons require reviewed bytes and the correct entry point', async () => {
  const file = 'examples/jsm/libs/meshopt_decoder.module.js'
  const bytes = await readFile(join('node_modules','three',file))
  for (const target of ['formats','standalone']) verifyThreeInput(target,file,bytes)
  for (const target of ['viewer','photo','mcp','media']) {
    assert.throws(() => verifyThreeInput(target,file,bytes),/Unexpected Three/)
  }
  assert.throws(() => verifyThreeInput('formats',file,bytes.subarray(1)),/Changed Three/)
  assert.throws(() => verifyThreeInput('formats','examples/jsm/libs/other.js',bytes),/Unreviewed Three/)
})

test('declarations cannot depend on a development install or private module', async () => {
  await checkDeclaration('sample.d.ts', "export type { ModelInput } from './api.js'")
  for (const body of ["export * from 'three'", "import './missing.js'", "type T = import('gl-matrix').vec3",
    '/// <reference types="three" />']) {
    await assert.rejects(checkDeclaration('sample.d.ts',body), /Unshipped type dependency/)
  }
})

test('the modular runtime shares only the named exports actually in use',async()=>{
  const modules = {
    'three.js':'export { a as Color, b as Light }',
    'viewer.js':"import { Color as c } from './three.js'",
    'media.js':"import { Light } from './three.js'",
  }
  await checkModules(modules)
  await assert.rejects(checkModules({...modules,'media.js':"import { Light } from 'three'"}), /Unexpected import/)
  await assert.rejects(checkModules({...modules,'three.js':'export { a as Color }'}), /runtime exports/)
  await assert.rejects(checkModules({...modules,'settings.js':modules['media.js']}), /Unexpected import/)
})

test('each distributed script carries the applicable notices exactly once', async () => {
  const reviewed = await audit()
  for (const file of ['LICENSE', 'THIRD_PARTY_NOTICES']) {
    assert.ok((await readFile(file)).equals(await readFile(join('dist', file))), file)
  }
  for (const [file,target] of [...[...entries,'three'].map(name => [name+'.js',name]),
    ['KeenFace-Viewer.html','standalone'],['KeenFace-Match.html','standalone'],
    ['KeenFace-Expressions.html','standalone'],['mcp-view.html','mcp']]) {
    const expected = await notices(target,reviewed)
    const output = await readFile(join('dist', file), 'utf8')
    assert.doesNotMatch(output, /TGALoader:/)
    const matches = [...output.matchAll(/\/\*![ \n]*([\s\S]*?)\*\//g)]
    assert.equal(matches.filter(([, text]) => text === expected).length, 1, file)
    assert.equal(output.split(expected).length, 2, file)
    assert.ok(!output.includes('@modelcontextprotocol/'), file)
    if (!bundledPackages(target).length) assert.doesNotMatch(output,/gl-matrix|Three\.js 0\.188\.0/)
    if (target === 'standalone') assert.match(output, /'wasm-unsafe-eval'/)
    if (target === 'mcp') assert.doesNotMatch(output, /'wasm-unsafe-eval'/)
  }
})

// Exercise the audit without changing the checkout, an installed package or a lock.
test('a minimal install can audit both locks and rejects unreviewed changes', async t => {
  const base = await mkdtemp(join(tmpdir(), 'viewer-licenses-'))
  const path = name => join(base, name)
  const dirs = ['examples', 'examples/mcp-apps', 'node_modules', 'node_modules/gl-matrix',
    'node_modules/three', 'node_modules/three/examples', 'node_modules/three/examples/jsm',
    'node_modules/three/examples/jsm/misc']
  const inputs = [
    'LICENSE', 'THIRD_PARTY_NOTICES', 'package.json', 'package-lock.json',
    'examples/mcp-apps/TEST_HOST_NOTICES', 'examples/mcp-apps/package.json',
    'examples/mcp-apps/package-lock.json', 'node_modules/gl-matrix/package.json',
    'node_modules/gl-matrix/LICENSE.md', 'node_modules/three/package.json', 'node_modules/three/LICENSE',
    'node_modules/three/examples/jsm/misc/SculptGL.LICENSE.txt',
  ]
  t.after(async () => {
    await Promise.allSettled(inputs.map(name => unlink(path(name))))
    for (const dir of dirs.reverse()) await rmdir(path(dir)).catch(e => { if (e.code !== 'ENOENT') throw e })
    await rmdir(base)
  })
  for (const dir of dirs) await mkdir(path(dir))
  for (const name of inputs) await copyFile(name, path(name))
  assert.deepEqual((await audit(base)).projects.map(p => p.installed), [2, 0])

  async function changed(name, transform, error) {
    const original = await readFile(path(name), 'utf8')
    await writeFile(path(name), transform(original))
    try { await assert.rejects(audit(base), error) }
    finally { await writeFile(path(name), original) }
  }
  const edit = mutate => text => {
    const data = JSON.parse(text)
    mutate(data)
    return JSON.stringify(data)
  }
  await changed('examples/mcp-apps/package-lock.json', edit(lock => {
    lock.packages['node_modules/unreviewed'] = { dev: true }
  }), /Unreviewed dependency/)
  await changed('package-lock.json', edit(lock => {
    lock.packages['node_modules/esbuild'].integrity = 'changed'
  }), /viewer lock entries/)
  await changed('package.json', edit(pkg => { pkg.license = 'MIT' }), /viewer license/)
  await changed('examples/mcp-apps/package.json', edit(pkg => { pkg.private = false }), /mcp private package/)
  await changed('node_modules/gl-matrix/package.json', edit(pkg => { pkg.version = '0.0.1' }), /gl-matrix version/)
  await changed('node_modules/gl-matrix/LICENSE.md', () => '', /gl-matrix notices/)
  await changed('node_modules/three/LICENSE', () => '', /three notices/)
  await changed('node_modules/three/examples/jsm/misc/SculptGL.LICENSE.txt', () => '', /three notices/)
  await changed('THIRD_PARTY_NOTICES', () => '', /THIRD_PARTY_NOTICES/)
  await changed('examples/mcp-apps/TEST_HOST_NOTICES', () => '', /TEST_HOST_NOTICES/)
  const extra = path('node_modules/extra')
  await mkdir(extra)
  try { await assert.rejects(audit(base), /Undeclared install/) }
  finally { await rmdir(extra) }
  await audit(base)
})
