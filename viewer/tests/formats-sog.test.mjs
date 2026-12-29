// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import test from 'node:test'
import { build } from 'esbuild'
import { png } from '../model/pack.mjs'
import { sogArchive } from './formats-sog-fixtures.mjs'

const source = await build({ entryPoints:['src/media/sog.ts'], bundle:true, platform:'node', format:'esm', write:false })
const { sog } = await import('data:text/javascript;base64,' + Buffer.from(source.outputFiles[0].contents).toString('base64'))
const load = (data, signal = new AbortController().signal) => sog(Uint8Array.from(data).buffer, signal)

for (const version of [2,3]) {
  test('SOG v' + version + ' restores positions, covariance, opacity and packed SH coefficients', async () => {
    const geometry = await load(sogArchive(version))
    try {
      assert.deepEqual([...geometry.getAttribute('position').array], [0,0,0,2,1,0])
      const [x,,,y,,z] = geometry.getAttribute('covariance').array
      assert.ok(Math.abs(x - .24**2) < .00001 && x > y && y > z)
      const [r,g,b,a,,,,opaque] = geometry.getAttribute('color').array
      assert.ok(r > 240 && g < 12 && b < 12)
      assert.equal(a, version === 2 ? 102 : 64)
      assert.equal(opaque, 255)
      assert.equal(geometry.userData.antialiased, true)
      const first = geometry.getAttribute('sphericalHarmonics1')
      const data = new Uint8Array(first.array.buffer)
      assert.equal(data[0], 128)
      assert.equal(data[first.itemSize * 4], 192)
      assert.ok(geometry.hasAttribute('sphericalHarmonics3'))
      assert.ok(!geometry.hasAttribute('sphericalHarmonics4'))
    } finally { geometry.dispose() }
  })
}

test('SOG rejects oversized counts, mismatched images, external files and out-of-range palette labels', async () => {
  for (const [code, change] of [
    ['limit', meta => { meta.count = 1_000_001 }],
    ['format', meta => { meta.version = 9 }],
    ['decode', meta => { meta.means.files[1] = 'https://outside.invalid/high.png' }],
    ['decode', meta => { meta.shN.count = 1 }],
    ['decode', meta => { meta.scales.codebook.pop() }],
    ['decode', (_, files) => { files['scale.png'] = png(3,1,() => [0,1,2,255]) }],
  ]) await assert.rejects(load(sogArchive(2, { change })), { code })
  await assert.rejects(load(sogArchive(3), AbortSignal.abort()), { name:'AbortError' })
})
