// SPDX-License-Identifier: Apache-2.0
import * as mat4 from 'gl-matrix/mat4'

/** Pixel coordinates refer to the oriented working copy. Row-major GLB axes. */
export interface PhotoCamera {
  readonly photo: number
  readonly image_size: readonly number[]
  readonly intrinsics: { readonly fx:number; readonly fy:number; readonly cx:number; readonly cy:number }
  readonly camera_to_world: readonly (readonly number[])[]
}

export interface CameraSet {
  readonly items: readonly (PhotoCamera | null)[]
}

/** Compatibility alias. Additional source metadata is ignored. */
export type HeadCameras = CameraSet

const errors = {
  busy: 'Wait for the model to load, then select the matching files again.',
  files: 'Choose a model or add camera JSON and matching images together.',
  json: 'Choose valid camera JSON up to 8 MiB.',
  numbers: 'Use unique matching names like photo-0.jpg or photo-2.png.',
  calibration: 'Invalid camera. Check the photo index, dimensions, lens and camera-to-world matrix.',
  source: 'Provide local photo bytes or a photo loader.',
  selection: 'No fitted camera and photo are available at that index.',
  unavailable: 'Load a model and a matching camera before comparing.',
  wipe: 'Choose a divider position between 0 and 1.',
  view: 'Choose 2d or 3d.',
}

export class CalibrationError extends Error {
  constructor(readonly code: keyof typeof errors) {
    super(errors[code])
    this.name = 'CalibrationError'
  }
}

export interface Fit {
  scale: number
  /** Position of the GLB origin after the viewer normalizes the scene. */
  origin: ArrayLike<number>
}

function assert(valid: unknown): asserts valid {
  if (!valid) throw new CalibrationError('calibration')
}

/** Validate once, then retain only the fitted view and lens, never the host's mutable arrays. */
export function calibrate(camera: PhotoCamera, index: number, fit: Fit) {
  assert(camera && camera.photo === index && Array.isArray(camera.image_size) &&
    camera.image_size.length === 2 && camera.intrinsics)
  const [w,h] = camera.image_size
  assert([w,h].every(n => Number.isInteger(n) && n > 0 && n <= 16384))
  const {fx,fy,cx,cy} = camera.intrinsics
  assert([fx,fy,cx,cy].every(n => Number.isFinite(n) && Math.abs(n) <= 1e9) && fx >= 1e-6 && fy >= 1e-6)
  const rows = camera.camera_to_world
  assert(Array.isArray(rows) && rows.length === 4)
  for (let i=0;i<4;i++) {
    const r = rows[i]
    assert(Array.isArray(r) && r.length === 4)
    for (let j=0;j<4;j++) assert(Number.isFinite(r[j]))
    if (i === 3) {
      for (let j=0;j<4;j++) assert(Math.abs(r[j] - +(j === 3)) < 1e-6)
      break
    }
    for (let j=0;j<=i;j++) {
      const b = rows[j]
      const dot = r[0]*b[0] + r[1]*b[1] + r[2]*b[2]
      assert(Math.abs(dot - +(i === j)) < .002)
    }
  }
  // The scene fit scales positions, never directions. A general inverse
  // retains the precision of rounded input rotations.
  const view = new Float32Array(16)
  for (let i=0;i<3;i++) {
    for (let j=0;j<3;j++) view[j*4+i] = rows[i][j]
    view[12+i] = rows[i][3]*fit.scale + fit.origin[i]
  }
  view[15] = 1
  assert(mat4.determinant(view) > 0 && mat4.invert(view,view) && view.every(Number.isFinite))
  const distance = -view[14]
  // Keep the stage centered on the model origin, independent of the
  // principal point, optical roll, magnification or pan. Objects authored
  // far from the origin retain the free camera's centered light rig.
  const pivot = Math.hypot(fit.origin[0],fit.origin[1],fit.origin[2]) < .55 ? fit.origin : [0,0,0]
  const offset = new Float32Array(3)
  for (let i=0;i<3;i++) {
    offset[i] = -(view[i]*pivot[0] + view[4+i]*pivot[1] + view[8+i]*pivot[2] + view[12+i])
  }
  const near = Math.max(.002,distance-2), far = Math.max(2,distance+2)
  assert(Number.isFinite(distance) && far > near)
  const projection = new Float32Array(16)
  projection[10] = (far+near)/(near-far)
  projection[11] = -1
  projection[14] = 2*far*near/(near-far)
  return {
    size: [w,h] as const,
    frame(width:number, height:number, zoom:number, panX:number, panY:number) {
      // Both layers use the same height fit. Photo coordinates start at
      // top left, while WebGL clip coordinates start at bottom left.
      const scale = height*zoom/h
      const bounds = {x:width*(.5+panX), y:height*(.5+panY), width:w*scale, height:h*scale}
      projection[0] = 2*fx*scale/width
      projection[5] = 2*fy*scale/height
      projection[8] = -2*(panX+(cx-w/2)*scale/width)
      projection[9] =  2*(panY+(cy-h/2)*scale/height)
      return {view,projection,distance,offset,bounds,overlay:true,relativeZoom:zoom}
    },
  }
}
