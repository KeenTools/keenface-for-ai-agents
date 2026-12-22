// SPDX-License-Identifier: Apache-2.0
import {
  DataTexture, DynamicDrawUsage, Float32BufferAttribute, FloatType, InstancedBufferAttribute,
  InstancedBufferGeometry, Mesh, RGBAFormat, Scene, ShaderMaterial, Vector2,
} from 'three'
import { check, previewCount, splatLimit } from './files'
import type { MediaPoint } from '../media'
import { yieldTask } from './quality'
import { pickCenter, source } from './camera'
import { info, type Content } from './scene'
import type { Packed } from './splats'

// One screen-aligned quad per Gaussian. The two rows of the perspective
// Jacobian project its 3D covariance into a pixel-space ellipse. SH coefficients
// use the real, signed-m order of the Gaussian PLY and SPZ formats.
const vertexShader = `
attribute float splatId;
uniform sampler2D atlas;
uniform sampler2D harmonics;
uniform int columns, shColumns, storedTerms, terms;
uniform vec2 viewport;
uniform bool antialiased;
varying vec2 gaussian;
varying vec4 tint;

vec3 coefficient(ivec2 base, int n) {
  return (texelFetch(harmonics, base + ivec2(n, 0), 0).rgb * 255.0 - 128.0) / 128.0;
}
vec3 angularColor(int i, vec3 d) {
  if (terms == 0) return vec3(0.0);
  ivec2 start = ivec2((i % shColumns) * storedTerms, i / shColumns);
  float x=d.x, y=d.y, z=d.z;
  vec3 c = 0.48860251 * (-y*coefficient(start,0) + z*coefficient(start,1) - x*coefficient(start,2));
  if (terms >= 8) {
    c += 1.09254843 * (x*y*coefficient(start,3) - y*z*coefficient(start,4) - x*z*coefficient(start,6))
       + 0.31539157 * (3.0*z*z-1.0)*coefficient(start,5)
       + 0.54627422 * (x*x-y*y)*coefficient(start,7);
  }
  if (terms >= 15) {
    c += -0.59004359*y*(3.0*x*x-y*y)*coefficient(start,8)
       + 2.89061144*x*y*z*coefficient(start,9)
       - 0.45704580*y*(5.0*z*z-1.0)*coefficient(start,10)
       + 0.37317633*z*(5.0*z*z-3.0)*coefficient(start,11)
       - 0.45704580*x*(5.0*z*z-1.0)*coefficient(start,12)
       + 1.44530572*z*(x*x-y*y)*coefficient(start,13)
       - 0.59004359*x*(x*x-3.0*y*y)*coefficient(start,14);
  }
  return c;
}
void main() {
  int i = int(splatId);
  ivec2 uv = ivec2((i % columns)*3, i / columns);
  vec4 center = texelFetch(atlas, uv, 0);
  vec4 view = modelViewMatrix * vec4(center.xyz, 1.0);
  vec4 clip = projectionMatrix * view;
  gl_Position = vec4(2.0,2.0,2.0,1.0);
  if (clip.w <= 0.0 || abs(clip.z) > clip.w) return;
  vec4 a = texelFetch(atlas, uv+ivec2(1,0), 0);
  vec4 b = texelFetch(atlas, uv+ivec2(2,0), 0);
  if (b.z < 0.0039) return;
  mat3 cov = mat3(a.xyz, vec3(a.y,a.w,b.x), vec3(a.z,b.x,b.y));
  vec2 focal = 0.5 * viewport * vec2(projectionMatrix[0][0],projectionMatrix[1][1]);
  vec2 slope = view.xy / clip.w;
  vec3 dx = (focal.x/clip.w) * (vec3(1.0,0.0,slope.x) * mat3(modelViewMatrix));
  vec3 dy = (focal.y/clip.w) * (vec3(0.0,1.0,slope.y) * mat3(modelViewMatrix));
  float xx = dot(dx,cov*dx), yy = dot(dy,cov*dy), xy = dot(dx,cov*dy);
  float determinant0 = max(0.0,xx*yy-xy*xy);
  xx += 0.3;
  yy += 0.3;
  float mid = (xx+yy)*0.5;
  float spread = length(vec2((xx-yy)*0.5,xy));
  vec2 axis = abs(xy)>0.00001 ? normalize(vec2(xy,mid+spread-xx)) :
    (xx>=yy ? vec2(1.0,0.0) : vec2(0.0,1.0));
  vec2 sigma = min(vec2(1024.0),sqrt(max(vec2(0.3),vec2(mid+spread,mid-spread))));
  gaussian = 3.0*position.xy;
  vec2 delta = axis*gaussian.x*sigma.x + vec2(-axis.y,axis.x)*gaussian.y*sigma.y;
  gl_Position = clip + vec4(delta*2.0/viewport*clip.w,0.0,0.0);
  uint rgb = uint(center.w);
  vec3 color = vec3((rgb>>16u)&255u,(rgb>>8u)&255u,rgb&255u)/255.0;
  color += angularColor(i,normalize(view.xyz * mat3(modelViewMatrix)));
  float alpha = b.z;
  if (antialiased) alpha *= sqrt(clamp(determinant0/max(0.00001,xx*yy-xy*xy),0.0,1.0));
  tint = vec4(max(color,vec3(0.0)),alpha);
}
`
const fragmentShader = `
varying vec2 gaussian;
varying vec4 tint;
uniform float gain;
void main() {
  float r2 = dot(gaussian,gaussian);
  float opacity = exp(-0.5*r2)*tint.a;
  if (r2>9.0 || opacity<0.0039) discard;
  gl_FragColor = vec4(tint.rgb*gain,opacity);
}
`

// Put centers and their covariance matrices in the same unit sphere. The fit
// includes two standard deviations so a single Gaussian also has a useful view.
async function normalize({pixels,count}:Packed, signal:AbortSignal, motion?:Float32Array) {
  const low = [Infinity,Infinity,Infinity], high = [-Infinity,-Infinity,-Infinity]
  const diagonal = [4,7,9]
  let last=performance.now()
  for (let p=0;p<count*12;p+=12) {
    for (let j=0;j<3;j++) {
      const radius = 2*Math.sqrt(pixels[p+diagonal[j]])
      low[j]=Math.min(low[j],pixels[p+j]-radius)
      high[j]=Math.max(high[j],pixels[p+j]+radius)
    }
    if (!(p&65535) && performance.now()-last>=8) {
      await yieldTask(signal)
      last=performance.now()
    }
  }
  const center=low.map((n,j)=>(n+high[j])/2) as [number,number,number]
  const scale=2/Math.max(...high.map((n,j)=>n-low[j]))
  check(Number.isFinite(scale) && scale<1e15)
  let next=0, sample=0
  for (let p=0;p<count*12;p+=12) {
    for (let j=0;j<3;j++) pixels[p+j]=(pixels[p+j]-center[j])*scale
    for (let j=4;j<10;j++) pixels[p+j]*=scale*scale
    // Keep the 500k motion sample contiguous. Striding through a 100+ MiB
    // atlas for each pointer move can cost more than the sort itself.
    if (motion && p===next) {
      motion[sample++]=pixels[p]
      motion[sample++]=pixels[p+1]
      motion[sample++]=pixels[p+2]
      motion[sample++]=p/12
      next=Math.floor(sample/4*count/previewCount)*12
    }
    if (!(p&65535) && performance.now()-last>=8) {
      await yieldTask(signal)
      last=performance.now()
    }
  }
  return {center,scale}
}

// A stable counting sort is linear in visible splats. Reuse its buffers and
// leave the much larger texture on the GPU as the camera moves.
export function ordering({count,pixels}:Packed, motion?:Float32Array) {
  const ids = new Float32Array(count)
  const histogram = new Uint32Array(65536)
  const bins = new Uint16Array(count)
  function* steps(x:number,y:number,z:number,n:number) {
    const block=65536
    const sample=n===previewCount ? motion : undefined
    const centers=sample??pixels
    histogram.fill(0)
    for (let first=0;first<n;first+=block) {
      const end=Math.min(first+block,n)
      for (let k=first;k<end;k++) {
        const p=sample?k*4:(n===count?k:Math.floor(k*count/n))*12
        const depth=x*centers[p]+y*centers[p+1]+z*centers[p+2]
        const bucket = Math.max(0,Math.min(65535,Math.floor(32768+depth*18918)))
        histogram[bucket]++
        bins[k]=bucket
      }
      yield
    }
    let start=0
    for (let i=0;i<histogram.length;i++) {
      const size=histogram[i]
      histogram[i]=start
      start+=size
    }
    for (let first=0;first<n;first+=block) {
      const end=Math.min(first+block,n)
      for (let k=first;k<end;k++) {
        ids[histogram[bins[k]]++]=sample?sample[k*4+3]:n===count?k:Math.floor(k*count/n)
      }
      yield
    }
  }
  return {
    ids,steps,
    sort(x:number,y:number,z:number,n:number) {
      const work=steps(x,y,z,n)
      while (!work.next().done) { /* finish the interactive sample in this frame */ }
    },
  }
}

export async function gaussian(data:Packed, name:string, bytes:number, format:string,
    signal:AbortSignal, refresh:()=>void, direction:MediaPoint=[0,0,-1]):Promise<Content> {
  const {pixels,count,columns,harmonics,shColumns,terms,antialiased} = data
  const large=count>splatLimit
  const motion=large?new Float32Array(previewCount*4):undefined
  const basis = await normalize(data,signal,motion)
  const order=ordering(data,motion)
  // Sort on the initial camera's backward axis before the first full draw.
  let x=-direction[0], y=-direction[1], z=-direction[2]
  if (large) {
    let last=performance.now()
    const work=order.steps(x,y,z,count)
    while (!work.next().done) if (performance.now()-last>=8) {
      await yieldTask(signal)
      last=performance.now()
    }
  }
  signal.throwIfAborted()
  const atlas = new DataTexture(pixels,columns*3,Math.ceil(count/columns),RGBAFormat,FloatType)
  atlas.needsUpdate = true
  const light = harmonics ? new DataTexture(harmonics,shColumns*terms,Math.ceil(count/shColumns)) : undefined
  if (light) light.needsUpdate = true
  const uniforms = {
    atlas:{value:atlas}, harmonics:{value:light ?? atlas}, columns:{value:columns},
    shColumns:{value:shColumns || 1}, storedTerms:{value:terms}, terms:{value:0},
    viewport:{value:new Vector2()}, gain:{value:1}, antialiased:{value:antialiased},
  }
  const material = new ShaderMaterial({
    uniforms, vertexShader, fragmentShader, transparent:true, depthWrite:false, depthTest:false, toneMapped:false,
  })
  const geometry = new InstancedBufferGeometry()
  // Keep the last complete draw intact while an interruptible sort writes
  // into order.ids, including across WebGL context loss and restoration.
  const ids = new InstancedBufferAttribute(large?new Float32Array(count):order.ids,1).setUsage(DynamicDrawUsage)
  geometry.setAttribute('position',new Float32BufferAttribute([-1,-1,0,1,-1,0,-1,1,0,1,1,0],3))
  geometry.setAttribute('splatId',ids)
  geometry.setIndex([0,1,2,2,1,3])
  const mesh = new Mesh(geometry,material)
  mesh.frustumCulled = false
  const scene = new Scene()
  scene.add(mesh)
  let n=0, lean=false, ready=large, timer=0
  let lastView:typeof mesh.matrixWorld|undefined
  function cancel() {
    if (timer) clearTimeout(timer)
    timer=0
  }
  function refine() {
    cancel()
    ready=false
    const work=order.steps(x,y,z,count)
    function slice() {
      const end=performance.now()+6
      do {
        if (work.next().done) {
          timer=0
          ready=true
          refresh()
          return
        }
      } while (performance.now()<end)
      timer=setTimeout(slice,0)
    }
    timer=setTimeout(slice,140)
  }
  return {
    scene, info:info(name,bytes,'splat',format,0,0,[],data.sourceCount,count),
    get visible() { return large && n ? n : undefined },
    suspend:cancel,
    space:{
      ...basis,
      pick(camera,w,h,x,y) {
        // A hidden canvas may have skipped its first draw, before Three.js
        // has a finite instance count.
        const point = pickCenter(data,n || (lean?Math.min(previewCount,count):count),camera,w,h,x,y)
        return point ? source(point,basis) : null
      },
    },
    update({exposure,performance}) {
      lean=performance
      if (large && lean) { cancel(); ready=false }
      uniforms.terms.value = performance ? 0 : terms
      uniforms.gain.value = Math.pow(exposure,1/2.2)
      uniforms.harmonics.value = performance ? atlas : light ?? atlas
    },
    prepare(camera,width,height) {
      uniforms.viewport.value.set(width,height)
      const view=camera.matrixWorldInverse, m=view.elements
      // Converting an initial direction through Euler angles and back can
      // introduce rounding noise. Keep the completed sort for that first draw.
      const rotated=Math.abs(x-m[2])+Math.abs(y-m[6])+Math.abs(z-m[10])>1e-12
      x=m[2]; y=m[6]; z=m[10]
      if (large) {
        const moved=rotated || (lastView && !lastView.equals(view))
        if (lastView) lastView.copy(view)
        else lastView=view.clone()
        if (!lean && (moved || (!ready && !timer))) refine()
      }
      const target=lean || (large && !ready) ? Math.min(count,previewCount) : count
      if (!rotated && n===target) return
      n=geometry.instanceCount=target
      if (!large || n!==count) order.sort(x,y,z,n)
      if (large) ids.array.set(order.ids.subarray(0,n))
      ids.clearUpdateRanges()
      ids.addUpdateRange(0,n)
      ids.needsUpdate=true
    },
    dispose() {
      cancel()
      atlas.dispose()
      light?.dispose()
      material.dispose()
      geometry.dispose()
    },
  }
}
