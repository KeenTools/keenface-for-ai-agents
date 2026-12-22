// SPDX-License-Identifier: Apache-2.0
import * as mat4 from 'gl-matrix/mat4'
import * as quat from 'gl-matrix/quat'
import { clipDepth } from './camera'
import type { Pose } from './port'

// Both endpoints look into -Z. Interpolate the rigid camera on the shortest
// arc, and vary lens shift separately from rotation. Never project a photo
// with an intermediate camera: expose a plate only at a registered endpoint.
export function travel(from:Pose, to:Pose, t:number):Pose {
  if (t <= 0) return from
  if (t >= 1) return to
  const amount = t*t*(3-2*t)
  const mix = (a:number,b:number) => a+(b-a)*amount
  const a = mat4.getRotation(quat.create(),from.view)
  const b = mat4.getRotation(quat.create(),to.view)
  const view = mat4.fromQuat(mat4.create(),quat.slerp(a,a,b,amount))
  const projection = new Float32Array(16)
  for (let i=0;i<16;i++) projection[i]=mix(from.projection[i],to.projection[i])
  const offset = new Float32Array(3)
  for (let i=0;i<3;i++) {
    view[12+i] = mix(from.view[12+i],to.view[12+i])
    offset[i] = mix(from.offset?.[i] ?? (i===2?from.distance:0),to.offset?.[i] ?? (i===2?to.distance:0))
  }
  // Interpolate the size and position of the projected scene center. Mixing
  // independent focal lengths and translations can sweep a zoomed subject
  // off screen or cause it to swell between two equally framed photos.
  const start = -from.view[14], end = -to.view[14], z = -view[14]
  if (start > 0 && end > 0) for (let i=0;i<2;i++) {
    const lens = 5*i
    const u = from.projection[lens]/start, v = to.projection[lens]/end
    const scale = u*(v/u)**amount
    projection[lens] = scale*z
    projection[8+i] = scale*view[12+i] - mix(
      u*from.view[12+i]-from.projection[8+i], v*to.view[12+i]-to.projection[8+i])
  }
  // Depth coefficients are nonlinear in the clip distances. Blending them
  // directly can put both the near and far planes in front of the mesh.
  const distance = mix(from.distance,to.distance)
  clipDepth(projection,distance)
  const {bounds:a0} = from, {bounds:b0} = to
  const bounds = {x:mix(a0.x,b0.x),y:mix(a0.y,b0.y),
    width:mix(a0.width,b0.width),height:mix(a0.height,b0.height)}
  const relativeZoom = from.relativeZoom*(to.relativeZoom/from.relativeZoom)**amount
  return {view,projection,offset,distance,bounds,relativeZoom}
}
