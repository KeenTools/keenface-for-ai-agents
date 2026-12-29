// SPDX-License-Identifier: Apache-2.0
import * as mat4 from 'gl-matrix/mat4'
import * as vec3 from 'gl-matrix/vec3'
import { check, num } from './gltf'
import type { Scene } from './scene'

import type { Center, Direction, FieldOfView, Orbit, Padding, Profile, View } from './api'
export type { Padding } from './api'

const directions: Record<Direction, [number,number]> = {
  front:[0,0], back:[180,0], left:[-90,0], right:[90,0], top:[0,90], bottom:[0,-90],
}
const degrees = Math.PI / 180
const clamp = (x: number, max: number) => Math.max(-max, Math.min(x, max))
const zero = Object.freeze([0,0,0] as const)

// Rotate a world displacement into camera axes, without translating it or
// rounding a distant pivot to float32 before taking the difference.
function turn({yaw,pitch}: Orbit, [x,y,z]: readonly number[]) {
  const a = yaw*degrees, b = pitch*degrees
  const depth = x*Math.sin(a) + z*Math.cos(a)
  return [x*Math.cos(a)-z*Math.sin(a), y*Math.cos(b)-depth*Math.sin(b), y*Math.sin(b)+depth*Math.cos(b)]
}

function look({ yaw, pitch }: Orbit, distance = 4.8, pivot: vec3 = [0,0,0]) {
  const x = yaw * degrees, y = pitch * degrees
  const camera = [Math.sin(x) * Math.cos(y), Math.sin(y), Math.cos(x) * Math.cos(y)]
  const up = Math.abs(pitch) === 90 ? [0,0,-Math.sign(pitch)] : [0,1,0]
  return mat4.lookAt(mat4.create(),vec3.scaleAndAdd(vec3.create(),pivot,camera,distance),pivot,up)
}

// A normalized scene fits in a sphere of radius sqrt(3). At great distances
// keep the two clip planes distinguishable even at float32 precision.
export function clipDepth(projection: Float32Array, distance: number) {
  const reach = Math.max(2,distance*.01)
  const near = Math.max(.002,distance-reach), far = Math.max(2,distance+reach)
  projection[10] = (far+near)/(near-far)
  projection[14] = 2*near*far/(near-far)
}

// A floor, side panel or back-facing card can be completely invisible from
// +Z. For an axis-aligned plane pick the front of a non-degenerate triangle.
// Leave the conventional +Z view alone for volumetric scenes.
function planarView({ size, draws, triangles }: Scene): View {
  const shortest = Math.min(...size), tolerance = Math.max(...size) * 1e-5
  if (shortest > tolerance) return {}
  if (!triangles) return size[0] + size[1] < tolerance ? { yaw:90 } : {}
  const axis = size[0] === shortest ? 0 : size[1] === shortest ? 1 : 2
  for (const { mesh, model, mirrored } of draws) {
    const point = (i: number) => {
      const j = (mesh.indices ? mesh.indices[i] : i) * 3
      return vec3.transformMat4(vec3.create(), mesh.points.subarray(j,j+3), model)
    }
    for (let i=0; i<Math.min(32,mesh.triangles); i++) {
      const k = mesh.mode === 4 ? 3*i : i
      const a = point(mesh.mode === 6 ? 0 : k), b = point(k+1), c = point(k+2)
      vec3.subtract(b,b,a)
      vec3.subtract(c,c,a)
      const n = vec3.cross(b,b,c)[axis]
      if (!n) continue
      const reverse = mirrored !== (mesh.mode === 5 && i % 2 === 1)
      const sign = (n < 0) !== reverse ? -1 : 1
      if (axis === 1) return { pitch:sign*89.9 }
      return { yaw:axis === 0 ? sign*90 : sign < 0 ? 180 : 0 }
    }
  }
  return {}
}

// Fit actual, transformed vertices, including long thin objects, once per load.
// Keep that projection scale when orbiting so the model doesn't "breathe".
function fit(scene: Scene, view: mat4) {
  let left = Infinity, right = -Infinity, top = -Infinity, bottom = Infinity
  const m = mat4.create()
  for (const draw of scene.draws) {
    mat4.multiply(m, view, draw.model)
    const p = draw.mesh.points
    const { size, indices } = draw.mesh
    for (let j = 0; j < size; j++) {
      const i = (indices ? indices[j] : j) * 3
      const x = p[i], y = p[i + 1], z = p[i + 2]
      const d = -(m[2]*x + m[6]*y + m[10]*z + m[14])
      const u = (m[0]*x + m[4]*y + m[8]*z + m[12]) / d
      const v = (m[1]*x + m[5]*y + m[9]*z + m[13]) / d
      left = Math.min(left, u)
      right = Math.max(right, u)
      bottom = Math.min(bottom, v)
      top = Math.max(top, v)
    }
  }
  check(Number.isFinite(left + right + bottom + top))
  return { cx: (left + right) / 2, cy: (top + bottom) / 2,
    width: Math.max(0.02, right - left), height: Math.max(0.02, top - bottom) }
}

// Enclose each horizontal slice in its own circle about the orbit axis.
// Broad shoulders then leave room for the crown without forcing the whole
// head into a cylinder as wide as the shoulders. Keep only the small envelope.
function portraitFit(scene: Scene, pivot: vec3, pitch: number) {
  const bands = Array.from({length:16},()=>({low:Infinity,high:-Infinity,r2:0}))
  const height = scene.size[1]*scene.scale
  const point = vec3.create()
  for (const {mesh,model} of scene.draws) {
    for (let i=0; i<mesh.size; i++) {
      const k = (mesh.indices ? mesh.indices[i] : i)*3
      vec3.set(point,mesh.points[k],mesh.points[k+1],mesh.points[k+2])
      vec3.transformMat4(point,point,model)
      const band = bands[Math.max(0,Math.min(bands.length-1,Math.floor((point[1]/height+.5)*bands.length)))]
      const x = point[0]-pivot[0], y = point[1]-pivot[1], z = point[2]-pivot[2]
      band.low = Math.min(band.low,y)
      band.high = Math.max(band.high,y)
      band.r2 = Math.max(band.r2,x*x+z*z)
    }
  }
  const s = Math.sin(pitch*degrees), c = Math.cos(pitch*degrees)
  const rings = bands.filter(b=>b.low<=b.high).map(({low,high,r2})=>{
    const r = Math.sqrt(r2)
    return {r, depth:Math.max(low*s,high*s), up:c*high+Math.abs(s)*r, down:-c*low+Math.abs(s)*r}
  })
  const up = Math.max(.01,...rings.map(b=>b.up)), down = Math.max(.01,...rings.map(b=>b.down))
  return (width:number, height:number, focal:number, clearance:number, retreat:number) => {
    // For all yaw angles the maximum of a*sin(yaw)+b*cos(yaw) is hypot(a,b).
    // Solve the horizontal field of view at the tangent of each circle.
    const lateral = Math.hypot(2*focal/width,c)
    const vertical = focal*(up+down)/height
    let distance = clearance
    for (const b of rings) {
      distance = Math.max(distance,b.depth+b.r*lateral,
        b.depth+c*b.r+vertical*Math.max(b.up/up,b.down/down))
    }
    distance *= retreat
    let half = 0, above = 0, below = 0
    for (const b of rings) {
      const d = distance-b.depth, front = d-c*b.r
      half = Math.max(half,focal*b.r/Math.sqrt(front*(d+c*b.r)))
      above = Math.max(above,focal*b.up/front)
      below = Math.max(below,focal*b.down/front)
    }
    return {distance, width:2*half, height:above+below, offset:above-below}
  }
}

export class Camera {
  readonly home: Orbit
  state: Orbit
  fov: FieldOfView = 'auto'
  private readonly homeFOV: FieldOfView
  center: Center = 'auto'
  centerPoint: Scene['worldCenter']
  private readonly automatic: Scene['worldCenter']
  private readonly scale: number
  private readonly clearance: number
  private distance = 4.8
  private pivot?: { delta: number[]; anchor: number[] }
  private readonly portrait?: { pivot: vec3; fit: ReturnType<typeof portraitFit> }
  private readonly frame: ReturnType<typeof fit>

  constructor(scene: Scene, view: View = {}, center: Center = 'auto') {
    if (scene.profile === 'portrait' && scene.size[1] > Math.max(...scene.size)*.35 && scene.size[0] > 0) {
      const { origin } = scene
      const pivot = vec3.length(origin) < .55 ? origin : vec3.create()
      this.portrait = { pivot, fit:portraitFit(scene,pivot,clamp(num(view.pitch ?? 0),89.9)) }
      view = { ...view, yaw:view.yaw ?? 30 }
    } else if (view.yaw === undefined && view.pitch === undefined) view = { ...view, ...planarView(scene) }
    this.setFOV(view.fov ?? 'auto')
    this.homeFOV = this.fov
    this.home = { yaw: num(view.yaw ?? 0) % 360, pitch: clamp(num(view.pitch ?? 0), 89.9),
      zoom: Math.max(this.portrait ? .625 : .2, Math.min(num(view.zoom ?? 1), 8)), panX: 0, panY: 0 }
    this.state = { ...this.home }
    this.frame = this.portrait ? { width:1,height:1,cx:0,cy:0 } : fit(scene, look(this.home))
    this.scale = scene.scale
    this.clearance = Math.hypot(...scene.size)*scene.scale*.5 + .1 +
      (this.portrait ? vec3.length(this.portrait.pivot) : 0)
    this.centerPoint = this.automatic = this.portrait?.pivot === scene.origin ? zero : scene.worldCenter
    this.setCenter(center)
  }

  get profile(): Profile { return this.portrait ? 'portrait' : 'object' }

  // Keep the pivot at its camera-space position when it was selected. At
  // home the two rotations cancel, so even an off-model pivot preserves fit.
  private shift() {
    if (!this.pivot) return zero
    const {delta,anchor} = this.pivot
    const [x,y,z] = turn(this.state,delta).map((v,i)=>anchor[i]-v)
    // If the orbit would pass through the model, retreat along the ray
    // to the pivot so its screen position stays fixed even off axis.
    const dz = Math.max(0,this.distance-this.clearance)
    if (z <= dz) return [x,y,z]
    const depth = this.distance-anchor[2]
    // At or behind the float32 camera plane the ray has no reliable
    // projection. Back up along the optical axis without dividing by it.
    const retreat = depth>1e-7*Math.hypot(...anchor) ? (z-dz)/depth : 0
    return [x+anchor[0]*retreat,y+anchor[1]*retreat,dz]
  }

  setCenter(center: Center) {
    const point = center === 'auto' ? this.automatic : center === 'origin' ? zero : center
    if (center === this.center || (typeof center !== 'string' && typeof this.center !== 'string' &&
        point.every((v,i)=>v === this.centerPoint[i]))) return false
    if (center === 'auto') this.pivot = undefined
    else {
      const delta = point.map((v,i)=>(v-this.automatic[i])*this.scale)
      check(Math.hypot(...delta) < 1e20, 'center')
      const shift = this.shift()
      this.pivot = {delta,anchor:turn(this.state,delta).map((v,i)=>v+shift[i])}
    }
    this.center = center
    this.centerPoint = point
    return true
  }

  setDirection(direction:Direction) {
    check(typeof direction==='string' && Object.hasOwn(directions,direction),'input')
    const [yaw,pitch] = directions[direction]
    this.state = {...this.state,yaw,pitch,panX:0,panY:0}
    if (this.pivot) this.pivot.anchor = turn(this.state,this.pivot.delta)
  }

  setFOV(value:FieldOfView) {
    check(value === 'auto' || Number.isFinite(value) && value >= 10 && value <= 90,'input')
    this.fov = value
  }

  reset() {
    this.fov = this.homeFOV
    this.state = { ...this.home }
    if (this.pivot) this.pivot.anchor = turn(this.home,this.pivot.delta)
  }

  rotate(yaw: number, pitch: number) {
    this.state.yaw = (this.state.yaw + num(yaw)) % 360
    this.state.pitch = clamp(this.state.pitch + num(pitch), 89.9)
  }

  pan(x: number, y: number) {
    this.state.panX = clamp(this.state.panX + num(x), 1.5)
    this.state.panY = clamp(this.state.panY + num(y), 1.5)
  }

  zoom(ratio: number, x: number, y: number) {
    check(num(ratio) > 0, 'input')
    num(x)
    num(y)
    const state = this.state
    const z = Math.max(this.portrait ? .625 : .2, Math.min(state.zoom * ratio, 8))
    const delta = 1 - z / state.zoom
    state.zoom = z
    this.pan((x - state.panX) * delta, (y - state.panY) * delta)
  }

  matrices(w: number, h: number, pad: Padding, intro=0) {
    const pose = this.framing(w,h,pad,intro)
    this.distance = pose.distance
    if (!this.pivot) return pose
    const [x,y,z] = this.shift()
    if (!x && !y && !z) return pose
    const {view,projection} = pose
    view[12] += x
    view[13] += y
    view[14] += z
    const distance = -view[14]
    clipDepth(projection,distance)
    // Cancel only the orbit translation for the existing camera-space light rig.
    const offset = new Float32Array([-x,-y,pose.distance-z])
    return {...pose,distance,offset}
  }

  project({view,projection}: {view: mat4; projection: mat4}, w: number, h: number) {
    const base = this.portrait?.pivot ?? zero
    const delta = this.pivot?.delta ?? zero
    const point = vec3.fromValues(base[0]+delta[0],base[1]+delta[1],base[2]+delta[2])
    const [x,y,z] = vec3.transformMat4(point,point,view)
    if (z < 0) return {
      x:w*.5*(1-projection[0]*x/z-projection[8]),
      y:h*.5*(1+projection[5]*y/z+projection[9]),
    }
  }

  private framing(w: number, h: number, pad: Padding, intro: number) {
    const relativeZoom = this.state.zoom / this.home.zoom
    const { left, top, right, bottom } = pad
    if (this.portrait) {
      const portrait = this.portrait
      // Use the opening pitch for the whole orbit. Neither the focal length
      // nor the lens shift follows the moving silhouette as the user drags.
      const focal = h*(this.fov === 'auto' ? 40 / 24 : .5 / Math.tan(this.fov * degrees / 2))
      const {distance,width,height,offset} = portrait.fit(Math.max(1,w-left-right),
        Math.max(1,h-top-bottom),focal,this.clearance,1+.15*intro)
      const { zoom, panX, panY } = this.state
      const pose = intro ? {...this.state,yaw:this.state.yaw-8*intro} : this.state
      const view = look(pose,distance,portrait.pivot)
      const projection = new Float32Array(16)
      // Narrow frames can put the lens thousands of scene units away.
      // Keep the depth buffer focused on the model, with room for motion.
      const reach = Math.max(4,distance*.01)
      mat4.perspective(projection,2*Math.atan(h/(2*focal*zoom)),w/h,Math.max(.05,distance-reach),distance+reach)
      projection[8] = (right-left)/w - 2*panX
      projection[9] = (top-bottom+offset*zoom)/h + 2*panY
      const x = (w+left-right)/2 + w*panX, y = (h+top-bottom)/2 + h*panY
      return { projection, view, distance, relativeZoom, bounds:{ x,y,width:width*zoom,height:height*zoom } }
    }
    const frame = this.frame
    const fitScale = Math.min(
      Math.max(1, w - left - right) / frame.width, Math.max(1, h - top - bottom) / frame.height)
    // Dolly when changing the lens to maintain the initial framing at
    // the pivot plane. A very wide lens must stay outside the model.
    const focal = this.fov === 'auto' ? fitScale : h * .5 / Math.tan(this.fov * degrees / 2)
    const distance = this.fov === 'auto' ? 4.8 : Math.max(this.clearance,4.8 * focal / fitScale)
    const scale = this.state.zoom * focal * (4.8 / distance)
    const projection = new Float32Array(16)
    mat4.perspective(projection, 2 * Math.atan(h / (2 * this.state.zoom * focal)), w / h, 1, 10)
    if (this.fov !== 'auto') clipDepth(projection,distance)
    projection[8] = (right - left + frame.cx * scale * 2) / w - this.state.panX * 2
    projection[9] = (top - bottom + frame.cy * scale * 2) / h + this.state.panY * 2
    const width = frame.width * scale, height = frame.height * scale
    const x = (w + left - right) / 2 + w * this.state.panX
    const y = (h + top - bottom) / 2 + h * this.state.panY
    return { projection, view: look(this.state,distance), distance, relativeZoom, bounds: { x, y, width, height } }
  }
}
