// SPDX-License-Identifier: Apache-2.0
import { readFileSync } from 'node:fs'
import { mat4, vec3 } from 'gl-matrix'
import { Writer } from './pack.mjs'
import { materials } from './materials.mjs'
import { bake } from './bake.mjs'

export const TAU = 2 * Math.PI
const { cos, sin } = Math

export function workshop() {
  const w = new Writer()
  const finishes = materials(w)
  const sections = new Map()
  const plates = []
  let transform = mat4.create()
  let finish = finishes.silver
  let part

  function at(x,y,z,face,roll,build) {
    const previous = transform
    transform = mat4.translate(mat4.create(), transform, [x,y,z])
    if (face === 'back') mat4.rotateY(transform,transform,Math.PI)
    if (face === 'left') mat4.rotateY(transform,transform,-Math.PI/2)
    if (face === 'right') mat4.rotateY(transform,transform,Math.PI/2)
    if (face === 'up') mat4.rotateX(transform,transform,-Math.PI/2)
    if (face === 'down') mat4.rotateX(transform,transform,Math.PI/2)
    if (roll) mat4.rotateZ(transform,transform,roll)
    build()
    transform = previous
  }

  function paint(name) {
    finish = finishes[name]
    if (!finish) throw Error('Unknown material ' + name)
    if (!sections.has(finish.index)) sections.set(finish.index, {
      p: [], n: [], c: [], uv: [], idx: [], vertices: new Map(),
      min: [32767,32767,32767], max: [-32767,-32767,-32767],
    })
    part = sections.get(finish.index)
  }

  const point = vec3.create(), direction = vec3.create()
  function vertex(x,y,z,nx,ny,nz,u=0,v=0,ao=1) {
    vec3.transformMat4(point,[x,y,z],transform)
    vec3.set(direction, transform[0]*nx + transform[4]*ny + transform[8]*nz,
      transform[1]*nx + transform[5]*ny + transform[9]*nz,
      transform[2]*nx + transform[6]*ny + transform[10]*nz)
    vec3.normalize(direction,direction)
    const p = Array.from(point, n => Math.round(n/2.5 * 32767))
    const n = Array.from(direction, n => Math.round(n * 127))
    const uv = finish.uv ?? [u,v]
    const color = Math.round(Math.min(1,ao)*255)
    const key = [...p,...n,...uv.map(q => Math.round(q*8192)),color].join(',')
    if (part.vertices.has(key)) return part.vertices.get(key)
    if (p.some(x => !Number.isFinite(x) || Math.abs(x)>32767)) throw Error('Point out of bounds')
    for (let k = 0; k < 3; k++) {
      part.min[k] = Math.min(part.min[k],p[k])
      part.max[k] = Math.max(part.max[k],p[k])
    }
    const id = part.p.length/4
    part.p.push(...p,0)
    part.n.push(...n,0)
    part.c.push(color,color,color,255)
    part.uv.push(...uv)
    part.vertices.set(key,id)
    return id
  }

  function tri(a,b,c) {
    if (a !== b && b !== c && c !== a) part.idx.push(a,b,c)
  }

  function join(a,b) {
    for (let i=1; i<a.length; i++) {
      tri(a[i-1],a[i],b[i])
      tri(a[i-1],b[i],b[i-1])
    }
  }

  // Rounded rectangle extruded along local +Z. Smooth chamfers keep highlights
  // continuous as the camera orbits. A separate UV seam runs down the back.
  function box(name,w,h,d,r,b=.008,segments=6) {
    paint(name)
    r = Math.min(r,w/2,h/2)
    b = Math.min(b,r*.96,d*.49)
    const outline = []
    for (let i=0; i<4; i++) {
      const cx = (i===0 || i===3 ? 1:-1)*(w/2-r), cy = (i<2 ? 1:-1)*(h/2-r)
      for (let j=0; j<=segments; j++) {
        const theta = (i + j/segments)*TAU/4
        outline.push([cx,cy,cos(theta),sin(theta)])
      }
    }
    // Extra samples on the body pick up the shadows of the lens and controls.
    const large = w > 3 && (name === 'leather' || name === 'silver')
    const step = d < .05 ? .048 : .078
    if (large) {
      for (let i=outline.length-1; i>=0; i--) {
        const a = outline[i], b = outline[(i+1)%outline.length]
        const n = Math.ceil(Math.hypot(a[0]-b[0],a[1]-b[1])/step)
        for (let j=n-1;j>0;j--) {
          const t = j/n
          outline.splice(i+1,0,[a[0]*(1-t)+b[0]*t,a[1]*(1-t)+b[1]*t,a[2],a[3]])
        }
      }
    }
    outline.push(outline[0])
    function ring(a,z,cap=false) {
      const radius = r+b*(cos(a)-1), nz=sin(a), s=cos(a)
      let length = 0, prev
      return outline.map(([cx,cy,nx,ny]) => {
        const x = cx+nx*radius, y = cy+ny*radius
        if (prev) length += Math.hypot(x-prev[0],y-prev[1])
        prev = [x,y]
        return vertex(x,y,z,nx*s,ny*s,nz,cap ? x : length/.57,cap ? y : -z/.57)
      })
    }
    let previous
    for (const side of [-1,1]) {
      const end = side*d/2
      if (large && side>0 && d<.05) {
        // Evenly sample the exposed plates for baked vertex shading. End each
        // row at the matching point on the existing rounded bevel.
        const cols = Math.ceil((w-2*r)/step), rows = Math.ceil((h-2*r)/step)
        const grid = []
        plates.push({ colors:part.c, grid })
        for (let j=-segments; j<=rows+segments; j++) {
          const k = Math.max(0,Math.min(j,rows))
          const angle = (j-k)*TAU/(4*segments)
          const half = w/2-r+(r-b)*cos(angle)
          const y = (h-2*r)*(k/rows-.5)+(r-b)*sin(angle)
          const row = Array.from({length:cols+1},(_,i)=>{
            const x = half*(2*i/cols-1)
            return vertex(x,y,end,0,0,1,x,y)
          })
          if (grid.length) join(grid.at(-1),row)
          grid.push(row)
        }
      } else {
        const cap = ring(side*TAU/4,end,true)
        const center = vertex(0,0,end,0,0,side)
        for (let i=1; i<cap.length; i++) {
          if (side>0) tri(center,cap[i-1],cap[i])
          else tri(center,cap[i],cap[i-1])
        }
      }
      if (large && side===1) {
        const n=Math.ceil((d-2*b)/.076)
        for (let j=1;j<n;j++) {
          const next = ring(0,(d-2*b)*(j/n-.5))
          join(previous,next)
          previous = next
        }
      }
      const steps = b>.012 ? 3 : 1
      for (let i=0; i<=steps; i++) {
        const a = side * TAU/4 * (side>0 ? i/steps : 1-i/steps)
        const next = ring(a,end + b*(sin(a)-side))
        if (previous) join(previous,next)
        previous = next
      }
    }
  }

  // Profile traverses the outside from back to front and then toward the axis.
  function lathe(name,profile,segments=64,uvRadius=1) {
    paint(name)
    for (let k=1; k<profile.length; k++) {
      const [r0,z0] = profile[k-1], [r1,z1] = profile[k]
      const dr = r1-r0, dz = z1-z0
      const ring = ([r,z,ao=1]) => Array.from({length:segments+1},(_,i) => {
        const c = cos(i*TAU/segments), s = sin(i*TAU/segments)
        return vertex(c*r,s*r,z,c*dz,s*dz,-dr,0.5+c*r/(2*uvRadius),0.5-s*r/(2*uvRadius),ao)
      })
      join(ring(profile[k-1]),ring(profile[k]))
    }
  }

  function cylinder(name,r,z0,z1,b=.008,segments=48) {
    b = Math.min(b,(z1-z0)*.46,r*.45)
    lathe(name,[[r-b,z0,.62],[r,z0+b],[r,z1-b],[r-b,z1],[0,z1]],segments)
  }

  // Faceted knurling, including the top of every tooth.
  function knurl(name,r,depth,z0,z1,count) {
    paint(name)
    for (let i=0; i<count*2; i++) {
      const a = i*Math.PI/count, b = (i+1)*Math.PI/count
      const ra = i%2 ? r : r-depth, rb = i%2 ? r-depth : r
      const nx = sin(b)*rb-sin(a)*ra, ny = cos(a)*ra-cos(b)*rb
      const vtx = (t,rr,z) => vertex(cos(t)*rr,sin(t)*rr,z,nx,ny,0,0,0,rr===r ? 1 : .50)
      join([vtx(a,ra,z0),vtx(b,rb,z0)],[vtx(a,ra,z1),vtx(b,rb,z1)])
      const top = (t,rr) => vertex(cos(t)*rr,sin(t)*rr,z1,0,0,1)
      tri(top(a,ra),top(b,rb),top(i%2 ? a:b,r-depth))
    }
  }

  function line(name,x0,y0,x1,y1,z,width) {
    paint(name)
    const k = width*.5 / Math.hypot(x1-x0,y1-y0)
    const dx=(x1-x0)*k, dy=(y1-y0)*k
    const pt = (x,y,sign,side) => vertex(x+sign*dx-side*dy,y+sign*dy+side*dx,z,0,0,1)
    join([pt(x0,y0,-1,-1),pt(x1,y1,1,-1)],[pt(x0,y0,-1,1),pt(x1,y1,1,1)])
  }

  function finishModel() {
    bake([sections.get(finishes.Finish.index),sections.get(finishes.leather.index)])
    // Filter the finite visibility samples on each flat plate. A single
    // binomial pass leaves the outline, bevel and neighboring parts intact.
    for (const {colors,grid} of plates) {
      const shade = grid.map(row => row.map(i => colors[4*i]))
      for (let y=1; y<grid.length-1; y++) for (let x=1; x<grid[y].length-1; x++) {
        const row = j => shade[j][x-1] + 2*shade[j][x] + shade[j][x+1]
        const i = 4*grid[y][x]
        colors[i] = colors[i+1] = colors[i+2] = Math.round((row(y-1)+2*row(y)+row(y+1))/16)
      }
    }
    w.json.nodes[0].scale = [2.5,2.5,2.5]
    w.json.nodes[0].name = 'Orbit 35'
    w.json.asset.extras = {
      license:'Apache-2.0',
      licenseText:readFileSync(new URL('../LICENSE',import.meta.url),'utf8').replaceAll('\r\n','\n'),
    }
    w.json.meshes[0].name = 'Orbit 35'
    for (const [material,g] of sections) {
      const aligned = (data,byteStride,extra) => {
        const index = w.accessor(data,'VEC3',{ normalized: true, ...extra })
        const a = w.json.accessors[index]
        a.count = data.length/4
        w.json.bufferViews[a.bufferView].byteStride = byteStride
        return index
      }
      const attributes = {
        POSITION: aligned(new Int16Array(g.p),8,{ min:g.min, max:g.max }),
        NORMAL: aligned(new Int8Array(g.n),4),
        TEXCOORD_0: w.accessor(new Float32Array(g.uv),'VEC2'),
        COLOR_0: w.accessor(new Uint8Array(g.c),'VEC4',{ normalized:true }),
      }
      const indices = w.accessor(g.p.length/4 < 65535 ? new Uint16Array(g.idx) : new Uint32Array(g.idx),
        'SCALAR',{},true)
      w.json.meshes[0].primitives.push({attributes,indices,material})
    }
    return w.finish()
  }

  return { at, box, lathe, cylinder, knurl, line, finishModel }
}
