// SPDX-License-Identifier: Apache-2.0
import {
  Bone, BufferAttribute, BufferGeometry, DiscreteInterpolant, Group, LinearInterpolant, LineBasicMaterial,
  LineSegments, Matrix4, Points, PointsMaterial, QuaternionLinearInterpolant, Skeleton, Vector3, type Object3D,
} from 'three'
import { check, get, integer, limits, num } from './gltf'
import type { Scene } from './scene'
import type { Clip, Morph, Playback } from './api'
import type { Resources } from './resources'

export const stopped: Playback = Object.freeze({ clip:-1, playing:false, time:0, speed:1, loop:true })
export function label(input: unknown, fallback: string) {
  return typeof input === 'string' && input.trim() ? input.trim().slice(0, 256) : fallback
}

// glTF cubic data contains an incoming derivative, a value and an outgoing
// derivative per key. A derivative is expressed per second, even for rotations.
function spline(keys: Float32Array, data: Float32Array, width: number) {
  const result = new Float32Array(width)
  let right = 0
  return (time: number) => {
    while (right && keys[right - 1] > time) right--
    while (right < keys.length && keys[right] <= time) right++
    const a = Math.max(0, right - 1), b = Math.min(keys.length - 1, right)
    const duration = keys[b] - keys[a]
    const t = duration ? (time - keys[a]) / duration : 0
    const t2 = t*t, t3 = t2*t
    for (let i = 0; i < width; i++) {
      const start = (a * 3 + 1) * width + i, end = (b * 3 + 1) * width + i
      result[i] = (2*t3-3*t2+1)*data[start] + (t3-2*t2+t)*duration*data[start+width] +
        (-2*t3+3*t2)*data[end] + (t3-t2)*duration*data[end-width]
    }
    return result
  }
}

function sampler(times: Float32Array, values: Float32Array, interpolation: string, width: number, rotation: boolean) {
  if (interpolation === 'CUBICSPLINE') return spline(times, values, width)
  check(interpolation === 'STEP' || interpolation === 'LINEAR')
  const Interpolant = interpolation === 'STEP' ? DiscreteInterpolant :
    rotation ? QuaternionLinearInterpolant : LinearInterpolant
  const curve = new Interpolant(times, values, width, new Float32Array(width))
  return (time: number) => curve.evaluate(time) as Float32Array
}

type Entry = { node:Object3D; rest:Matrix4; weights:number[]; initial:number[]; names:string[] }
type Control = { name:string; links:{ entry:Entry; index:number }[] }

// Choose in file order. A full-body take listed first can overlap *all*
// the others, even when two of those others can play together. Skip such
// a take until a compatible pair is found. Index membership with one bit
// per clip so scanning many overlapping takes stays bounded.
function simultaneous(clips:Clip[], targets:Set<number>[]) {
  const playable = clips.flatMap((clip,i) => clip.duration > 0 ? [i] : [])
  if (playable.length < 2) return
  const words = Math.ceil(playable.length / 32)
  const members = new Map<number,Uint32Array>()
  playable.forEach((clip,i) => {
    for (const id of targets[clip]) {
      let bits = members.get(id)
      if (!bits) members.set(id,bits = new Uint32Array(words))
      bits[i >>> 5] |= 1 << (i & 31)
    }
  })
  const blocked = new Uint32Array(words)
  const selected:number[] = []
  for (let i=0; i<playable.length; i++) {
    if (blocked[i >>> 5] & (1 << (i & 31))) continue
    const clip = playable[i]
    for (const id of targets[clip]) {
      const bits = members.get(id)!
      for (let j=i >>> 5; j<words; j++) blocked[j] |= bits[j]
    }
    if (!selected.length) {
      let next = i+1
      while (next < playable.length && (blocked[next >>> 5] & (1 << (next & 31)))) next++
      if (next === playable.length) { blocked.fill(0); continue }
    }
    selected.push(clip)
  }
  if (selected.length > 1) return Object.freeze(selected)
}

export interface PoseSnapshot {
  state: Playback
  entries: { id:number; transform:number[]; weights:number[] }[]
}

// Node animations can articulate a rigid object without skin weights. Draw
// the moving hierarchy in that case, but never manufacture vertex weights.
function hierarchy(scene:Scene,entries:Map<number,Entry>,joints:Set<number>,animated:Set<number>,pool:Resources) {
  const {parents} = scene
  const ids = new Set(joints)
  if (!ids.size && animated.size) {
    for (const id of animated) {
      let n:number|undefined = id
      while (n !== undefined && !ids.has(n)) {
        ids.add(n)
        n = parents.get(n)
      }
    }
    for (const [child,parent] of parents) if (animated.has(parent)) ids.add(child)
    if (ids.size < 2) return
  }
  if (!ids.size) return
  const nodes = [...ids].map(id=>getEntry(id))
  function getEntry(id:number) {
    const entry = entries.get(id)
    check(entry)
    return entry.node
  }
  const indices = new Map([...ids].map((id,i)=>[id,i]))
  const edges:number[] = []
  for (const [id,i] of indices) {
    let parent = parents.get(id)
    while (parent!==undefined && !indices.has(parent)) parent = parents.get(parent)
    if (parent!==undefined) edges.push(i,indices.get(parent)!)
  }
  const layer = new Group()
  layer.visible = false
  const positions = new BufferAttribute(new Float32Array(nodes.length*3),3)
  const overlay = {depthTest:false,depthWrite:false,transparent:true}
  const geometry = () => pool.own(new BufferGeometry()).setAttribute('position',positions)
  if (edges.length) {
    const links = new LineSegments(geometry().setIndex(edges),pool.own(new LineBasicMaterial({...overlay,color:0x50c5ff})))
    links.frustumCulled = false
    links.renderOrder = 20
    layer.add(links)
  }
  const tips = new Points(geometry(),pool.own(new PointsMaterial({...overlay,size:5,sizeAttenuation:false,color:0xffca65})))
  tips.frustumCulled = false
  tips.renderOrder = 21
  layer.add(tips)
  let version = -1
  return {layer, update(visible:boolean, revision:number) {
    layer.visible = visible
    if (!visible || version === revision) return
    version = revision
    nodes.forEach((node,i)=>{
      const m = node.matrixWorld.elements
      positions.setXYZ(i,m[12],m[13],m[14])
    })
    positions.needsUpdate = true
  }}
}

export function animation(scene: Scene, pool: Resources) {
  const { reader, worlds, parents, fit } = scene
  const { json } = reader.file
  const joints = new Set<number>()
  for (const id of worlds.keys()) {
    const { skin } = get(json.nodes, id)
    if (skin !== undefined) for (const joint of get(json.skins, skin).joints) joints.add(joint)
  }
  const root = new Group()
  root.matrix.fromArray(fit)
  root.matrixAutoUpdate = false
  const entries = new Map<number, Entry>()
  const controls = new Map<string, Control>()
  let targetCount = 0
  for (const id of worlds.keys()) {
    const def = get(json.nodes, id), parent = parents.get(id)
    const node = joints.has(id) ? new Bone() : new Group()
    node.name = label(def.name, 'Node ' + (id + 1))
    if (def.matrix) node.matrix.fromArray(def.matrix).decompose(node.position, node.quaternion, node.scale)
    else {
      if (def.translation) node.position.fromArray(def.translation)
      if (def.rotation) node.quaternion.fromArray(def.rotation).normalize()
      if (def.scale) node.scale.fromArray(def.scale)
      node.updateMatrix()
    }
    const mesh = def.mesh === undefined ? null : get(json.meshes, def.mesh)
    const count = mesh?.primitives[0]?.targets?.length ?? 0
    targetCount += count
    check(count <= 1024 && targetCount <= 65536, 'limit')
    const initial = def.weights ?? mesh?.weights ?? new Array<number>(count).fill(0)
    check(Array.isArray(initial) && initial.length === count)
    initial.forEach(num)
    const entry: Entry = {node, rest:node.matrix.clone(), weights:initial.slice(), initial, names:[]}
    entries.set(id, entry)
    for (let i = 0; i < count; i++) {
      const raw = mesh?.extras?.targetNames?.[i]
      const name = label(raw, 'Target ' + (i + 1))
      const key = typeof raw === 'string' && raw.trim() ? name : id + '/' + i
      const control = controls.get(key) ?? { name, links:[] }
      control.links.push({entry, index:i})
      controls.set(key, control)
      entry.names.push(name)
    }
    ;(parent === undefined ? root : entries.get(parent)!.node).add(node)
  }
  root.updateMatrixWorld(true)
  const channels = [...controls.values()]
  const skeletons = new Map<number, Skeleton>()
  function skeleton(id: number) {
    const existing = skeletons.get(id)
    if (existing) return existing
    const def = get(json.skins, id)
    const inverse = def.inverseBindMatrices === undefined ? null : reader.read(def.inverseBindMatrices, 16)
    const bones = def.joints.map(n => entries.get(n)!.node as Bone)
    const matrices = bones.map((_, i) => inverse ? new Matrix4().fromArray(inverse, i*16) : new Matrix4())
    const skin = pool.own(new Skeleton(bones, matrices))
    skeletons.set(id, skin)
    return skin
  }

  let trackCount = 0
  const clips: Clip[] = []
  const animations: ((time:number) => void)[][] = []
  const targets:Set<number>[] = [], weightTracks:Set<number>[] = []
  const animated = new Set<number>()
  for (const definition of json.animations ?? []) {
    check(Array.isArray(definition.channels) && Array.isArray(definition.samplers))
    trackCount += definition.channels.length
    check(trackCount <= limits.nodes * 4 && clips.length < 4096, 'limit')
    const tracks: ((time:number) => void)[] = []
    const nodes = new Set<number>(), driven = new Set<number>()
    let duration = 0
    for (const {target, sampler:index} of definition.channels) {
      if (target.node === undefined) continue
      const entry = entries.get(integer(target.node))
      if (!entry) continue
      const { node, weights } = entry
      const { path } = target
      check(['translation','rotation','scale','weights'].includes(path), 'extension')
      nodes.add(target.node)
      if (path !== 'weights') animated.add(target.node)
      else driven.add(target.node)
      const {input, output, interpolation = 'LINEAR'} = get(definition.samplers, index)
      const times = reader.read(input, 1)
      for (let i = 0; i < times.length; i++) check(times[i] >= 0 && (!i || times[i] > times[i-1]))
      const width = path === 'rotation' ? 4 : path === 'weights' ? weights.length : 3
      check(width > 0)
      const columns = path === 'weights' ? 1 : width
      const size = times.length * (interpolation === 'CUBICSPLINE' ? 3 : 1)
      const data = reader.read(output, columns, size * width / columns)
      const read = sampler(times, data, interpolation, width, path === 'rotation')
      duration = Math.max(duration, times[times.length - 1])
      tracks.push(time => {
        const value = read(time)
        if (path === 'weights') {
          for (let i = 0; i < width; i++) weights[i] = value[i]
        } else if (path === 'rotation') node.quaternion.fromArray(value).normalize()
        else (path === 'translation' ? node.position : node.scale).fromArray(value)
      })
    }
    if (!tracks.length) continue
    clips.push(Object.freeze({name:label(definition.name, 'Clip ' + (clips.length+1)), duration}))
    animations.push(tracks)
    targets.push(nodes)
    weightTracks.push(driven)
  }
  Object.freeze(clips)

  const group = simultaneous(clips,targets)
  const groupWeights = new Set<number>()
  for (const clip of group ?? []) for (const id of weightTracks[clip]) groupWeights.add(id)
  const followers: { source:number; target:number; copy:()=>void }[] = []
  function followWeight(source:number, from:number, target:number, to:number) {
    const a=entries.get(source), b=entries.get(target)
    check(a && b && Number.isInteger(from) && Number.isInteger(to) &&
      from>=0 && from<a.weights.length && to>=0 && to<b.weights.length,'animation')
    if (source !== target) followers.push({source,target,copy() { b.weights[to]=a.weights[from] }})
  }

  const state = {...stopped, clip:clips.length ? 0 : -1}
  let revision = 0
  function pose() {
    if (state.activeClips) {
      for (const i of state.activeClips) {
        const time = Math.min(state.time,clips[i].duration)
        for (const track of animations[i]) track(time)
      }
    } else for (const track of animations[state.clip]) track(state.time)
    // Some shells borrow a missing eye-look target. An explicit weights
    // channel on the shell always owns all its slots, even at weight zero.
    const driven = state.activeClips ? groupWeights : weightTracks[state.clip]
    for (const link of followers) if (driven.has(link.source) && !driven.has(link.target)) link.copy()
    revision++
  }
  function resetMorphs() {
    for (const {weights, initial} of entries.values()) for (let i=0; i<weights.length; i++) weights[i] = initial[i]
    revision++
  }
  function restPose() {
    for (const {node, rest} of entries.values()) rest.decompose(node.position, node.quaternion, node.scale)
    resetMorphs()
    delete state.activeClips
    state.playing = false
    state.time = 0
  }
  function setClip(index: number) {
    check(Number.isInteger(index) && clips[index], 'animation')
    restPose()
    state.clip = index
    pose()
  }
  function play(index?:number) {
    if (index !== undefined) setClip(index)
    check(state.clip >= 0, 'animation')
    if (state.time >= clips[state.clip].duration) state.time = 0
    state.playing = clips[state.clip].duration > 0
    pose()
  }
  function playAll() {
    check(group,'animation')
    if (!state.activeClips) {
      restPose()
      state.activeClips = group
      // The longest clip supplies a shared clock for play, seek and loop.
      state.clip = group.reduce((a,b) => clips[b].duration > clips[a].duration ? b : a)
    }
    play()
  }
  function seek(time: number) {
    check(Number.isFinite(time) && state.clip >= 0, 'animation')
    state.time = Math.min(clips[state.clip].duration, Math.max(time, 0))
    pose()
  }
  function advance(delta: number) {
    if (!state.playing || !delta) return false
    const duration = clips[state.clip].duration
    let time = state.time + delta * state.speed
    if (time >= duration) {
      if (state.loop && duration) time %= duration
      else { time = duration; state.playing = false }
    }
    seek(time)
    return !state.playing
  }
  const helper = hierarchy(scene,entries,joints,animated,pool)
  const direction = new Vector3()
  return {
    entries, root, skeleton, helper, state, clips, setClip, restPose, resetMorphs, seek, advance,
    play, playAll, followWeight,
    get canPlayAll() { return !!group },
    get revision() { return revision },
    // The rest pose and a clip at t=0 need not be identical. Keep actual
    // node transforms and all linked weights, including manual overrides.
    snapshot():PoseSnapshot {
      return {
        state:{...state},
        entries:Array.from(entries, ([id,{node,weights}]) => ({
          id, transform:[...node.position.toArray(),...node.quaternion.toArray(),...node.scale.toArray()],
          weights:weights.slice(),
        })),
      }
    },
    restore(saved:PoseSnapshot) {
      check(saved.entries.length === entries.size && (saved.state.clip < 0 || clips[saved.state.clip]))
      const active = saved.state.activeClips
      check(!active || (group && active.length === group.length && active.every((id,i)=>id===group[i])))
      for (const {id,transform,weights} of saved.entries) {
        const entry = entries.get(id)
        check(entry && entry.weights.length === weights.length)
        entry.node.position.fromArray(transform,0)
        entry.node.quaternion.fromArray(transform,3)
        entry.node.scale.fromArray(transform,7)
        for (let i=0; i<weights.length; i++) entry.weights[i] = weights[i]
      }
      delete state.activeClips
      Object.assign(state,saved.state)
      if (active) state.activeClips = group
      revision++
    },
    get morphs(): readonly Morph[] {
      return Object.freeze(channels.map(({name,links}) => {
        const {entry,index} = links[0]
        return Object.freeze({name, value:entry.weights[index], initial:entry.initial[index]})
      }))
    },
    setMorph(index:number, value:number) {
      check(Number.isInteger(index) && channels[index] && Number.isFinite(value) && Math.abs(value) <= 10,'animation')
      for (const target of channels[index].links) target.entry.weights[target.index] = value
      revision++
    },
    setSpeed(speed:number) {
      check(Number.isFinite(speed) && speed >= 0.05 && speed <= 8,'animation')
      state.speed = speed
    },
    setLoop(loop:boolean) { check(typeof loop === 'boolean','animation'); state.loop = loop },
    pause() { state.playing = false },
    offset(center: ArrayLike<number>, index:number) {
      direction.fromArray(center)
      if (direction.lengthSq() < 1e-8) direction.set(Math.cos(index*2.4), Math.sin(index*2.4), 0)
      return direction.normalize().multiplyScalar(.65).clone()
    },
  }
}
export type Rig = ReturnType<typeof animation>
