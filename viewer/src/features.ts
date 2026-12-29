// SPDX-License-Identifier: Apache-2.0
import type { Geometry } from './geometry'
import { maxTopologyTriangles, vertexMap } from './topology'

type Mesh = Pick<Geometry, 'points'>
type Eyes = readonly (readonly number[])[]

// Work in the neutral local frame, independently of the orbit camera. Scale
// the measurements by eye separation, or by the upper part of the silhouette
// when a host has explicitly marked a portrait without separate eyes.
function coordinates(points: Float32Array, ids: Uint32Array, eyes?: Eyes) {
  let top = -Infinity, low = Infinity, front = -Infinity, back = Infinity
  for (let i=0; i<ids.length; i++) if (ids[i] === i+1) {
    top = Math.max(top,points[3*i+1])
    low = Math.min(low,points[3*i+1])
    front = Math.max(front,points[3*i+2])
    back = Math.min(back,points[3*i+2])
  }
  if (!(top > low && front > back)) return
  let left = Infinity, right = -Infinity
  for (let i=0; i<ids.length; i++) if (ids[i] === i+1 && points[3*i+1] >= (top+low)/2) {
    left = Math.min(left,points[3*i])
    right = Math.max(right,points[3*i])
  }
  const width = right-left
  if (!(width > 0)) return
  let x = (left+right)*.5, y = top-width*.66, z = front-width*.25, unit = width*.4
  if (eyes?.length === 2 && eyes.every(v => v.length >= 3 && [v[0],v[1],v[2]].every(Number.isFinite))) {
    const [a,b] = eyes
    const span = Math.abs(a[0]-b[0])
    if (span >= width*.18 && span <= width*.75) {
      x = (a[0]+b[0])*.5
      y = (a[1]+b[1])*.5
      z = (a[2]+b[2])*.5
      unit = span
    }
  }
  const p = new Float32Array(points.length)
  for (let i=0; i<p.length; i+=3) {
    p[i] = (points[i]-x)/unit
    p[i+1] = (points[i+1]-y)/unit
    p[i+2] = (points[i+2]-z)/unit
  }
  return p
}

// One adjacency list for the welded surface. h and h^1 address opposite
// directions along a segment. Preserve the unwelded indices for rendering.
function graph(lines: Uint32Array, ids: Uint32Array) {
  const first = new Int32Array(ids.length).fill(-1)
  const next = new Int32Array(lines.length)
  const degree = new Uint8Array(ids.length)
  const vertex = (h: number) => ids[lines[h]]-1
  for (let h=0; h<lines.length; h++) {
    const i = vertex(h)
    next[h] = first[i]
    first[i] = h
    if (degree[i] < 5) degree[i]++
  }
  return { first,next,degree,vertex }
}

type Graph = ReturnType<typeof graph>

// A path along existing edges is more stable than coloring every edge in a
// central slab. Connect the crown to both sides of the bottom opening. Cost
// grows with lateral drift, but tolerates an off-center nose or chin.
function midline(p: Float32Array, { first,next,vertex }: Graph, colors: Uint8Array) {
  const n = first.length
  let top = -Infinity, low = Infinity, start = -1
  let front = -Infinity, back = Infinity
  for (let i=0; i<n; i++) {
    if (first[i] < 0) continue
    const x = Math.abs(p[3*i]), y = p[3*i+1]
    if (x > .18) continue
    if (y-x > top) { top = y-x; start = i }
    low = Math.min(low,y)
    front = Math.max(front,p[3*i+2])
    back = Math.min(back,p[3*i+2])
  }
  if (start < 0 || top-low < 1) return
  const distance = new Float64Array(n).fill(Infinity)
  const parent = new Int32Array(n).fill(-1)
  // An indexed min-heap keeps at most one entry per vertex.
  const heap = new Uint32Array(n+1), position = new Int32Array(n)
  let size = 0
  function place(index: number, v: number) {
    heap[index] = v
    position[v] = index
  }
  function offer(v: number) {
    let j = position[v] || ++size
    while (j > 1 && distance[v] < distance[heap[j>>1]]) {
      place(j,heap[j>>1])
      j >>= 1
    }
    place(j,v)
  }
  function take() {
    const v = heap[1], last = heap[size--]
    position[v] = -1
    let j = 1
    while (2*j <= size) {
      let child = j*2
      if (child < size && distance[heap[child+1]] < distance[heap[child]]) child++
      if (distance[heap[child]] >= distance[last]) break
      place(j,heap[child])
      j = child
    }
    if (size) place(j,last)
    return v
  }
  distance[start] = 0
  offer(start)
  while (size) {
    const a = take(), i = 3*a
    for (let h = first[a]; h>=0; h=next[h]) {
      const b = vertex(h^1), j = 3*b
      if (position[b] < 0 || Math.abs(p[j]) > .18) continue
      const dx = p[i]-p[j], dy = p[i+1]-p[j+1], dz = p[i+2]-p[j+2]
      const drift = (p[i]+p[j])*.5
      const cost = Math.sqrt(dx*dx+dy*dy+dz*dz) * (1+180*drift*drift) + 5*Math.abs(dx)
      if (distance[a]+cost < distance[b]) {
        distance[b] = distance[a]+cost
        parent[b] = h
        offer(b)
      }
    }
  }
  for (const side of [1,-1]) {
    let best = -Infinity, end = -1
    for (let i=0; i<n; i++) {
      if (parent[i] < 0 || side*(p[3*i+2]-(front+back)*.5) < 0) continue
      const score = side*p[3*i+2] - 3*Math.abs(p[3*i]) - 2*(p[3*i+1]-low)
      if (score > best) { best = score; end = i }
    }
    while (end >= 0 && parent[end] >= 0) {
      const h = parent[end]
      colors[end] = colors[vertex(h)] = 1
      end = vertex(h)
    }
  }
}

// In a regular quad grid the two turns at B in A-B-C share another corner
// with A. Only the continuation straight through B does not. Stop at poles,
// triangles or ambiguous crossings. Each candidate has at most four neighbors.
function opposite(a:number, b:number, {first,next,degree,vertex}:Graph) {
  let out = -1
  turn: for (let h=first[b]; h>=0; h=next[h]) {
    const c = vertex(h^1)
    if (c === a || degree[c] !== 4) continue
    for (let i=first[a]; i>=0; i=next[i]) {
      const d = vertex(i^1)
      if (d === b) continue
      for (let j=first[c]; j>=0; j=next[j]) if (vertex(j^1) === d) continue turn
    }
    if (out >= 0) return -1
    out = h
  }
  return out
}

// Locate the regular bands around the features in eye-span units. Prefer
// the innermost ring of the pinna and the narrow, forward lip roll. The
// lid margin is partway through the band from the socket to the eyelid.
function contours(p:Float32Array, net:Graph) {
  const {next,degree,vertex} = net
  type Ring = { loop:Uint32Array; score:number }
  const candidates:Ring[][] = Array.from({length:6},()=>[])
  const used = new Uint8Array(next.length/2)
  const path = new Uint32Array(512)
  for (let seed=0; seed<next.length; seed+=2) {
    if (used[seed>>1] || degree[vertex(seed)] !== 4) continue
    let h = seed, count = 0
    let x0=Infinity, x1=-Infinity, y0=Infinity, y1=-Infinity, z=0
    while (h>=0 && !used[h>>1] && count<path.length) {
      used[h>>1] = 1
      const a = vertex(h), b = vertex(h^1)
      if (degree[b] !== 4) break
      path[count++] = a
      x0 = Math.min(x0,p[3*a]); x1 = Math.max(x1,p[3*a])
      y0 = Math.min(y0,p[3*a+1]); y1 = Math.max(y1,p[3*a+1])
      z += p[3*a+2]
      h = opposite(a,b,net)
    }
    if (h !== seed || count < 12) continue
    const x = Math.abs(x0+x1)/2, y = (y0+y1)/2, side = Number(x0>0)
    const width = x1-x0, height = y1-y0
    z /= count
    if (x<.2 && y<-.55 && y>-1.8 && z>0 && width>.5 && width<1.5 && height<width*.6)
      candidates[1].push({loop:path.slice(0,count),score:width*.32-z})
    else if (Math.abs(x-.5)<.2 && Math.abs(y)<.2 && z>0 && width>.25 && width<.66 && height<.4)
      candidates[2+side].push({loop:path.slice(0,count),score:width})
    else if (x>.78 && y<.15 && y>-1 && z<-.25 && width<.75 && height>.45 && height<1.9)
      candidates[4+side].push({loop:path.slice(0,count),score:height})
  }
  return candidates.map((rings,i)=>{
    rings.sort((a,b)=>a.score-b.score)
    const lid = i===2 || i===3
    return rings[lid ? Math.round((rings.length-1)*2/3) : 0]?.loop
  })
}

// Only fill a closed loop if it separates a small patch from the main
// surface. Count welded vertices so UV seams never change the area budget.
// An open strip, detached accessory or ambiguous cut gets no guessed color.
function followContours(p:Float32Array, net:Graph, colors:Uint8Array) {
  const {first,next,vertex} = net
  let unique = 0
  for (const edge of first) if (edge >= 0) unique++
  const mark = new Uint8Array(first.length)
  const limit = Math.floor(unique/4)
  if (limit < 2) return
  const queue = new Uint32Array(limit)
  function flood(start:number, side:number) {
    let n = 1
    queue[0] = start
    mark[start] = side
    for (let i=0; i<n; i++) {
      for (let h=first[queue[i]]; h>=0; h=next[h]) {
        const v = vertex(h^1)
        if (mark[v]) {
          if (mark[v] !== 1 && mark[v] !== side) return -1
          continue
        }
        mark[v] = side
        queue[n++] = v
        if (n === limit) return 0
      }
    }
    return n
  }
  for (const ring of contours(p,net)) {
    if (!ring) continue
    mark.fill(0)
    for (const v of ring) mark[v] = 1
    const sides = []
    for (let h=first[ring[0]]; h>=0; h=next[h]) {
      const v = vertex(h^1)
      if (!mark[v]) sides.push(v)
    }
    if (sides.length !== 2) continue
    const a = flood(sides[0],2)
    if (mark[sides[1]]) continue
    const b = flood(sides[1],3)
    if (b < 0 || (a === 0) === (b === 0)) continue
    const inside = a ? 2 : 3
    for (let i=0; i<mark.length; i++) if (mark[i] === 1 || mark[i] === inside) colors[i] = 2
  }
}

/** Guide colors per original vertex: plain, center or feature. Both copies
 * of a split vertex get the same ink, including across texture boundaries. */
export function featureColors(mesh: Mesh, lines: Uint32Array, eyeCenters?: Eyes) {
  if (!lines.length || lines.length > maxTopologyTriangles*6 ||
      mesh.points.length > maxTopologyTriangles*3) return
  const map = vertexMap(mesh.points,lines)
  if (!map) return
  const { ids } = map
  const p = coordinates(mesh.points,ids,eyeCenters)
  if (!p) return
  const net = graph(lines,ids)
  const areas = new Uint8Array(ids.length)
  followContours(p,net,areas)
  midline(p,net,areas)
  for (let i=0; i<ids.length; i++) if (ids[i]) areas[i] = areas[ids[i]-1]
  return areas
}
