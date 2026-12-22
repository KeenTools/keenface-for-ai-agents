// SPDX-License-Identifier: Apache-2.0
import { gzipSync, gunzipSync } from 'node:zlib'
import { spz } from './media-fixtures.mjs'

// Only the last point contributes a visible pixel. Uniform sampling misses
// it, so a red center proves the full path draws more than the preview.
export const largeCount=1_000_017
export function lastPoint(count=largeCount) {
  const one=gunzipSync(spz(3))
  const raw=Buffer.alloc(16+20*count)
  raw.set(one.subarray(0,16))
  raw.writeUInt32LE(count,8)
  let from=16, to=16
  for (const stride of [9,1,3,3,4]) {
    if (stride===1) raw[to+count-1]=255
    else raw.fill(one.subarray(from,from+stride),to,to+stride*count)
    from+=stride
    to+=stride*count
  }
  return gzipSync(raw,{level:1})
}
