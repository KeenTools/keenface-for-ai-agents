// SPDX-License-Identifier: Apache-2.0
import {
  CylinderGeometry, Group, Mesh, MeshStandardMaterial, PropertyBinding, Quaternion, QuaternionKeyframeTrack,
  SphereGeometry, Vector3, VectorKeyframeTrack, type KeyframeTrack, type LoadingManager,
} from 'three'
import { BVHLoader } from 'three/addons/loaders/BVHLoader.js'
import { budget, requireInput } from './files'

const up = new Vector3(0,1,0)

function moving(track?: KeyframeTrack) {
  return track?.values.some((v,i,a) => v !== a[i%3])
}

// Some BVHs translate individual joints. A fixed link at the OFFSET would
// disconnect as soon as the first translation key was applied.
function linkMotion(link: Mesh, track: KeyframeTrack, radius: number) {
  const count = track.times.length
  const p = new Float32Array(count*3), s = new Float32Array(count*3), q = new Float32Array(count*4)
  const offset = new Vector3(), rotation = new Quaternion()
  for (let i=0; i<count; i++) {
    offset.fromArray(track.values,i*3)
    const length = Math.max(1e-6 * radius,offset.length())
    offset.multiplyScalar(.5).toArray(p,i*3)
    s[i*3] = s[i*3+2] = radius
    s[i*3+1] = length
    if (offset.lengthSq()) rotation.setFromUnitVectors(up,offset.normalize())
    rotation.toArray(q,i*4)
  }
  return [
    new VectorKeyframeTrack(link.name+'.position',track.times,p),
    new VectorKeyframeTrack(link.name+'.scale',track.times,s),
    new QuaternionKeyframeTrack(link.name+'.quaternion',track.times,q),
  ]
}

export function motion(source: string, manager: LoadingManager, worldTravel: boolean) {
  const frames = /\bMOTION\s+Frames:\s+(\d+)\s+Frame Time:\s+(\S+)/.exec(source)
  requireInput(frames && /^\s*HIERARCHY\s+ROOT\s/.test(source), 'format')
  requireInput(Number(frames[1]) > 0 && Number.isFinite(Number(frames[2])) && Number(frames[2]) > 0)
  const names = new Set<string>(['ENDSITE'])
  function unique(base:string) {
    let name = base
    for (let n=1; names.has(name); n++) name = base+'_'+n
    names.add(name)
    return name
  }
  const normalized = source.replace(/\b(ROOT|JOINT)[ \t]+(\S+)/g, (_, type: string, name: string) => {
    const id = unique(PropertyBinding.sanitizeNodeName(name) || 'Joint')
    budget(names.size-1,512)
    return type + ' ' + id
  })
  budget(Number(frames[1]) * (names.size-1),1_000_000)
  const { skeleton, clip } = new BVHLoader(manager).parse(normalized)
  const tracks = new Map(clip.tracks.map(t=>[t.name,t]))
  const first = skeleton.bones[0]
  const child = first.children[0]
  // A motion reference above a freely translated pelvis is a coordinate
  // system, not an anatomical joint. Keep its transform but omit its glyph.
  const reference = first.children.length === 1 && moving(tracks.get(child.name+'.position')) &&
    (/^root([_-]?motion)?$/i.test(first.name) || /^(hips|pelvis)$/i.test(child.name))
  const anchor = reference ? child : first
  const root = new Group()
  root.name = unique('Motion')
  const position = new Vector3(), rotation = new Quaternion()
  const origin = tracks.get(first.name+'.position')!
  const orientation = tracks.get(first.name+'.quaternion')!
  const pivot = tracks.get(anchor.name+'.position')!
  if (!worldTravel) {
    // Preserve all source keys. A separate parent counters horizontal travel
    // so a long walk stays on stage without removing jumps or crouches.
    const delta = new Float32Array(origin.values.length)
    const initial = new Vector3(), upOffset = new Vector3()
    for (let i=0; i<origin.times.length; i++) {
      position.fromArray(origin.values,i*3)
      if (reference) position.add(upOffset.fromArray(pivot.values,i*3)
        .applyQuaternion(rotation.fromArray(orientation.values,i*4)))
      if (!i) initial.copy(position)
      delta[i*3] = initial.x-position.x
      delta[i*3+2] = initial.z-position.z
    }
    if (delta.some(v=>v!==0)) clip.tracks.push(new VectorKeyframeTrack(root.name+'.position',origin.times,delta))
  }
  // Joint offsets alone can put a complete character flat on its side.
  // Frame the actual first sample, including the root and local rotations.
  for (const bone of skeleton.bones) {
    const p = tracks.get(bone.name+'.position'), q = tracks.get(bone.name+'.quaternion')
    if (p) bone.position.fromArray(p.values)
    if (q) bone.quaternion.fromArray(q.values).normalize()
  }
  const lengths = skeleton.bones.filter(b=>b!==anchor && b.parent)
    .map(b=>b.position.length()).filter(x=>x>0).sort((a,b)=>a-b)
  const radius = (lengths[Math.floor(lengths.length/2)] ?? 1)*.105
  const joint = new SphereGeometry(1,8,6)
  const link = new CylinderGeometry(.3,1,1,8)
  const material = new MeshStandardMaterial({color:0x9caec9})
  for (const bone of skeleton.bones) {
    if (reference && bone===first) continue
    const marker = new Mesh(joint,material)
    marker.scale.setScalar(radius*1.35)
    bone.add(marker)
    if (!bone.parent || bone===anchor) continue
    const track = tracks.get(bone.name+'.position')
    const length = bone.position.length()
    if (!length && !moving(track)) continue
    const segment = new Mesh(link,material)
    const width = Math.min(4*radius,Math.max(radius,length*.085))
    segment.scale.set(width,Math.max(length,1e-6*width),width)
    if (length) segment.quaternion.setFromUnitVectors(up,bone.position.clone().normalize())
    segment.position.copy(bone.position).multiplyScalar(.5)
    if (track && moving(track)) {
      segment.name = unique('Link')
      clip.tracks.push(...linkMotion(segment,track,width))
    }
    bone.parent.add(segment)
  }
  root.add(first)
  clip.name = 'Motion'
  root.animations = [clip]
  return root
}
