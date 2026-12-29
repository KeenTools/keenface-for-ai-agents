// SPDX-License-Identifier: Apache-2.0
// Skipping +0 can preserve a negative zero that addition would clear. Only
// skip runs when the base has no -0 and a nonzero product cannot round to
// -0, even after cancellation. Two factors >= 2^-48 give a double whose
// least significant bit is at least 2^-148, above the float32 minimum.
const minimum=2**-48
export function safeWeights(weights:readonly number[]) {
  return weights.every(w=>w===0 || (Number.isFinite(w) && Math.abs(w)>=minimum))
}

// Any 32 consecutive zeros include three at a multiple of 16. Dense
// sources can avoid a full scan and scratch allocation altogether.
function possibleGap(delta?:Float32Array) {
  if (delta) for (let i=0;i+2<delta.length;i+=16) {
    if (!delta[i] && !delta[i+1] && !delta[i+2]) return true
  }
  return false
}

// Keep the original deltas for eye motion, mixed normals and dense targets.
// Coalesce short gaps to keep the arithmetic loop contiguous. A run table
// uses at most 1/64 of its delta's bytes and never exceeds 64 KiB.
export function morphRanges(base:Float32Array, changes:readonly (Float32Array|undefined)[]) {
  if (base.length<6144 || !changes.some(possibleGap)) return
  for (let i=0;i<base.length;i++) if (Object.is(base[i],-0)) return
  const scratch=new Uint32Array(2*Math.min(8192,Math.floor(base.length/128)))
  let tables:(Uint32Array|undefined)[]|undefined
  for (let i=0;i<changes.length;i++) {
    const delta=changes[i]
    if (!delta) continue
    let first=-1, end=0, size=0, work=0
    for (let j=0;j<delta.length;j++) {
      if (!delta[j]) continue
      if (Math.abs(delta[j])<minimum) return
      if (first<0) first=j
      else if (j-end>=32) {
        if (size<scratch.length) {
          scratch[size++]=first
          scratch[size++]=end
        }
        work+=end-first
        first=j
      }
      end=j+1
    }
    if (first<0 || size===scratch.length || work+end-first>delta.length*.8) continue
    scratch[size++]=first
    scratch[size++]=end
    tables??=[]
    tables[i]=scratch.slice(0,size)
  }
  return tables
}

export function addRanges(output:Float32Array, delta:Float32Array, weight:number, ranges:Uint32Array) {
  for (let i=0;i<ranges.length;i+=2) {
    let j=ranges[i]|0
    const end=ranges[i+1]|0
    for (;j+3<end;j+=4) {
      output[j]+=weight*delta[j]
      output[j+1]+=weight*delta[j+1]
      output[j+2]+=weight*delta[j+2]
      output[j+3]+=weight*delta[j+3]
    }
    for (;j<end;j++) output[j]+=weight*delta[j]
  }
}
