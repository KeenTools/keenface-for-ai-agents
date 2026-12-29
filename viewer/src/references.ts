// SPDX-License-Identifier: Apache-2.0
import { ViewerError } from './api'
import { inspect, orientedBitmap } from './photo-decode'

// Keep only the cover and the requested Blobs between visits. A queued
// thumbnail looks up its file only if its slot is still on screen.
export function referenceImages(button:HTMLButtonElement, signal:AbortSignal, changed:()=>void) {
  let files:Blob[] = [], revision = 0
  let cover:HTMLCanvasElement | undefined
  let queue = Promise.resolve()

  function read(file:()=>Blob, edge:number, current:()=>boolean) {
    // Native bitmap decoding cannot be interrupted. Serialize it across
    // scrolling, detail changes and replacements, and discard late results.
    const result = queue.then(async()=>{
      if (!current()) return
      const input = file()
      const bytes = await input.arrayBuffer()
      if (!current() || bytes.byteLength!==input.size) return
      const image = inspect(bytes)
      const {width:w,height:h,turn} = image
      if (w*h>16_777_216 || Math.max(w,h)>8192) return
      const width = turn>=5 ? h : w, height = turn>=5 ? w : h
      const scale = Math.min(1,edge/Math.max(w,h))
      const bitmap = await orientedBitmap(image.source(true),turn,
        Math.max(1,Math.round(width*scale)),Math.max(1,Math.round(height*scale)),signal)
      try {
        if (!current()) return
        const tile = document.createElement('canvas')
        tile.width = bitmap.width
        tile.height = bitmap.height
        tile.getContext('2d')!.drawImage(bitmap,0,0)
        tile.dataset.size = width+'×'+height
        tile.style.aspectRatio = width+' / '+height
        tile.toggleAttribute('data-tall',height>width)
        return tile
      } finally { bitmap.close() }
    }).catch(()=>undefined)
    queue = result.then(()=>{})
    return result
  }

  function clear() {
    if (cover) cover.width = cover.height = 0
    cover = undefined
    files = []
    button.replaceChildren()
    button.hidden = true
    button.removeAttribute('data-count')
    button.removeAttribute('aria-description')
  }
  signal.addEventListener('abort',()=>{ revision++; clear() },{once:true})
  return {
    get revision() { return revision },
    get count() { return files.length },
    at(i:number, edge:number, current:()=>boolean) {
      if (edge===192 && !i && cover) {
        const tile = cover.cloneNode() as HTMLCanvasElement
        const ctx = tile.getContext('2d')
        if (!ctx) return
        ctx.drawImage(cover,0,0)
        return tile
      }
      return read(()=>files[i],edge,current)
    },
    async set(input:readonly Blob[] | null) {
      if (signal.aborted) throw new ViewerError('disposed')
      const ticket = ++revision, current = ()=>ticket===revision
      const next:Blob[] = []
      if (input!==null) {
        if (!Array.isArray(input) || input.length>64) throw new ViewerError('references')
        let total = 0
        for (const file of input) {
          if (!(file instanceof Blob) || !file.size || file.size>16*1024**2 ||
              (total+=file.size)>128*1024**2) throw new ViewerError('references')
          next.push(file)
        }
      }
      const tile = next.length ? await read(()=>next[0],192,current) : undefined
      if (!current()) {
        if (tile) tile.width = tile.height = 0
        throw new DOMException('Reference loading was canceled.','AbortError')
      }
      if (next.length && !tile) throw new ViewerError('references')
      clear()
      if (tile) {
        files = next
        cover = tile
        button.append(tile)
        button.hidden = false
        if (next.length>1) button.dataset.count = String(next.length)
        button.setAttribute('aria-description',next.length+(next.length===1?' image':' images'))
      }
      changed()
    },
  }
}
