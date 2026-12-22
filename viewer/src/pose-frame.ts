// SPDX-License-Identifier: Apache-2.0
import type { Geometry } from './geometry'
import type { Accessors } from './accessors'

// Accumulate area-weighted normals or UV tangents over a triangle list.
// The same indices cover strips and fans after the renderer expands them.
function directions(out:Float32Array, points:Float32Array, index?:ArrayLike<number>, uv?:Float32Array) {
  out.fill(0)
  const length = index?.length ?? points.length/3
  for (let i=0; i<length; i+=3) {
    const a=3*(index ? index[i] : i), b=3*(index ? index[i+1] : i+1), c=3*(index ? index[i+2] : i+2)
    const x=points[b]-points[a], y=points[b+1]-points[a+1], z=points[b+2]-points[a+2]
    const u=points[c]-points[a], v=points[c+1]-points[a+1], w=points[c+2]-points[a+2]
    let nx:number, ny:number, nz:number
    if (uv) {
      const t=a/3*2, p=b/3*2, q=c/3*2
      const dy=uv[p+1]-uv[t+1], dv=uv[q+1]-uv[t+1]
      const det=(uv[p]-uv[t])*dv-(uv[q]-uv[t])*dy
      if (Math.abs(det)<1e-14) continue
      nx=(x*dv-u*dy)/det
      ny=(y*dv-v*dy)/det
      nz=(z*dv-w*dy)/det
    } else {
      nx=y*w-z*v
      ny=z*u-x*w
      nz=x*v-y*u
    }
    out[a]+=nx; out[a+1]+=ny; out[a+2]+=nz
    out[b]+=nx; out[b+1]+=ny; out[b+2]+=nz
    out[c]+=nx; out[c+1]+=ny; out[c+2]+=nz
  }
}

// Keep the author's smooth normals at UV splits. Only apply the rotation
// between the geometric frames before and after the missing displacement.
// This also preserves authored shading where other simultaneous targets
// supply their own normal deltas.
export function poseFrame(mesh:Geometry, index:ArrayLike<number>|undefined, reader:Accessors, uvSet:number) {
  const [,normal,tangent]=mesh.attributes
  const uv=mesh.attributes[3+uvSet]
  const xyz=mesh.points.length
  function allocate() {
    reader.reserve(xyz)
    return new Float32Array(xyz)
  }
  let scratch:Float32Array|undefined, previous:Float32Array|undefined
  return {
    normals(reference:Float32Array, fallback:Float32Array) {
      if (!normal) return
      const from=previous ??= allocate(), to=scratch ??= allocate()
      directions(from,reference,index)
      directions(to,mesh.points,index)
      for (let i=0; i<xyz; i+=3) {
        let ax=from[i], ay=from[i+1], az=from[i+2]
        let bx=to[i], by=to[i+1], bz=to[i+2]
        if (ax===bx && ay===by && az===bz) continue
        const al=Math.sqrt(ax*ax+ay*ay+az*az), bl=Math.sqrt(bx*bx+by*by+bz*bz)
        if (!(bl>0) || !Number.isFinite(bl)) continue
        bx/=bl; by/=bl; bz/=bl
        if (!(al>0) || !Number.isFinite(al)) {
          normal[i]=bx; normal[i+1]=by; normal[i+2]=bz
          continue
        }
        ax/=al; ay/=al; az/=al
        const x=normal[i], y=normal[i+1], z=normal[i+2]
        const d=1+ax*bx+ay*by+az*bz
        if (d<1e-6 || x*x+y*y+z*z<1e-8) {
          const sign=fallback[i]*ax+fallback[i+1]*ay+fallback[i+2]*az<0 ? -1 : 1
          normal[i]=sign*bx; normal[i+1]=sign*by; normal[i+2]=sign*bz
          continue
        }
        // Two reflections rotate the reference direction onto this pose.
        const projection=2*(ax*x+ay*y+az*z)
        const t=((ax+bx)*x+(ay+by)*y+(az+bz)*z)/d-projection
        normal[i]=x-projection*ax-t*(ax+bx)
        normal[i+1]=y-projection*ay-t*(ay+by)
        normal[i+2]=z-projection*az-t*(az+bz)
      }
    },
    tangents() {
      if (!normal || !tangent) return
      const out=scratch ??= allocate()
      if (uv) directions(out,mesh.points,index,uv)
      for (let i=0,j=0; i<xyz; i+=3,j+=4) {
        const nx=normal[i],ny=normal[i+1],nz=normal[i+2]
        const square=nx*nx+ny*ny+nz*nz
        if (square<1e-12) continue
        let x=uv ? out[i] : 0, y=uv ? out[i+1] : 0, z=uv ? out[i+2] : 0
        if (!(x*x+y*y+z*z>0)) { x=tangent[j]; y=tangent[j+1]; z=tangent[j+2] }
        const t=(x*nx+y*ny+z*nz)/square
        x-=t*nx; y-=t*ny; z-=t*nz
        const len=Math.sqrt(x*x+y*y+z*z)
        if (len>1e-10 && Number.isFinite(len)) {
          tangent[j]=x/len; tangent[j+1]=y/len; tangent[j+2]=z/len
        }
        // W holds handedness and is never part of a morph target.
      }
    },
  }
}
