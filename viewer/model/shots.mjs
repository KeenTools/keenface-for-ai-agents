// SPDX-License-Identifier: Apache-2.0
// A fictional limited edition of Orbit 35. These reference images and camera
// records are made offline, independently of the viewer's WebGL pipeline.
import { orbitParts, render } from './raster.mjs'

const { sin, cos, exp, max, abs, sqrt, floor, round } = Math
const rad = Math.PI/180
const sq = x => x*x

function shot(photo, width, height, lens, distance, yaw, pitch, roll=0, shiftX=0, shiftY=0) {
  const a = yaw*rad, p = pitch*rad, r = roll*rad
  const right = [cos(a),0,-sin(a)]
  const up = [-sin(p)*sin(a),cos(p),-sin(p)*cos(a)]
  const back = [cos(p)*sin(a),sin(p),cos(p)*cos(a)]
  const aim = [0,.1,.24]
  const rows = back.map((z,i) => [
    cos(r)*right[i]+sin(r)*up[i], cos(r)*up[i]-sin(r)*right[i], z, aim[i]+z*distance,
  ])
  const f = lens*Math.hypot(width,height)/Math.hypot(36,24)
  return {
    photo, image_size: [width,height],
    intrinsics: { fx:f, fy:f, cx:width/2+shiftX, cy:height/2+shiftY },
    camera_to_world: [...rows,[0,0,0,1]],
  }
}

// A seamless sweep with a soft footprint on the floor under the shell and lens.
function paper({ camera_to_world: m, image_size: [w,h], intrinsics: {fx,fy,cx,cy} }, x, y) {
  const direction = row => row[0]*(x-cx)/fx + row[1]*(cy-y)/fy - row[2]
  const t = (-1.113-m[1][3])/direction(m[1])
  let shadow = 0
  if (t>0) {
    const u = m[0][3]+t*direction(m[0]), v = m[2][3]+t*direction(m[2])
    const d = max(0, sqrt(sq(max(0,abs(u)-1.54))+sq(max(0,abs(v)-.24)))-.32)
    shadow = 92*exp(-sq(d/.085)) + 52*exp(-sq(d/.39)) +
      36*exp(-sq((u-.32)/1.94)-sq((v+.25)/1.24)) +
      42*exp(-sq((u-.24)/.6)-sq((v-.98)/.44))
  }
  const l = 244-17*x/w-12*y/h+6*exp(-sq((x/w-.34)/.35)-sq((y/h-.22)/.5))-shadow
  return [l-3,l,l+2+shadow*.04]
}

// Alternate finish in the swatch order of materials.mjs. RGB, reflection gain.
const metal = [
  [226,197,159,.74], [238,210,167,1.15], [80,73,64,.38], [23,27,32,.19],
  [29,33,37,.06], [10,15,20,.26], [7,10,14,.02], [18,23,27,.01],
  [245,238,221,.03], [252,87,33,.18], [251,185,70,.22], [250,232,194,.32],
  [15,46,65,.4], [57,120,154,.5],
]

function shade(rgb,{name,map},u,v,ao,nx,ny,nz,vx,vy) {
  if (map) {
    const {width,height,pixels} = map
    const x = (u-floor(u))*width-.5, y = (v-floor(v))*height-.5
    const a = x-floor(x), b = y-floor(y), stride = width*4+1
    const l = ((floor(x)+width)%width)*4+1, r = ((floor(x)+1)%width)*4+1
    const t = ((floor(y)+height)%height)*stride, d = ((floor(y)+1)%height)*stride
    const sample = k => (pixels[t+l+k]*(1-a)+pixels[t+r+k]*a)*(1-b) +
      (pixels[d+l+k]*(1-a)+pixels[d+r+k]*a)*b
    if (name === 'optic') {
      rgb[0] = sample(0)*1.1
      rgb[1] = sample(1)*1.16
      rgb[2] = sample(2)*1.18
      return
    }
    nx += (sample(0)-127.5)/208
    ny += (sample(1)-127.5)/208
  }
  const inv = 1/sqrt(nx*nx+ny*ny+nz*nz)
  nx *= inv
  ny *= inv
  nz *= inv
  const eye = 1/sqrt(1+vx*vx+vy*vy)
  const ndv = max(0,(nx*vx+ny*vy+nz)*eye)
  const rx = 2*ndv*nx-vx*eye, ry = 2*ndv*ny-vy*eye, rz = 2*ndv*nz-eye
  // Two tall strip lights, a ceiling panel and a soft reflected floor.
  const strip = exp(-sq((rx+.72)/.24)-sq((ry-.18)/.88)) +
    .86*exp(-sq((rx-.88)/.125)-sq((ry-.08)/.86))
  const spec = 135*strip + 102*exp(-sq((ry-.83)/.3)) + 48*max(0,-ry) + 85*(1-ndv)**4
  if (name === 'glass') {
    const glint = .21*spec + 102*exp(-sq((rx+.42)/.19)-sq((ry-.43)/.05))
    rgb[0] = rgb[0]*.88 + glint*.72
    rgb[1] = rgb[1]*.92 + glint*.93
    rgb[2] = rgb[2]*.96 + glint+3
    return
  }
  const diffuse = .53+.14*ny+.45*max(0,-.58*nx+.72*ny+.48*nz)+.2*max(0,.8*nx+.4*nz)
  const light = diffuse*sqrt(ao)
  const reflection = spec*ao*(.8+.2*rz)
  if (name === 'leather') {
    // Keep fine grain in luminance without introducing three channels of noise.
    const tone = round(36*light+.04*reflection)*3
    rgb[0] = tone*.1+round(reflection/38)*3
    rgb[1] = tone
    rgb[2] = tone*1.11
    return
  }
  const [r,g,b,reflect] = metal[floor(u*metal.length)]
  const shine = reflection*reflect
  rgb[0] = r*light+shine
  rgb[1] = g*light+shine
  rgb[2] = b*light+shine*1.04
}

export function sampleShots(glb) {
  const parts = orbitParts(glb)
  const items = [
    shot(0,1000,850,50,9.1,-19,17,0,34,-48),
    shot(1,880,880,50,8.45,37,9,0,-52,-23),
    shot(2,1000,760,53,8.6,-9,51,-6,24,-16),
  ]
  return {
    cameras: { items },
    photos: items.map(camera => render(parts,camera,shade,paper)),
  }
}
