// SPDX-License-Identifier: Apache-2.0
import type { Center, LoadOptions, PrimitiveHint, Profile, Surface } from './api'
import { check, get, integer, limits, type Document } from './gltf'
import type { Draw } from './scene'

export function readCenter(value: Center): Center {
  if (value === 'auto' || value === 'origin') return value
  check(Array.isArray(value) && value.length === 3, 'center')
  // Read each coordinate once, including holes. Never retain or freeze the caller's array.
  const point = [value[0],value[1],value[2]] as const
  check(point.every(Number.isFinite), 'center')
  return Object.freeze(point)
}

// Snapshot potentially mutable host hints together with the incoming bytes.
// Hints are local to one glTF primitive and never reference external resources.
export function snapshot(options: LoadOptions): LoadOptions {
  const { name, view, center = 'auto', wireframe, profile, normalY, primitives } = options
  const { files, format, specularChannel, auxiliaryLines } = options
  check(name === undefined || typeof name === 'string', 'input')
  check(format === undefined || (typeof format === 'string' && /^[a-z0-9]{1,16}$/i.test(format)), 'input')
  check(specularChannel === undefined || ['auto','red','alpha'].includes(specularChannel), 'input')
  check(auxiliaryLines === undefined || ['auto','show','hide'].includes(auxiliaryLines), 'input')
  check(files === undefined || (Array.isArray(files) && files.length <= 512 && files.every(f => f instanceof File)), 'input')
  check(profile === undefined || ['object','portrait','auto'].includes(profile), 'input')
  check(normalY === undefined || ['auto','up','down'].includes(normalY),'input')
  check(wireframe === undefined || wireframe === 'triangles' || wireframe === 'auto', 'input')
  check(primitives === undefined || (Array.isArray(primitives) && primitives.length <= limits.draws), 'input')
  let budget = limits.indices
  return { name, files:files?.slice(), format, specularChannel, auxiliaryLines, view: { ...view }, center: readCenter(center), profile, wireframe, normalY,
    primitives: primitives?.map(({ mesh, primitive, surface, quadPairs }) => {
      if (quadPairs !== undefined) {
        check(quadPairs instanceof Uint32Array && quadPairs.length % 2 === 0, 'input')
        budget -= quadPairs.length
        check(budget >= 0, 'limit')
      }
      return { mesh, primitive, surface, quadPairs:quadPairs?.slice() }
    }) }
}

export function hints(json: Document, options: LoadOptions) {
  const metadata = new Map<object, PrimitiveHint>()
  for (const item of options.primitives ?? []) {
    const mesh = get(json.meshes,integer(item.mesh))
    const p = get(mesh.primitives,integer(item.primitive))
    check(!metadata.has(p), 'input')
    check(item.surface === undefined || ['surface','skin','eye','mouth','cornea'].includes(item.surface),'input')
    metadata.set(p,item)
  }
  return metadata
}

function assign(draw: Draw, role: Surface) {
  if (!draw.hint?.surface) draw.surface = role
}

// Recognize a common *shape*, not a topology, filename, generator or skin tone.
// Require two matching eye-sized solids in the upper front of one continuous
// bust. A host that knows better can force the object profile or label parts.
export function classify(draws: Draw[], requested: LoadOptions['profile']): Profile {
  if (requested === 'object') {
    for (const draw of draws) draw.surface = 'surface'
    return 'object'
  }
  const skin = draws.find(d => d.surface === 'skin')
  const main = skin ?? draws.reduce((a,b) => b.span[1] > a.span[1] ? b : a)
  const [w,h,z] = main.span
  const possible = h > 0 && w/h > .42 && w/h < 1.35 && z/h > .35 && z/h < 1.2 &&
    draws.length <= 20 && main.mesh.triangles > 500
  const eyes = draws.filter(d => d.surface === 'eye')
  if (!eyes.length && possible) {
    const relative = (d:Draw, axis:number) => (d.center[axis] - main.center[axis]) / h
    for (const d of draws) {
      if (d === main || d.hint?.surface || d.material.alpha === 'BLEND' || !d.mesh.triangles) continue
      const [a,b,c] = d.span
      if (a/h < .045 || a/h > .19 || Math.min(b,c)/a < .68 || Math.max(b,c)/a > 1.3) continue
      if (Math.abs(relative(d,0)) < .04 || Math.abs(relative(d,0)) > .22 ||
          relative(d,1) < -.02 || relative(d,1) > .32 || relative(d,2) < .04) continue
      eyes.push(d)
    }
    if (eyes.length === 2) {
      const [l,r] = eyes
      if (Math.abs(relative(l,0)+relative(r,0)) > .04 || Math.abs(relative(l,1)-relative(r,1)) > .035 ||
          Math.abs(relative(l,2)-relative(r,2)) > .05 || Math.abs(l.span[0]/r.span[0]-1) > .2)
        eyes.length = 0
    }
  }
  if (requested !== 'portrait' && !skin && eyes.length !== 2) {
    for (const d of draws) d.surface = 'surface'
    return 'object'
  }
  // Framing alone says nothing about the substance of a surface. Only a
  // detected pair of eyes or an explicit material hint opts into tissue.
  if (eyes.length === 2) {
    assign(main,'skin')
    for (const eye of eyes) assign(eye,'eye')
    for (const d of draws) {
      if (d === main || eyes.includes(d)) continue
      if (d.material.alpha === 'BLEND' && eyes.some(e =>
        Math.hypot(d.center[0]-e.center[0],d.center[1]-e.center[1],d.center[2]-e.center[2]) < .1*e.span[0] &&
        Math.abs(d.span[0]/e.span[0]-1) < .16)) assign(d,'cornea')
      else if (d.center[1] < eyes[0].center[1] && Math.abs(d.center[0]-main.center[0]) < .12*h &&
          d.span[0] < .35*h && d.span[1] < .28*h) assign(d,'mouth')
    }
  }
  return 'portrait'
}
