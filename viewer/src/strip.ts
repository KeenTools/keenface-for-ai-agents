// SPDX-License-Identifier: Apache-2.0
import type { PhotoState } from './photo'

export type Thumbnail = (photo:number, signal:AbortSignal) => Promise<HTMLCanvasElement>

/** Mount only visible buttons. A long list must not retain thousands of
 * canvases, nor should scrolling a strip eagerly open the original files. */
export function filmstrip(track:HTMLElement, load:Thumbnail, pick:(photo:number)=>void, signal:AbortSignal) {
  const row = track.firstElementChild as HTMLElement
  const tiles = new Map<number,HTMLButtonElement>()
  const pending = new Map<number,AbortController>()
  let items:readonly number[] = [], selected = -1, paused = false, running = false
  let step = 0, gap = 0
  function stop(i:number) {
    pending.get(i)?.abort()
    pending.delete(i)
  }
  function remove(i:number) {
    stop(i)
    const button = tiles.get(i)!
    const bitmap = button.querySelector('canvas')
    if (bitmap) bitmap.width = bitmap.height = 0
    button.remove()
    tiles.delete(i)
  }
  function clear() {
    for (const i of tiles.keys()) remove(i)
  }
  async function next() {
    if (running || paused || signal.aborted) return
    const i = Array.from(tiles.keys()).filter(i=>!tiles.get(i)!.hasAttribute('data-done'))
      .sort((a,b)=>Math.abs(a-selected)-Math.abs(b-selected))[0]
    if (i === undefined) return
    running = true
    const tile = tiles.get(i)!
    const job = new AbortController()
    pending.set(i,job)
    try {
      const preview = await load(items[i],job.signal)
      if (job.signal.aborted) preview.width = preview.height = 0
      else tile.replaceChildren(preview)
    } catch {
      // An optional preview never prevents opening the full-resolution photo.
    } finally {
      if (!job.signal.aborted) tile.dataset.done = ''
      pending.delete(i)
      running = false
      void next()
    }
  }
  function tile(i:number) {
    const button = document.createElement('button')
    button.type = 'button'
    button.setAttribute('form','')
    button.setAttribute('aria-label','Photo '+(items[i]+1))
    button.textContent = String(items[i]+1)
    button.style.left = i*step+'px'
    // Allow touch scrolling to win over selection. A click also covers
    // keyboard activation and assistive technology.
    let pressed = false
    button.onpointerdown = e => {
      pressed = e.button === 0 && e.pointerType !== 'touch'
      if (pressed) pick(items[i])
    }
    button.onclick = e => {
      if (!pressed || !e.detail) pick(items[i])
      pressed = false
    }
    button.onkeydown = e => {
      const delta = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
      const index = delta ? (i+delta+items.length)%items.length :
        e.key === 'Home' ? 0 : e.key === 'End' ? items.length-1 : -1
      if (index < 0) return
      e.preventDefault()
      reveal(index)
      layout()
      tiles.get(index)?.focus({preventScroll:true})
      pick(items[index])
    }
    row.append(button)
    tiles.set(i,button)
    return button
  }
  function reveal(i:number) {
    const x = i*step, w = track.clientWidth
    if (x < track.scrollLeft || x+step-gap > track.scrollLeft+w) track.scrollLeft = x-(w-step+gap)/2
  }
  function layout(center=false) {
    if (!items.length || track.hidden || !track.clientWidth) return
    const style = getComputedStyle(track)
    // Read the resolved tile size, including any compact strip adjustment.
    const width = parseFloat(getComputedStyle(row).minWidth)
    gap = parseFloat(style.getPropertyValue('--gap'))
    if (!width || !Number.isFinite(gap)) return
    if (step !== width+gap) {
      step = width+gap
      for (const [i,button] of tiles) button.style.left = i*step+'px'
      center = true
    }
    if (center) reveal(selected)
    const start = Math.max(0,Math.floor((track.scrollLeft+gap)/step))
    const end = Math.min(items.length,Math.ceil((track.scrollLeft+track.clientWidth)/step))
    for (const i of tiles.keys()) if (i<start || i>=end) remove(i)
    for (let i=start;i<end;i++) {
      const button = tiles.get(i) ?? tile(i)
      button.setAttribute('aria-pressed',String(i === selected))
      button.tabIndex = i === Math.max(start,Math.min(selected,end-1)) ? 0 : -1
    }
    void next()
  }
  const observer = new ResizeObserver(()=>layout(true))
  observer.observe(track)
  track.addEventListener('scroll',()=>layout(),{signal})
  signal.addEventListener('abort',()=>{ observer.disconnect(); clear() },{once:true})
  return (state:PhotoState,visible:boolean) => {
    track.hidden = !visible
    if (!visible) {
      if (items.length) clear()
      items = []
      return
    }
    const index = state.photos.indexOf(state.photo!)
    if (items === state.photos && selected === index && paused === state.loading) return
    const center = items !== state.photos || selected !== index
    if (items !== state.photos) {
      clear()
      // Let the browser size the whole track in the same layout as the
      // buttons. A resize callback must not resize its own observed track.
      track.style.setProperty('--photo-count',String(state.photos.length))
    }
    items = state.photos
    paused = state.loading
    if (paused) for (const i of pending.keys()) stop(i)
    selected = index
    layout(center)
  }
}
