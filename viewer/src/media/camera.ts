// SPDX-License-Identifier: Apache-2.0
import { Euler, Matrix4, Quaternion, Vector3, type PerspectiveCamera } from 'three'
import type { Orbit } from '../api'
import type { MediaAppearance, MediaCamera, MediaCameraPose, MediaPoint } from '../media'
import { check } from './files'
import type { Packed } from './splats'

const radians = Math.PI/180
const defaultUp:MediaPoint=Object.freeze([0,1,0])
const clamp = (x:number,min:number,max:number)=>Math.min(max,Math.max(min,x))
const distance = (aspect:number)=>1.12 / Math.sin(Math.atan(Math.tan(19*radians)*Math.min(aspect,1)))
const wrap = (degrees:number)=>((degrees+180)%360+360)%360-180

export interface SplatSpace {
  center:MediaPoint
  scale:number
  pick(camera:PerspectiveCamera,w:number,h:number,x:number,y:number):MediaPoint | null
}

export function source(point:Vector3, {center,scale}:Pick<SplatSpace,'center'|'scale'>):MediaPoint {
  return Object.freeze([point.x/scale+center[0],point.y/scale+center[1],point.z/scale+center[2]])
}

function coordinates(point:MediaPoint):MediaPoint {
  check(Array.isArray(point) && point.length===3,'camera')
  const copy:MediaPoint=[point[0],point[1],point[2]]
  check(copy.every(Number.isFinite),'camera')
  return copy
}

function fitted(point:MediaPoint, space:SplatSpace) {
  const value=new Vector3().fromArray(point).sub(new Vector3().fromArray(space.center)).multiplyScalar(space.scale)
  check(value.length()<=100,'camera')
  return value
}

// Scale first to avoid overflow or underflow on extreme finite vectors.
function unit(point:MediaPoint):MediaPoint {
  const [x,y,z]=coordinates(point)
  const scale=Math.max(Math.abs(x),Math.abs(y),Math.abs(z))
  check(scale>0,'camera')
  return Object.freeze(new Vector3(x/scale,y/scale,z/scale).normalize().toArray())
}

// Navigation uses a right-handed local frame. Project -Z onto the horizon,
// using +Y as the forward reference near the two Z poles.
function frame(up:MediaPoint) {
  if (up===defaultUp) return new Quaternion()
  const y=new Vector3().fromArray(up)
  const z=Math.abs(y.z)>.999999 ? new Vector3(0,-1,0) : new Vector3(0,0,1)
  const x=new Vector3().crossVectors(y,z).normalize()
  return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x,y,z.crossVectors(x,y))).normalize()
}

// Capture the pose before an asynchronous load can yield to the caller.
export function readCamera(pose:MediaCameraPose, fallback=defaultUp):
    {position:MediaPoint|null;direction:MediaPoint;up:MediaPoint;fov:number} {
  if (pose==='center') return {position:null,direction:[0,0,-1],up:fallback,fov:75}
  check(pose && typeof pose==='object' && !Array.isArray(pose) &&
    Reflect.ownKeys(pose).every(key=>key==='position' || key==='direction' || key==='up' || key==='fov'),'camera')
  const {fov=75}=pose
  check(Number.isFinite(fov) && fov>=10 && fov<=120,'camera')
  const up=pose.up===undefined ? fallback : unit(pose.up)
  return {position:coordinates(pose.position),direction:unit(pose.direction),up,fov}
}

// Pick from the same uniformly sampled records as the draw. Test in CSS
// pixels so the tolerance does not change with pixel density or GPU budgets.
export function pickCenter(data:Packed, visible:number, camera:PerspectiveCamera,
  width:number, height:number, x:number, y:number) {
  const view = camera.matrixWorldInverse.elements
  const proj = camera.projectionMatrix.elements
  const fx = width*.5*proj[0], fy = height*.5*proj[5]
  const u = (x-.5)*width, v = (.5-y)*height
  const {pixels,count} = data
  let best=Infinity, id=-1
  for (let i=0;i<visible;i++) {
    const p=Math.floor(i*count/visible)*12
    if (pixels[p+10]<.04) continue
    const a=pixels[p], b=pixels[p+1], c=pixels[p+2]
    const depth=-(a*view[2]+b*view[6]+c*view[10]+view[14])
    if (depth<=camera.near || depth>=camera.far) continue
    const dx = (a*view[0]+b*view[4]+c*view[8]+view[12])*fx/depth-u
    const dy = (a*view[1]+b*view[5]+c*view[9]+view[13])*fy/depth-v
    const d2=dx*dx+dy*dy
    const radius=Math.min(36,8+fx*Math.sqrt(Math.max(pixels[p+4],pixels[p+7],pixels[p+9]))/depth)
    if (d2>radius*radius) continue
    const score=d2+depth*.1
    if (score<best) { best=score; id=p }
  }
  return id<0 ? null : new Vector3().fromArray(pixels,id)
}

export class MediaView implements Orbit {
  yaw=0
  pitch=0
  roll=0
  zoom=1
  panX=0
  panY=0
  private eye?:Vector3
  private fov=38
  private target=new Vector3()
  private custom=false

  private basis:Quaternion

  constructor(private reference=defaultUp) {
    this.basis=frame(reference)
  }

  get up() { return this.reference }

  static fly({position,direction,up,fov}:ReturnType<typeof readCamera>, space:SplatSpace) {
    const view=new MediaView(up)
    view.eye=position ? fitted(position,space) : new Vector3()
    if (position) view.look(new Vector3().fromArray(direction))
    view.fov=fov
    return view
  }

  private look(direction:Vector3) {
    const {x,y,z}=direction.applyQuaternion(this.basis.clone().invert())
    const horizontal=Math.hypot(x,z)
    // At a pole heading is unconstrained. Avoid basing it on rounding noise.
    this.yaw=horizontal>1e-14 ? Math.atan2(-x,-z)/radians : 0
    this.pitch=-Math.atan2(y,horizontal)/radians
  }

  setUp(up:MediaPoint,camera:PerspectiveCamera) {
    this.reference=unit(up)
    this.basis=frame(this.reference)
    this.look(camera.getWorldDirection(new Vector3()))
  }

  private orientation() {
    const angles=new Euler(-this.pitch*radians,this.yaw*radians,this.roll*radians,'YXZ')
    return new Quaternion().setFromEuler(angles).premultiply(this.basis)
  }

  place(camera:PerspectiveCamera, aspect:number, sky:boolean, fly:boolean) {
    camera.aspect=aspect
    camera.fov=sky ? clamp(78/this.zoom,18,115) : this.fov
    camera.updateProjectionMatrix()
    if (sky) {
      camera.position.set(0,0,0)
      camera.rotation.set(-this.pitch*radians,-this.yaw*radians,0,'YXZ')
    } else {
      camera.quaternion.copy(this.orientation())
      if (fly) {
        this.eye ??= new Vector3(0,0,distance(aspect)/this.zoom).applyQuaternion(camera.quaternion).add(this.target)
        camera.position.copy(this.eye)
      } else {
        camera.position.set(0,0,distance(aspect)/this.zoom).applyQuaternion(camera.quaternion).add(this.target)
      }
    }
    camera.updateMatrixWorld()
  }

  snapshot(camera:PerspectiveCamera, space:SplatSpace):MediaCamera {
    return Object.freeze({
      position:source(camera.position,space),
      direction:Object.freeze(camera.getWorldDirection(new Vector3()).toArray()),
      up:this.reference,
      fov:camera.fov,
      pivot:this.custom ? source(this.target,space) : null,
      roll:this.roll,
    })
  }

  // Keep the eye fixed when changing the orbit center or leaving fly mode.
  private aim(camera:PerspectiveCamera) {
    const offset=camera.position.clone().sub(this.target)
    const length=offset.length()
    if (length<.01) { this.zoom=1; return }
    this.look(offset.multiplyScalar(-1/length))
    this.zoom=clamp(distance(camera.aspect)/length,.025,128)
  }

  switchMode(camera:PerspectiveCamera, fly:boolean) {
    if (fly) this.eye=camera.position.clone()
    else { this.eye=undefined; this.fov=38; this.aim(camera) }
  }

  pivot(point:MediaPoint|null, space:SplatSpace, camera:PerspectiveCamera) {
    if (point===null) this.target.set(0,0,0)
    else this.target.copy(fitted(coordinates(point),space))
    this.custom=point!==null
    this.aim(camera)
  }

  rotate(yaw:number,pitch:number) {
    this.yaw=wrap(this.yaw+yaw)
    if (pitch) this.pitch=clamp(this.pitch+pitch,-89.9,89.9)
  }

  dolly(ratio:number,sky:boolean,splat:boolean) {
    if (this.eye) {
      this.move(0,0,-1,Math.log(ratio)*1.5)
      this.zoom=clamp(this.zoom*ratio,.001,1000)
    } else {
      this.zoom=clamp(this.zoom*ratio,sky ? 78/115 : splat ? .025 : .2,sky ? 78/18 : splat ? 128 : 15)
    }
  }

  move(right:number,up:number,back:number,step:number) {
    if (!this.eye) return
    const delta=new Vector3(right,up,back).normalize().applyQuaternion(this.orientation())
    this.eye.addScaledVector(delta,step).clampLength(0,100)
  }
}

const movement = new Set(['KeyW','KeyS','KeyA','KeyD','Space','KeyC'])
const banking = new Set(['KeyQ','KeyE'])

// Movement runs on the viewer's one demand frame. Never install document-wide
// shortcuts or continue flying while a form, another tab or another app has focus.
export function bindFlight(canvas:HTMLCanvasElement, signal:AbortSignal,
  active:()=>{view:MediaView;style:MediaAppearance}|undefined, refresh:()=>void, settled:()=>void) {
  const keys = new Set<string>()
  let last=0
  const held=(code:string)=>Number(keys.has(code))
  function clear() { keys.clear(); last=0 }
  function stop() {
    if (!keys.size) return
    clear()
    settled()
  }
  function step(dt:number) {
    const current=active()
    if (!current || !canvas.matches(':focus') || document.hidden) { clear(); return }
    const {view,style}=current
    if (style.cameraMode==='fly') {
      view.move(held('KeyD')-held('KeyA'),held('Space')-held('KeyC'),held('KeyS')-held('KeyW'),dt*1.35)
    }
    if (!style.horizonLock) view.roll=wrap(view.roll+(held('KeyQ')-held('KeyE'))*dt*75)
  }
  canvas.addEventListener('keydown',e=>{
    if (e.altKey || e.ctrlKey || e.metaKey || !canvas.matches(':focus')) return
    const current=active()
    if (!current || !(current.style.cameraMode==='fly' && movement.has(e.code) ||
        !current.style.horizonLock && banking.has(e.code))) return
    e.preventDefault()
    // A held key can keep repeating after a reset, file swap or focus change.
    // A fresh press is required to start moving the new view.
    if (e.repeat || keys.has(e.code)) return
    keys.add(e.code)
    if (keys.size===1) { last=performance.now(); step(1/40) }
    refresh()
  },{signal})
  canvas.addEventListener('keyup',e=>{
    if (!keys.delete(e.code)) return
    e.preventDefault()
    if (!keys.size) settled()
  },{signal})
  canvas.addEventListener('blur',stop,{signal})
  window.addEventListener('blur',stop,{signal})
  document.addEventListener('visibilitychange',()=>{ if (document.hidden) stop() },{signal})
  signal.addEventListener('abort',clear,{once:true})
  return {
    clear,
    advance(now:number) {
      if (!keys.size) return false
      step(clamp((now-last)/1000,0,.05))
      last=now
      return !!keys.size
    },
  }
}
