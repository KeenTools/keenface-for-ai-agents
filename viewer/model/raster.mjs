// SPDX-License-Identifier: Apache-2.0
// Build-time software rasterizer for the Orbit 35 fixture only. Reads our
// final quantized vertices, not the floating-point plans from the workshop.
import { inflateSync } from 'node:zlib'
import { png } from './pack.mjs'

export function orbitParts(glb) {
  const size = glb.readUInt32LE(12)
  const doc = JSON.parse(glb.toString('utf8', 20, 20+size))
  const block = id => {
    const { byteOffset, byteLength } = doc.bufferViews[id]
    return glb.subarray(28+size+byteOffset, 28+size+byteOffset+byteLength)
  }
  const read = (id, Type) => {
    const data = block(doc.accessors[id].bufferView)
    return new Type(data.buffer, data.byteOffset, data.byteLength / Type.BYTES_PER_ELEMENT)
  }
  // pack.mjs emits one IDAT, 8-bit RGBA, no per-row filtering.
  const texture = index => {
    const data = block(doc.images[doc.textures[index].source].bufferView)
    const width = data.readUInt32BE(16), height = data.readUInt32BE(20)
    const pixels = inflateSync(data.subarray(41, 41+data.readUInt32BE(33)))
    return { pixels, width, height }
  }
  return doc.meshes[0].primitives.map(({ attributes, indices, material }) => {
    const { name, normalTexture, pbrMetallicRoughness } = doc.materials[material]
    return {
      name, scale: doc.nodes[0].scale[0]/32767,
      positions: read(attributes.POSITION, Int16Array),
      normals: read(attributes.NORMAL, Int8Array),
      colors: read(attributes.COLOR_0, Uint8Array),
      uv: read(attributes.TEXCOORD_0, Float32Array),
      ids: read(indices, doc.accessors[indices].componentType === 5123 ? Uint16Array : Uint32Array),
      map: name === 'leather' ? texture(normalTexture.index) :
        name === 'optic' ? texture(pbrMetallicRoughness.baseColorTexture.index) : null,
    }
  }).sort((a,b) => Number(a.name === 'glass') - Number(b.name === 'glass'))
}

export function render(parts, camera, shade, paper) {
  const { image_size: [w,h], intrinsics: {fx,fy,cx,cy}, camera_to_world: m } = camera
  // Eight subpixel positions on a rotated grid, each with its own depth.
  // Evaluate the finish once at the centroid of each visible fragment.
  const samples = 8
  const z = new Float32Array(w*h*samples)
  const color = new Uint32Array(w*h*samples), channels = new Uint8Array(color.buffer)
  const rgb = new Uint8ClampedArray(4), packed = new Uint32Array(rgb.buffer)
  const du = new Float64Array(samples), dv = new Float64Array(samples)
  for (const part of parts) {
    const { positions, scale, normals, colors, uv, ids } = part
    const glass = part.name === 'glass'
    const count = positions.length/4
    const x = new Float64Array(count), y = new Float64Array(count), q = new Float64Array(count)
    const n = new Float32Array(count*4)
    for (let i=0; i<count; i++) {
      const j = i*4
      const a = positions[j]*scale-m[0][3], b = positions[j+1]*scale-m[1][3], c = positions[j+2]*scale-m[2][3]
      const dot = k => a*m[0][k] + b*m[1][k] + c*m[2][k]
      // All vertices of the fixture are in front of every camera.
      q[i] = -1/dot(2)
      x[i] = cx + fx*dot(0)*q[i]
      y[i] = cy - fy*dot(1)*q[i]
      for (let k=0; k<3; k++) {
        n[j+k] = (normals[j]*m[0][k]+normals[j+1]*m[1][k]+normals[j+2]*m[2][k])/127
      }
    }
    for (let i=0; i<ids.length; i+=3) {
      const a = ids[i], b = ids[i+1], c = ids[i+2]
      const dx = x[b]-x[a], dy = y[b]-y[a], ex = x[c]-x[a], ey = y[c]-y[a]
      const det = dx*ey-dy*ex
      if (det >= 0) continue
      const left = Math.max(0, Math.floor(Math.min(x[a],x[b],x[c])))
      const right = Math.min(w-1, Math.floor(Math.max(x[a],x[b],x[c])))
      const top = Math.max(0, Math.floor(Math.min(y[a],y[b],y[c])))
      const bottom = Math.min(h-1, Math.floor(Math.max(y[a],y[b],y[c])))
      const maxU = (Math.abs(ey)+Math.abs(ex)) / (-2*det)
      const maxV = (Math.abs(dx)+Math.abs(dy)) / (-2*det)
      for (let k=0; k<samples; k++) {
        const sx = (k+.5)/samples-.5, sy = ((3*k+1)%samples+.5)/samples-.5
        du[k] = (sx*ey-sy*ex)/det
        dv[k] = (sy*dx-sx*dy)/det
      }
      for (let row=top; row<=bottom; row++) for (let col=left; col<=right; col++) {
        const s = col+.5-x[a], t = row+.5-y[a]
        const u = (s*ey-t*ex)/det, v = (t*dx-s*dy)/det
        if (u < -maxU || v < -maxV || u+v>1+maxU+maxV) continue
        const offset = (row*w+col)*samples
        let hits = 0, mask = 0, sumU = 0, sumV = 0
        let red = 0, green = 0, blue = 0
        for (let k=0; k<samples; k++) {
          const ub = u+du[k], vc = v+dv[k]
          if (ub<0 || vc<0 || ub+vc>1) continue
          const depth = q[a]*(1-ub-vc)+q[b]*ub+q[c]*vc
          if (depth <= z[offset+k]) continue
          z[offset+k] = depth
          hits++
          mask |= 1<<k
          sumU += ub
          sumV += vc
          if (glass) {
            const j = (offset+k)*4
            red+=channels[j]
            green+=channels[j+1]
            blue+=channels[j+2]
          }
        }
        if (!hits) continue
        if (glass) {
          rgb[0]=red/hits
          rgb[1]=green/hits
          rgb[2]=blue/hits
        }
        // Perspective-correct interpolation of the surface and baked occlusion.
        const qa = q[a]*(hits-sumU-sumV), qb = q[b]*sumU, qc = q[c]*sumV
        const depth = qa+qb+qc
        const attr = (values,stride,k) =>
          (qa*values[a*stride+k] + qb*values[b*stride+k] + qc*values[c*stride+k])/depth
        shade(rgb,part,attr(uv,2,0),attr(uv,2,1),attr(colors,4,0)/255,
          attr(n,4,0),attr(n,4,1),attr(n,4,2),(cx-col-.5)/fx,(row+.5-cy)/fy)
        rgb[3] = 1
        for (let k=0; k<samples; k++) if (mask & (1<<k)) color[offset+k] = packed[0]
      }
    }
  }
  return png(w,h,(x,y) => {
    let r=0, g=0, b=0, uncovered=samples
    const start = (y*w+x)*4*samples
    for (let k=start; k<start+4*samples; k+=4) {
      r+=channels[k]
      g+=channels[k+1]
      b+=channels[k+2]
      uncovered-=channels[k+3]
    }
    if (uncovered) {
      const bg = paper(camera,x+.5,y+.5)
      r+=bg[0]*uncovered
      g+=bg[1]*uncovered
      b+=bg[2]*uncovered
    }
    // Preserve the continuous background gradient. Seven bits per component
    // on the product keep the embedded PNGs compact, including leather grain.
    const step = uncovered ? 1 : 2
    const channel = sum => Math.min(255,step*Math.round(sum/(step*samples)))
    return [channel(r),channel(g),channel(b)]
  },3)
}
