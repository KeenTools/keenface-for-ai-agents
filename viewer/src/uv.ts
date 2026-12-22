// SPDX-License-Identifier: Apache-2.0
import type { UVLayout } from './api'

export const uvResolution=256, maxUVFaces=200_000, maxUVGroups=128

// Pool sample areas, never per-part percentages. Each image placement gets
// a unit tile. An unmapped part can self-overlap but shares no known pixels.
export function uvCoverage(layouts:readonly UVLayout[]) {
  const groups=new Map<number,UVLayout[]>()
  let unmapped=0, faces=0
  for (const layout of layouts) {
    faces+=Math.floor((layout.indices?.length??layout.uv.length/2)/3)
    const id=layout.textureGroup??-(++unmapped)
    if (!groups.has(id)) groups.set(id,[])
    if (groups.size>maxUVGroups || faces>maxUVFaces) return null
    groups.get(id)!.push(layout)
  }
  if (!groups.size) return null

  // Sample pixel centers with a half-open edge rule so adjacent triangles
  // never double-count a diagonal. Reuse one row difference table per group.
  const N=uvResolution, stride=N+1
  const hits=new Int32Array(N*stride), mask=new Uint8Array(N*N)
  const edge=(x:number)=>Math.min(N,Math.max(0,Math.ceil(N*x-.5)))
  let budget=4_000_000, outside=0, flat=0, occupied=0, repeated=0
  for (const group of groups.values()) {
    hits.fill(0)
    for (const {uv,indices} of group) {
      const length=indices?.length ?? uv.length/2
      for (let i=0;i+2<length;i+=3) {
        const a=2*(indices?.[i]??i), b=2*(indices?.[i+1]??i+1), c=2*(indices?.[i+2]??i+2)
        const ax=uv[a],ay=uv[a+1],bx=uv[b],by=uv[b+1],cx=uv[c],cy=uv[c+1]
        if (!Number.isFinite(ax+ay+bx+by+cx+cy)) return null
        if (Math.min(ax,ay,bx,by,cx,cy)<0 || Math.max(ax,ay,bx,by,cx,cy)>1) outside++
        if ((bx-ax)*(cy-ay)===(cx-ax)*(by-ay)) { flat++; continue }
        const first=edge(Math.min(ay,by,cy)), end=edge(Math.max(ay,by,cy))
        budget-=end-first
        if (budget<0) return null
        for (let row=first;row<end;row++) {
          const y=(row+.5)/N
          const ab=(ay>y)!==(by>y), bc=(by>y)!==(cy>y)
          const from=ab?ax+(y-ay)*(bx-ax)/(by-ay):bx+(y-by)*(cx-bx)/(cy-by)
          const to=ab&&bc?bx+(y-by)*(cx-bx)/(cy-by):cx+(y-cy)*(ax-cx)/(ay-cy)
          hits[row*stride+edge(Math.min(from,to))]++
          hits[row*stride+edge(Math.max(from,to))]--
        }
      }
    }
    for (let y=0;y<N;y++) {
      let n=0
      for (let x=0;x<N;x++) {
        n+=hits[y*stride+x]
        if (n>0) occupied++
        if (n>1) {
          repeated++
          mask[y*N+x]=1
        }
      }
    }
  }
  return {mask, outside, flat, groups:groups.size, unmapped,
    coverage:occupied*100/(N*N*groups.size), overlap:occupied?repeated*100/occupied:0}
}

/** Apply one texture's affine mapping before wrapping. Keep the raw layout intact. */
export function mappedUV(layout:UVLayout):UVLayout {
  if (!layout.transform) return layout
  const [a,b,c,d,e,f] = layout.transform
  const uv = layout.uv.slice()
  for (let i=0;i<uv.length;i+=2) {
    const u=uv[i], v=uv[i+1]
    uv[i] = a*u+c*v+e
    uv[i+1] = b*u+d*v+f
  }
  return {...layout, uv}
}

// Work in the UV plane. Normal seams and non-indexed triangles can have
// different vertex IDs at the same UV. Sort corners to identify them without
// a string key or a Map entry for every vertex in a dense mesh.
export function uvOutline({uv,indices}:UVLayout) {
  const count = indices?.length ?? uv.length/2
  const order = new Uint32Array(count)
  const vertex = (i:number)=>indices?.[i] ?? i
  for (let i=0;i<count;i++) order[i]=i
  order.sort((a,b)=>{
    const i=vertex(a)*2, j=vertex(b)*2
    return uv[i]-uv[j] || uv[i+1]-uv[j+1]
  })
  const ids = new Uint32Array(count)
  let id=-1
  for (const i of order) {
    const j=vertex(i)
    if (id<0 || uv[2*id]!==uv[2*j] || uv[2*id+1]!==uv[2*j+1]) id=j
    ids[i]=id
  }
  // Normalize winding so that edges between adjacent triangles cancel, even
  // if a chart is mirrored. Coincident copies keep a single outer boundary.
  // Two vertex IDs below the viewer's 4M limit and one bit fit exactly.
  const stride=uv.length/2
  const edges=new Float64Array(count)
  let n=0
  function add(a:number,b:number) {
    edges[n++]=a<b ? 2*(a*stride+b) : 2*(b*stride+a)+1
  }
  for (let i=0;i+2<count;i+=3) {
    const a=ids[i], b=ids[i+1], c=ids[i+2]
    const area=(uv[2*b]-uv[2*a])*(uv[2*c+1]-uv[2*a+1])-(uv[2*c]-uv[2*a])*(uv[2*b+1]-uv[2*a+1])
    if (area>0) { add(a,b); add(b,c); add(c,a) }
    if (area<0) { add(b,a); add(c,b); add(a,c) }
  }
  edges.subarray(0,n).sort()
  const lines=new Uint32Array(n*2)
  let length=0
  for (let i=0;i<n;) {
    const key=Math.floor(edges[i]/2)
    let balance=0
    do { balance+=edges[i++]%2 ? -1 : 1 } while (i<n && Math.floor(edges[i]/2)===key)
    if (!balance) continue
    lines[length++]=Math.floor(key/stride)
    lines[length++]=key%stride
  }
  return lines.slice(0,length)
}
