// SPDX-License-Identifier: Apache-2.0
import { edges, type Geometry } from './geometry'

type Mesh = Pick<Geometry, 'mode' | 'triangles' | 'points' | 'indices' | 'attributes'>

export interface WireTopology {
  lines: Uint32Array
  pairs: number
  source: 'inferred' | 'provided' | 'triangles' | 'limit' | 'invalid'
}

// A bounded, lazy pass per primitive. A larger mesh can still use the ordinary
// triangle wire. No position rounding: close but separate surfaces stay separate.
export const maxTopologyTriangles = 262144

function hash(value: number) {
  const mixed = Math.imul(value ^ (value >>> 16), 0x9e3779b1)
  return mixed ^ (mixed >>> 15)
}

// Weld exact Float32 positions for adjacency only, keeping original indices
// for rendering so the line shader still sees the original UVs and attributes.
export function vertexMap(p: Float32Array, lines: Uint32Array, step = 1) {
  const bits = new Uint32Array(p.buffer, p.byteOffset, p.length)
  const ids = new Uint32Array(p.length / 3)
  const capacity = step === 2 ? lines.length/2 : Math.min(ids.length, lines.length)
  const table = new Uint32Array(1 << Math.ceil(Math.log2(Math.max(2,capacity * 1.6))))
  const mask = table.length - 1
  const word = (i: number) => p[i] === 0 ? 0 : bits[i] // +0 and -0 are equal
  for (let i = 0; i < lines.length; i += step) {
    const v = lines[i]
    if (ids[v]) continue
    const j = v * 3
    let slot = hash(Math.imul(word(j), 73856093) ^ Math.imul(word(j+1), 19349663) ^ word(j+2)) & mask
    for (let probe = 1; ; probe++) {
      const other = table[slot]
      if (!other) {
        ids[v] = table[slot] = v + 1
        break
      }
      const k = (other - 1) * 3
      if (p[j] === p[k] && p[j+1] === p[k+1] && p[j+2] === p[k+2]) {
        ids[v] = other
        break
      }
      if (probe === 64) return
      slot = (slot + probe) & mask
    }
  }

  return { table, ids }
}

function adjacent(mesh: Mesh, lines: Uint32Array) {
  // The three directed sides include every corner as a starting point.
  const mapping = vertexMap(mesh.points, lines, 2)
  if (!mapping) return
  const { table, ids } = mapping
  const mask = table.length - 1
  // 0 = boundary, -1 = inconsistent or nonmanifold, -2 = collapsed.
  // A positive value addresses the opposite half edge, plus one.
  table.fill(0)
  const mate = new Int32Array(lines.length / 2)
  for (let h = 0; h < mate.length; h++) {
    const a = ids[lines[2*h]], b = ids[lines[2*h+1]]
    if (h % 3 === 0) {
      const c = ids[lines[2*h+3]]
      if (a === b || b === c || a === c) {
        // Degenerate triangles can bridge disconnected strips. They don't
        // represent a surface or make a neighboring manifold edge invalid.
        mate.fill(-2, h, h+3)
        h += 2
        continue
      }
    }
    let slot = hash(Math.imul(Math.min(a,b), 73856093) ^ Math.max(a,b)) & mask
    for (let probe = 1; ; probe++) {
      const k = table[slot] - 1
      if (k < 0) {
        table[slot] = h + 1
        break
      }
      const u = ids[lines[2*k]], v = ids[lines[2*k+1]]
      if ((u === a && v === b) || (u === b && v === a)) {
        const stripFlip = mesh.mode === 5 && ((Math.floor(h / 3) ^ Math.floor(k / 3)) & 1) === 1
        mate[h] = k + 1
        const blocked = mate[k] !== 0 || (u === a) !== stripFlip
        mate[k] = blocked ? -1 : h + 1
        break
      }
      if (probe === 64) return
      slot = (slot + probe) & mask
    }
  }
  return { mate, ids }
}

function opposite(h: number) {
  return h % 3 === 0 ? h + 2 : h - 1
}

function rival(score: Uint16Array, h: number) {
  const other = opposite(h)
  return Math.min(score[other] || Infinity, score[opposite(other)] || Infinity)
}

function hardSeam(n: Float32Array, a: number, b: number) {
  if (a === b) return false
  const x = n[a], y = n[a+1], z = n[a+2]
  const u = n[b], v = n[b+1], w = n[b+2]
  const dot = x*u + y*v + z*w
  return dot < 0 || dot*dot < 0.75 * (x*x + y*y + z*z) * (u*u + v*v + w*w)
}

// A-B is the candidate diagonal. C and D are the opposite corners. Unfold
// around A-B to check convexity and compare angles without favoring a longer
// diagonal. A rectangular cell can be very thin, especially near a pole.
function cost(p: Float32Array, a: number, b: number, c: number, d: number) {
  const x = p[a], y = p[a+1], z = p[a+2]
  const u = p[b]-x, v = p[b+1]-y, w = p[b+2]-z
  const l = p[c]-x, m = p[c+1]-y, n = p[c+2]-z
  const r = p[d]-x, s = p[d+1]-y, t = p[d+2]-z
  const ab = u*u + v*v + w*w, ac = l*l + m*m + n*n, ad = r*r + s*s + t*t
  const pc = u*l + v*m + w*n, pd = u*r + v*s + w*t
  const hc = Math.sqrt(ab*ac - pc*pc), hd = Math.sqrt(ab*ad - pd*pd)
  const aligned = Math.min(1, (pc*pd - ab*(l*r + m*s + n*t)) / (hc*hd))
  if (!(aligned > 0.85)) return 0
  const crossing = (pc*hd + pd*hc) / (ab * (hc + hd))
  if (!(crossing > 0.04 && crossing < 0.96)) return 0
  const bc = ab + ac - 2*pc, bd = ab + ad - 2*pd
  const ca = Math.abs((pc*pd - hc*hd) / (ab * Math.sqrt(ac*ad)))
  const cb = Math.abs(((ab-pc)*(ab-pd) - hc*hd) / (ab * Math.sqrt(bc*bd)))
  const cc = Math.abs((ac-pc) / Math.sqrt(ac*bc))
  const cd = Math.abs((ad-pd) / Math.sqrt(ad*bd))
  const worst = Math.max(ca, cb, cc, cd)
  if (!(worst < 0.965)) return 0
  const imbalance = Math.max(Math.abs(2*crossing - 1), Math.abs(hc-hd) / (hc+hd))
  return 1 + Math.round(125*(ca+cb+cc+cd) + 350*worst + 300*imbalance + 600*(1-aligned))
}

// In the opt-in portrait profile, look for an exporter that consistently
// splits cells along the same two local triangle sides. A deformation can
// make such a cell very far from rectangular, even at a sharp expression.
// Work with consecutive ordinals rather than assuming even/odd pairing:
// a single original triangle changes the phase for the entire next block.
function series(mesh: Mesh, lines: Uint32Array, mate: Int32Array, ids: Uint32Array) {
  const n = mesh.triangles
  if (mesh.mode !== 4 || n < 8) return
  const pattern = new Uint8Array(n)
  const frequency = new Uint32Array(10)
  for (let h=0; h<mate.length; h++) {
    const i = Math.floor(h/3), k = mate[h]-1
    if (Math.floor(k/3) !== i+1 || ids[lines[2*opposite(h)]] === ids[lines[2*opposite(k)]]) continue
    pattern[i] = 1 + (h%3)*3 + k%3
    frequency[pattern[i]]++
  }
  const hits = Math.max(...frequency)
  if (hits < n * 0.4) return
  const key = frequency.indexOf(hits)
  const left = Math.floor((key-1)/3), right = (key-1)%3
  const choice = new Uint8Array(n)
  let accepted = 0
  function take(i: number) {
    choice[i] = left + 1
    choice[i+1] = right + 1
    accepted++
  }
  function distance(a: number, b: number) {
    const p = mesh.points
    return (p[a]-p[b])**2 + (p[a+1]-p[b+1])**2 + (p[a+2]-p[b+2])**2
  }
  function balance(i: number) {
    const h = 3*i + left, k = 3*i + 3 + right
    const a = distance(lines[2*h]*3,lines[2*h+1]*3)
    const b = distance(lines[2*opposite(h)]*3,lines[2*opposite(k)]*3)
    return Math.min(a,b) / Math.max(a,b)
  }
  for (let i=0; i<n; i++) {
    if (pattern[i] !== key) continue
    const start = i
    while (pattern[i+1] === key) i++
    const length = i-start+1
    // An uninterrupted run of overlapping candidates describes a fan.
    // Keep its spokes. Two adjacent cells may also share a corner, in
    // which case there is only one way to cover all four triangles.
    if (length === 1) take(start)
    else if (length === 3) { take(start); take(i) }
    else if (length === 2) {
      // Two cuts compete for the middle triangle. A rectangle has equal
      // diagonals at any aspect ratio. Leave exact ties unpaired.
      const a = balance(start), b = balance(i)
      if (a > b) take(start)
      if (b > a) take(i)
    }
  }
  if (accepted >= n * 0.375) return choice
}

function infer(mesh: Mesh, lines: Uint32Array, mate: Int32Array, ids: Uint32Array) {
  const score = new Uint16Array(mate.length)
  const patterns = [new Uint32Array(9), new Uint32Array(9)]
  const order = [0, 0], good = [0, 0], admissible = [0, 0]
  const normals = mesh.attributes?.[1]
  for (let h = 0; h < mate.length; h++) {
    const k = mate[h] - 1
    if (k <= h) continue
    const a = lines[2*h], b = lines[2*h+1]
    const c = lines[2*opposite(h)], d = lines[2*opposite(k)]
    if (normals) {
      const other = 2*k
      const i = ids[lines[other]] === ids[a] ? 0 : 1
      if (hardSeam(normals, a*3, lines[other+i]*3) ||
          hardSeam(normals, b*3, lines[other+1-i]*3)) continue
    }
    score[h] = score[k] = cost(mesh.points, a*3, b*3, c*3, d*3)
  }

  // Exporters sometimes keep each cell's triangles together, even when a
  // shorter diagonal is used. Check both phases. A regular sequence requires
  // consistent local corner indices AND geometric support. A long triangle
  // fan also has a repeated index pattern, but no preferred phase.
  const cells = Math.floor(mesh.triangles / 2)
  if (mesh.mode === 4 && cells >= 4) {
    for (let h = 0; h < mate.length; h++) {
      const k = mate[h] - 1
      const first = Math.floor(h/3)
      if (Math.floor(k/3) !== first + 1) continue
      const phase = first & 1
      order[phase]++
      patterns[phase][(h%3)*3 + k%3]++
      const q = score[h]
      if (q && q <= 850) admissible[phase]++
      if (q && (q <= 390 || (q <= 650 && Math.min(rival(score,h), rival(score,k)) > q+100))) {
        good[phase]++
      }
    }
  }
  const phase = order[0] > 2*order[1] ? 0 : order[1] > 2*order[0] ? 1 : good[0] >= good[1] ? 0 : 1
  const series = good[phase] > 2 * good[1-phase]
  const repeated = order[phase] > 2*order[1-phase] && admissible[phase] >= cells * 0.8
  const regular = order[phase] >= cells * 0.92 && Math.max(...patterns[phase]) >= cells * 0.78 &&
    (repeated || (series && good[phase] >= cells * 0.22))
  const ordered = series && good[phase] >= cells * 0.6
  const choice = new Uint8Array(mesh.triangles)
  faces: for (let i = 0; i < choice.length; i++) {
    let best = Infinity, runner = Infinity, side = 0
    for (let j = 0; j < 3; j++) {
      const h = 3*i + j
      let q = score[h]
      const paired = mate[h] > 0 && Math.floor((mate[h]-1)/3) === i + ((i & 1) === phase ? 1 : -1)
      // Preserve the spokes of a locally symmetric fan, even where the rest
      // of the primitive has a clear export order.
      const tied = paired && Math.abs(rival(score,h) - q) < 8 && Math.abs(rival(score,mate[h]-1) - q) < 8
      if (regular && paired) {
        // Preserve a fold or a collapsed cell, rather than stealing a
        // triangle from its neighbor to complete a different quad.
        if (q && q <= 850 && !tied) choice[i] = j + 1
        continue faces
      }
      if (!q) continue
      if (ordered && paired && !tied) q -= 160
      if (q < best) {
        runner = best
        best = q
        side = j + 1
      } else runner = Math.min(runner, q)
    }
    if (best <= 390 && runner - best >= 75) choice[i] = side
  }
  return choice
}

// A supplied list consists of local triangle ordinals [a,b,c,d,...] referring
// to pairs (a,b), (c,d), ... . Validate the entire list before hiding anything.
function supplied(pairs: Uint32Array, lines: Uint32Array, mate: Int32Array, ids: Uint32Array) {
  const choice = new Uint8Array(mate.length / 3)
  for (let i = 0; i < pairs.length; i += 2) {
    const a = pairs[i], b = pairs[i+1]
    if (a >= choice.length || b >= choice.length || a === b || choice[a] || choice[b]) return
    for (let h = 3*a; h < 3*a+3; h++) {
      const k = mate[h] - 1
      if (Math.floor(k/3) !== b || mate[k] !== h + 1) continue
      const u = ids[lines[2*h]], v = ids[lines[2*h+1]]
      const c = ids[lines[2*opposite(h)]], d = ids[lines[2*opposite(k)]]
      if (c === d || c === u || c === v || d === u || d === v) return
      choice[a] = h % 3 + 1
      choice[b] = k % 3 + 1
      break
    }
    if (!choice[a]) return
  }
  return choice
}

/** Build GL.LINES for a validated geometry. Never change the surface triangles. */
export function wireTopology(mesh: Mesh, pairs?: Uint32Array | 'triangles', portrait = false): WireTopology {
  const lines = edges(mesh)
  const original = (source: WireTopology['source']) => ({ lines, pairs: 0, source })
  if (pairs === 'triangles') return original('triangles')
  if (pairs !== undefined) {
    if (!(pairs instanceof Uint32Array) || pairs.length % 2 || pairs.length > mesh.triangles) {
      return original('invalid')
    }
    if (!pairs.length) return original('provided')
  }
  if (mesh.triangles < 2) return original('triangles')
  if (mesh.triangles > maxTopologyTriangles || mesh.points.length > maxTopologyTriangles * 9) {
    return original('limit')
  }
  const graph = adjacent(mesh, lines)
  if (!graph) return original('limit')
  const { mate, ids } = graph
  const choice = pairs ? supplied(pairs, lines, mate, ids) :
    (portrait && series(mesh, lines, mate, ids)) || infer(mesh, lines, mate, ids)
  if (!choice) return original('invalid')
  let count = 0, offset = 0
  for (let h = 0; h < mate.length; h++) {
    const k = mate[h] - 1
    if (mate[h] === -2 || (k >= 0 && k < h)) continue
    // A diagonal must win by a clear margin for both triangles.
    if (k > h && choice[Math.floor(h/3)] === h%3 + 1 && choice[Math.floor(k/3)] === k%3 + 1) {
      count++
      continue
    }
    lines[offset++] = lines[2*h]
    lines[offset++] = lines[2*h+1]
  }
  return { lines: lines.subarray(0, offset), pairs: count,
    source: pairs ? 'provided' : count ? 'inferred' : 'triangles' }
}
