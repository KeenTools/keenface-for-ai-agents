// SPDX-License-Identifier: Apache-2.0
import { expect, test } from '@playwright/test'
import validator from 'gltf-validator'
import { convertModels, examples } from './formats-fixtures.mjs'

test('browser importers produce valid self-contained GLBs from generated models', async ({ page }) => {
  await page.goto('/frame.html')
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.evaluate(() => {
    const create = URL.createObjectURL, revoke = URL.revokeObjectURL
    window.activeURLs = new Set()
    URL.createObjectURL = blob => {
      const url = create.call(URL, blob)
      activeURLs.add(url)
      return url
    }
    URL.revokeObjectURL = url => {
      activeURLs.delete(url)
      revoke.call(URL, url)
    }
  })
  const results = await page.evaluate(convertModels, examples)
  for (const [name, data] of Object.entries(results)) {
    expect(Array.isArray(data), name + ' failed to convert').toBe(true)
    const bytes = Buffer.from(data)
    const { issues } = await validator.validateBytes(bytes)
    expect(issues.numErrors, name + ' ' + JSON.stringify(issues.messages)).toBe(0)
    const doc = JSON.parse(bytes.toString('utf8', 20, 20 + bytes.readUInt32LE(12)))
    expect(doc.buffers, name).toHaveLength(1)
    expect(doc.buffers[0].uri).toBeUndefined()
    for (const image of doc.images ?? []) expect(image.bufferView).toBeDefined()
    const first = doc.meshes[0].primitives[0]
    expect(first.mode ?? 4, name).toBe(name === 'points.ply' ? 0 : 4)
    if (name.endsWith('.ply')) expect(first.attributes.COLOR_0).toBeDefined()
    if (['triangle.obj', 'triangle.fbx', 'binary.fbx'].includes(name)) {
      expect(doc.asset.extras.kfSourceTopology).toEqual({ triangles:1, quads:0, ngons:0 })
      expect(doc.asset.extras.kfImportWarnings).toBeUndefined()
    }
    if (name === 'quad.fbx') {
      expect(doc.asset.extras.kfSourceTopology).toEqual({ triangles:0, quads:1, ngons:0 })
      expect(doc.accessors[first.attributes.POSITION].count).toBe(6)
    }
    if (name === 'polygons.obj') {
      expect(doc.asset.extras.kfSourceTopology).toEqual({ triangles:1, quads:1, ngons:1 })
      expect(doc.asset.extras.kfImportWarnings).toEqual(['missing-mtl'])
      expect(doc.accessors[first.attributes.POSITION].count).toBe(18)
    }
    if (name.endsWith('.stl')) expect(doc.asset.extras?.kfSourceTopology).toBeUndefined()
    if (name === 'triangle.fbx') {
      expect(doc.meshes[0].extras.targetNames).toEqual(['Smile'])
      expect(doc.animations[0].name).toBe('Expression')
      expect(doc.animations[0].channels[0].target.path).toBe('weights')
    }
    if (name === 'binary.fbx') {
      expect(doc.animations).toBeUndefined()
      expect(doc.images).toHaveLength(1)
    }
    if (name === 'triangle.obj') {
      const material = doc.materials[first.material]
      expect(material.name).toBe('Blue')
      expect(material.pbrMetallicRoughness.baseColorTexture).toBeDefined()
      expect(material.normalTexture).toBeDefined()
      expect(doc.images).toHaveLength(2)
    }
    if (name.endsWith('.bvh')) {
      expect(doc.animations[0].name).toBe('Motion')
      expect(doc.animations[0].channels.some(channel =>
        channel.target.path === 'rotation' && doc.nodes[channel.target.node].name === 'Chest')).toBe(true)
    }
  }
  expect(await page.evaluate(() => activeURLs.size)).toBe(0)
  expect(errors).toEqual([])
})

test('OBJ imports tab-separated MTL directives, inline comments and spaces in texture paths', async ({ page }) => {
  await page.goto('/frame.html')
  const { files } = examples.find(input => input.name === 'triangle.obj')
  const mtl = 'newmtl\tBlue\nKd\t1 1 1\nmap_Kd\t../blue paint.png  # color\n'
  const result = await page.evaluate(convertModels, [{ name:'triangle.obj', files:[
    files[0], ['mats/paint.mtl',Buffer.from(mtl).toString('base64')],
    ['blue paint.png',files.find(([name]) => name === 'paint.png')[1]],
  ] }])
  const bytes = Buffer.from(result['triangle.obj'])
  const doc = JSON.parse(bytes.toString('utf8', 20, 20 + bytes.readUInt32LE(12)))
  const material = doc.materials[doc.meshes[0].primitives[0].material]
  expect(material.name).toBe('Blue')
  expect(material.pbrMetallicRoughness.baseColorTexture).toBeDefined()
  expect(doc.images).toHaveLength(1)
})

test('reject missing, remote or private OBJ maps without a browser URL request', async ({ page }) => {
  await page.goto('/frame.html')
  const remote = []
  page.on('request', request => {
    if (request.url().includes('outside.invalid')) remote.push(request.url())
  })
  const results = await page.evaluate(async () => {
    const { formats } = await import('./formats.js')
    const violations = []
    document.addEventListener('securitypolicyviolation', event => violations.push(event.blockedURI))
    const source = 'mtllib file.mtl\nv 0 0 0\nv 1 0 0\nv 0 1 0\nusemtl Skin\nf 1 2 3\n'
    const main = new File([source], 'head.obj')
    const errors = []
    for (const path of ['https://outside.invalid/secret.png', 'missing.png', 'blob:private']) {
      const mtl = new File(['newmtl Skin\nmap_Kd ' + path + '\n'], 'file.mtl')
      try {
        await formats.load(main, { name:main.name, format:'obj', files:[mtl], signal:new AbortController().signal })
      } catch (error) {
        errors.push(error.code)
      }
    }
    for (const path of ['https://outside.invalid/material.mtl', '../outside.mtl', 'ambiguous.mtl']) {
      const obj = new File([source.replace('file.mtl', path)], 'head.obj')
      const files = [new File([''], 'a/ambiguous.mtl'), new File([''], 'b/ambiguous.mtl')]
      try {
        await formats.load(obj, { name:obj.name, format:'obj', files, signal:new AbortController().signal })
      } catch (error) {
        errors.push(error.code)
      }
    }
    return { errors, violations }
  })
  expect(results.errors).toEqual(Array(6).fill('external'))
  expect(results.violations).toEqual([])
  expect(remote).toEqual([])
})

test('an opt-in viewer replaces an OBJ with animated FBX, BVH and PLY points', async ({ page }) => {
  await page.goto('/frame.html')
  const result = await page.evaluate(async inputs => {
    const { formats } = await import('./formats.js')
    const { createViewer } = await import('./viewer.js')
    const viewer = createViewer(document.querySelector('main'), { importers:[formats] })
    try {
      const open = name => {
        const sample = inputs.find(value => value.name === name)
        const files = sample.files.map(([key, data]) => new File([Uint8Array.from(atob(data), c => c.charCodeAt(0))], key))
        return viewer.load(files[0], { files })
      }
      const obj = await open('triangle.obj')
      const polygons = await open('polygons.obj')
      const quad = await open('quad.fbx')
      await open('triangle.fbx')
      const morph = viewer.morphs[0].name
      const expression = viewer.clips[0].name
      const bvh = await open('motion.bvh')
      const clip = viewer.clips[0].name
      viewer.seek(0.05)
      const time = viewer.playback.time
      const points = await open('points.ply')
      return { obj, polygons, quad, morph, expression, bvh, clip, time, points, clips: viewer.clips.length }
    } finally { viewer.destroy() }
  }, examples)
  expect(result.obj.format).toBe('obj')
  expect(result.obj.modes).toContain('normal')
  expect(result.polygons.sourceTopology).toEqual({ triangles:1, quads:1, ngons:1 })
  expect(result.polygons.triangles).toBe(6)
  expect(result.polygons.warnings).toContain('The OBJ material library was unavailable. Showing geometry without its materials.')
  expect(result.quad.sourceTopology).toEqual({ triangles:0, quads:1, ngons:0 })
  expect(result.quad.triangles).toBe(2)
  expect(result.points.sourceTopology).toBeUndefined()
  expect(result.morph).toBe('Smile')
  expect(result.expression).toBe('Expression')
  expect(result.bvh.format).toBe('bvh')
  expect(result.clip).toBe('Motion')
  expect(result.time).toBeCloseTo(0.05)
  expect(result.clips).toBe(0)
  expect(result.points.vertices).toBe(3)
  expect(result.points.triangles).toBe(0)
})
