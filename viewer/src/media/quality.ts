// SPDX-License-Identifier: Apache-2.0
import { captureLimit, previewCount, splatLimit } from './files'

// Each record occupies three RGBA32F texels and a float instance ID. Keep
// row padding in the estimate. The expanded atlas is also retained on the CPU
// for picking, sorting and context restoration.
export function atlasColumns(count:number) {
  return Math.min(count,count>splatLimit ? 1024 : 512)
}

export function fitsFullSPZ(count:number, bytes:number, edge:number) {
  if (count<=splatLimit || count>captureLimit || edge<4096) return false
  const columns=atlasColumns(count), rows=Math.ceil(count/columns)
  const gpu=columns*rows*48+count*4
  // Stream only the 20 core bytes per point. Allow a second ID array for a
  // pending sort, 16-bit depth bins, the contiguous motion sample and 8 MiB
  // for block decoding and scratch.
  const cpu=bytes+gpu+count*(20+4+2)+previewCount*16+8*1024**2
  return columns*3<=edge && rows<=edge && gpu<=128*1024**2 && cpu<=256*1024**2
}

// Yield to input, paint and cancellation between blocks. A Promise microtask
// alone would let a fully buffered stream monopolize the main thread.
export async function yieldTask(signal:AbortSignal) {
  await new Promise(resolve=>setTimeout(resolve,0))
  signal.throwIfAborted()
}
