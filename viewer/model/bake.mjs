// SPDX-License-Identifier: Apache-2.0
// Bake a soft visibility term into vertex colors. Orthographic depth maps
// over a Fibonacci sphere cost a few seconds at build time and nothing at runtime.
export function bake(parts, samples=64) {
  const res = 384, extent = 5.4, scale = res/extent, w = res*res
  const depth = new Float32Array(w)
  const geometry = parts.map(g => {
    const n = g.p.length/4
    return { g, x:new Float32Array(n), y:new Float32Array(n), z:new Float32Array(n),
      total:new Float32Array(n), visible:new Float32Array(n) }
  })
  for (let s=0; s<samples; s++) {
    const phi = s*Math.PI*(3-Math.sqrt(5)), h = (2*s+1)/samples-1
    const ax = Math.cos(phi), az = Math.sin(phi), r = Math.sqrt(1-h*h)
    const lx = ax*r, lz = az*r
    const sky = .82 + .36*h + 2*Math.max(0,-.55*lx+.777*h+.302*lz)**6
    depth.fill(-1e5)

    for (const {g,x,y,z} of geometry) {
      const p = g.p, ids = g.idx
      for (let i=0; i<x.length; i++) {
        const a = p[4*i]*2.5/32767, b = p[4*i+1]*2.5/32767, c = p[4*i+2]*2.5/32767
        x[i] = (az*a-ax*c)*scale + res/2
        y[i] = (r*b-h*(ax*a+az*c))*scale + res/2
        z[i] = lx*a+h*b+lz*c
      }
      for (let i=0; i<ids.length; i+=3) {
        const a = ids[i], b = ids[i+1], c = ids[i+2]
        const x0=x[a], y0=y[a], z0=z[a]
        const ux=x[b]-x0, uy=y[b]-y0, vx=x[c]-x0, vy=y[c]-y0
        const d = ux*vy-uy*vx
        if (Math.abs(d)<1e-7) continue
        const x1=Math.ceil(Math.min(x0,x[b],x[c])), x2=Math.floor(Math.max(x0,x[b],x[c]))
        const y1=Math.ceil(Math.min(y0,y[b],y[c])), y2=Math.floor(Math.max(y0,y[b],y[c]))
        for (let j=y1; j<=y2; j++) for (let k=x1; k<=x2; k++) {
          const u = ((k-x0)*vy-(j-y0)*vx)/d
          const v = ((j-y0)*ux-(k-x0)*uy)/d
          if (u<0 || v<0 || u+v>1) continue
          const t = z0+(z[b]-z0)*u+(z[c]-z0)*v
          const index = j*res+k
          if (t>depth[index]) depth[index]=t
        }
      }
    }
    for (const {g,x,y,z,total,visible} of geometry) {
      const n = g.n
      for (let i=0; i<x.length; i++) {
        const dot = (n[4*i]*lx + n[4*i+1]*h + n[4*i+2]*lz)/127
        if (dot<=0) continue
        const weight = dot*sky
        total[i]+=weight
        const hit = depth[Math.round(y[i])*res+Math.round(x[i])]
        if (hit-z[i]<.008+.010/dot) visible[i]+=weight
      }
    }
  }
  for (const {g,total,visible} of geometry) {
    for (let i=0;i<total.length;i++) {
      const ao = .19+.81*(visible[i]/(total[i]||1))**1.56
      for (let k=0;k<3;k++) g.c[4*i+k] = Math.round(g.c[4*i+k]*ao)
    }
  }
}
