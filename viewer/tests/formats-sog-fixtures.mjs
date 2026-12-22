// SPDX-License-Identifier: Apache-2.0
import { zipSync } from 'three/addons/libs/fflate.module.js'
import { png } from '../model/pack.mjs'

// A constant-color VP8L stream. All five alphabet trees have one symbol,
// so the pixel payload itself needs zero bits (RFC 9649, section 9.5).
function webp([red, green, blue, alpha]) {
  const riff = Buffer.alloc(34)
  riff.write('RIFF')
  riff.writeUInt32LE(26, 4)
  riff.write('WEBPVP8L', 8)
  riff.writeUInt32LE(13, 16)
  riff[20] = 0x2f
  riff.writeUInt32LE(alpha < 255 ? 1 << 28 : 0, 21)
  let bit = 25 * 8 + 3
  for (const value of [green, red, blue, alpha, 0]) {
    const tree = 5 | (value << 3)
    for (let b = 0; b < 11; b++, bit++) riff[bit >> 3] |= ((tree >> b) & 1) << (bit & 7)
  }
  return riff
}

export function sogArchive(version, { native = false, change } = {}) {
  const count = native ? 1 : 2
  const bands = version === 2 ? 3 : 4
  const terms = bands * (bands + 2)
  const codebook = (...items) => [...items, ...Array(256 - items.length).fill(0)]
  const group = (...names) => ({ files:names.map(name => name + (native ? '.webp' : '.png')) })
  const meta = {
    version, count, model:'antialiased',
    means: { ...group('lo','hi'), mins:[0,0,0], maxs:[Math.log(3),Math.log(2),0] },
    scales: { ...group('scale'), codebook:codebook(Math.log(.24),Math.log(.09),Math.log(.03)) },
    quats: group('rotation'),
    sh0: { ...group('base'), codebook:codebook(1.7,-1.69) },
  }
  const files = {}
  function table(name, pixel) {
    if (native) files[name + '.webp'] = webp(pixel(0))
    else files[name + '.png'] = png(count, 1, pixel)
  }
  for (const name of ['lo', 'hi']) table(name, i => i ? [255,255,0,255] : [0,0,0,255])
  table('rotation', () => [128,128,128,version === 2 ? 252 : 255])
  table('base', i => [0,1,1,i || native ? 255 : 102])
  table('scale', () => [0,1,2,255])
  if (!native) {
    meta.shN = { ...group('palette','ids'), count:2, bands, codebook:codebook(0,.5) }
    table('ids', i => [i,0,0,255])
    files['palette.png'] = png(64 * terms, 1, x => [Number(x === terms),0,0,255])
  }
  change?.(meta, files)
  return zipSync({ 'meta.json':Buffer.from(JSON.stringify(meta)), ...files })
}
