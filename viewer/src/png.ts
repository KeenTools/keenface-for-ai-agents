// SPDX-License-Identifier: Apache-2.0
import { check } from './gltf'

// Some image decoders discard RGB at zero alpha even when asked for straight
// pixels. Test a 1x1 PNG [17,64,224,0] through the actual GPU upload path.
export async function losesRGB(gl: WebGL2RenderingContext) {
  const sample = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mMQdHjAAAACyQEyAU/PvQAAAABJRU5ErkJggg=='
  const bytes = Uint8Array.from(atob(sample), c => c.charCodeAt(0))
  const image = await createImageBitmap(new Blob([bytes], { type:'image/png' }),
    { colorSpaceConversion:'none', premultiplyAlpha:'none' })
  const fb = gl.createFramebuffer(), tex = gl.createTexture()
  try {
    check(fb && tex, 'memory')
    gl.bindTexture(gl.TEXTURE_2D,tex)
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,gl.RGBA,gl.UNSIGNED_BYTE,image)
    gl.bindFramebuffer(gl.FRAMEBUFFER,fb)
    gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,tex,0)
    const pixel = new Uint8Array(4)
    gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel)
    return pixel[0] !== 17 || pixel[1] !== 64 || pixel[2] !== 224
  } finally {
    image.close()
    gl.bindFramebuffer(gl.FRAMEBUFFER,null)
    if (fb) gl.deleteFramebuffer(fb)
    if (tex) gl.deleteTexture(tex)
  }
}

function paeth(a: number, b: number, c: number) {
  const l = Math.abs(b-c), u = Math.abs(a-c), d = Math.abs(a+b-2*c)
  return l <= u && l <= d ? a : u <= d ? b : c
}

// Narrow fallback for non-interlaced 8-bit RGBA and gray+alpha PNG.
// Inflate via the platform, accepting exactly the pre-budgeted number of
// scanlines. Two row buffers suffice for all five PNG filters (PNG §9).
export async function straightPNG(bytes: Uint8Array<ArrayBuffer>, width: number, height: number, signal: AbortSignal) {
  const data = new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength)
  const blocks: Uint8Array<ArrayBuffer>[] = []
  let end = false
  for (let p=8, n=0; p+12<=bytes.length; n++) {
    const size = data.getUint32(p), type = data.getUint32(p+4)
    check(n < 65536 && size <= bytes.length-p-12, 'image')
    if (type === 0x49444154) blocks.push(bytes.subarray(p+8,p+8+size))
    if (type === 0x49454e44) { end = true; break }
    p += 12+size
  }
  check(end && blocks.length && bytes[26] === 0 && bytes[27] === 0, 'image')
  const stride = bytes[25] === 6 ? 4 : 2
  const row = width * stride + 1
  const output = new Uint8Array(width*height*4)
  let above = new Uint8Array(row), line = new Uint8Array(row)
  let y = 0, used = 0
  const reader = new Blob(blocks).stream().pipeThrough(new DecompressionStream('deflate')).getReader()
  try {
    for (;;) {
      signal.throwIfAborted()
      const { value,done } = await reader.read()
      if (done) break
      for (let p=0; p<value.length;) {
        check(y < height, 'image')
        const n = Math.min(row-used,value.length-p)
        line.set(value.subarray(p,p+n),used)
        used += n
        p += n
        if (used < row) continue
        const filter = line[0]
        check(filter <= 4, 'image')
        if (filter) for (let j=1;j<row;j++) {
          const a = j>stride ? line[j-stride] : 0
          const b = above[j], c = j>stride ? above[j-stride] : 0
          line[j] += filter === 1 ? a : filter === 2 ? b : filter === 3 ? (a+b)>>1 : paeth(a,b,c)
        }
        if (stride === 4) output.set(line.subarray(1),y*width*4)
        else for (let j=1,i=y*width*4; j<row; j+=2,i+=4) {
          output[i] = output[i+1] = output[i+2] = line[j]
          output[i+3] = line[j+1]
        }
        const previous = above
        above = line
        line = previous
        y++
        used = 0
      }
    }
    check(y === height && !used, 'image')
    return { width, height, pixels: output }
  } finally {
    await reader.cancel().catch(() => {})
  }
}
