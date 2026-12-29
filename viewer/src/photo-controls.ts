// SPDX-License-Identifier: Apache-2.0
import { filmstrip, type Thumbnail } from './strip'
import { capturePointer, holdsPointer, releasePointer } from './input'
import type { PhotoViewer, PhotoState } from './photo'
import type { CameraPort } from './port'

/** The divider is a CSS mask on the WebGL layer. Pointer hit testing still
 * covers the whole stage, and moving the wipe doesn't submit another draw. */
export function photoControls(viewer:PhotoViewer, controls:boolean, interactive:boolean, signal:AbortSignal, thumbnail:Thumbnail, port:CameraPort) {
  const {canvas} = viewer
  const root = canvas.parentElement!
  const label = canvas.getAttribute('aria-label')!
  const box = document.createElement('div')
  box.className = 'kf-match'
  box.innerHTML = `
    <div class="kf-dim" role="radiogroup" aria-label="View">
      <button form="" type="button" role="radio" data-view="3d" aria-label="3D orbit">3D</button>
      <button form="" type="button" role="radio" data-view="2d" aria-label="2D photo">2D</button>
    </div>
    <div class="kf-strip" role="group" aria-label="Calibrated photos" hidden><div></div>
    </div>
    <div class="kf-photos" role="group" aria-label="Calibrated photos">
      <button form="" type="button" data-move="-1" aria-label="Previous photo"></button>
      <label><span>Photo</span><input form="" type="number" inputmode="numeric" step="1" min="1" aria-label="Photo number"></label>
      <button form="" type="button" data-move="1" aria-label="Next photo"></button>
    </div>
    <div class="kf-wipe" tabindex="0" role="slider" aria-label="Model coverage" aria-orientation="horizontal"
      aria-valuemin="0" aria-valuemax="100"><i></i></div>
    <div class="kf-photo-message" role="status" hidden></div>`
  const get = <T extends HTMLElement=HTMLElement>(selector:string) => box.querySelector<T>(selector)!
  const two = get('[data-view="2d"]'), three = get('[data-view="3d"]')
  const dim = get('.kf-dim'), photos = get('.kf-photos')
  const field = get<HTMLInputElement>('.kf-photos input')
  const divider = get('.kf-wipe'), status = get('.kf-photo-message')
  const help = root.querySelector<HTMLElement>('.kf-help dl')!
  const [gesture,keys] = help.children
  const wipeHint = help.querySelectorAll<HTMLElement>('[data-wipe]')
  const nudge = root.querySelector<HTMLElement>('.kf-nudge')!
  const focus = () => canvas.focus({preventScroll:true})
  let active:number | undefined, previous:readonly number[] | undefined
  let selected:number | null = null, flat = false
  let contact:PointerEvent | undefined, initial = 0
  let last = -1
  box.hidden = true
  root.append(box)
  const stills = filmstrip(get('.kf-strip'),thumbnail,i=>run(viewer.selectPhoto(i)),signal)
  const run = (task:Promise<void>) => void task.catch(()=>{ /* reported by photoState */ })
  two.onclick = () => run(viewer.setView('2d'))
  three.onclick = () => run(viewer.setView('3d'))
  dim.onkeydown = e => {
    if (!['ArrowLeft','ArrowRight','ArrowDown','ArrowUp','Home','End'].includes(e.key)) return
    e.preventDefault()
    const target = e.key === 'Home' ? three : e.key === 'End' ? two : e.target === two ? three : two
    target.focus({preventScroll:true})
    target.click()
  }
  function choose(index:number) {
    const {photos,photo,pending} = viewer.photoState
    const next = photos[(photos.indexOf(pending ?? photo!) + index + photos.length) % photos.length]
    if (next !== undefined) run(viewer.selectPhoto(next))
  }
  for (const b of box.querySelectorAll<HTMLButtonElement>('[data-move]')) b.onclick = () => choose(Number(b.dataset.move))
  field.onchange = () => {
    const next = field.valueAsNumber-1
    field.value = selected === null ? '' : String(selected+1)
    if (previous?.includes(next) && next !== selected) run(viewer.selectPhoto(next))
  }
  field.onkeydown = e => {
    if (e.key === 'Enter') field.blur()
    else if (e.key === 'Escape') {
      field.value = selected === null ? '' : String(selected+1)
      focus()
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') choose(e.key === 'ArrowUp' ? 1 : -1)
    else return
    e.preventDefault()
  }
  function drag(e:PointerEvent) {
    if (e.pointerId !== active) return
    if (e.pointerType === 'touch') contact = e
    const rect = canvas.getBoundingClientRect()
    if (rect.width) viewer.setWipe(Math.max(0,Math.min(1,(e.clientX-rect.left)/rect.width)))
  }
  function end() {
    const id = active
    active = contact = undefined
    delete divider.dataset.dragging
    if (id !== undefined) releasePointer(divider,id)
  }
  // Browsers can keep :focus-visible after a pointer refocuses a slider.
  // Only actual keyboard navigation should accent the line.
  let tabbing = false
  const keyboard = () => { divider.dataset.keyboard = '' }
  const pointer = () => { tabbing = false; delete divider.dataset.keyboard }
  document.addEventListener('keydown',e=>{ tabbing = e.key === 'Tab' },{capture:true,signal})
  document.addEventListener('keyup',()=>{ tabbing = false },{capture:true,signal})
  divider.onfocus = () => { if (tabbing) keyboard() }
  divider.onblur = pointer
  root.addEventListener('pointerdown',pointer,{capture:true,signal})
  root.addEventListener('wheel',pointer,{capture:true,passive:true,signal})
  // A pinch can straddle the 50px divider. Adopt both real touch pointers
  // on the canvas in either order, without synthesizing any pointer events.
  function join(e:PointerEvent) {
    if (!contact || e.pointerType !== 'touch' || e.pointerId === contact.pointerId) return
    const first = contact
    end()
    port.touch?.(first)
    viewer.setWipe(initial)
  }
  canvas.addEventListener('pointerdown',join,{signal})
  if (port.wheel) divider.addEventListener('wheel',port.wheel,{passive:false,signal})
  divider.onpointerdown = e => {
    if (e.button !== 0) return
    if (e.pointerType === 'touch' && (contact || canvas.hasAttribute('data-dragging'))) {
      join(e)
      port.touch?.(e)
      return
    }
    if (active !== undefined) return
    initial = viewer.photoState.wipe
    e.preventDefault()
    active = e.pointerId
    divider.dataset.dragging = ''
    capturePointer(divider,e.pointerId)
    divider.focus({preventScroll:true})
    drag(e)
  }
  divider.onpointermove = e=>{
    if (active === e.pointerId && e.pointerType === 'mouse' && !(e.buttons & 1)) end()
    else drag(e)
  }
  divider.onpointerup = e => { if (active === e.pointerId) { drag(e); end() } }
  divider.onpointercancel = divider.onlostpointercapture = e => { if (active === e.pointerId) end() }
  divider.onpointerleave = e => { if (active === e.pointerId && !holdsPointer(divider,active)) end() }
  window.addEventListener('blur',()=>{ end(); pointer() },{signal})
  divider.onkeydown = e => {
    const step = e.shiftKey ? .1 : .01
    const {wipe} = viewer.photoState
    const target:Record<string,number> = {ArrowLeft:wipe-step,ArrowRight:wipe+step,
      ArrowDown:wipe-step,ArrowUp:wipe+step,PageDown:wipe-.1,PageUp:wipe+.1,Home:0,End:1}
    if (e.key === 'Escape') { end(); focus() }
    else if (Object.hasOwn(target,e.key)) {
      if (active === undefined) keyboard()
      viewer.setWipe(Math.max(0,Math.min(1,target[e.key])))
    }
    else return
    e.preventDefault()
  }
  canvas.addEventListener('keydown',e => {
    if (!controls || !interactive || e.ctrlKey || e.altKey || e.metaKey || !previous?.length) return
    if (e.key.toLowerCase() === 'v') run(viewer.setView(flat ? '3d' : '2d'))
    else if (flat && e.key === '[') choose(-1)
    else if (flat && e.key === ']') choose(1)
    else if (flat && e.key.toLowerCase() === 'w') {
      divider.focus({preventScroll:true})
      keyboard()
    }
    else return
    e.preventDefault()
  },{signal})
  function position(wipe:number) {
    const value = Math.round(wipe*10000)/100
    root.style.setProperty('--kf-wipe',wipe*100+'%')
    if (last !== value) {
      last = value
      divider.setAttribute('aria-valuenow',String(value))
      divider.setAttribute('aria-valuetext',Math.round(value)+'% model on left, photo on right')
    }
  }
  function presence(amount:number) {
    // Keep the handle at its real coordinate even on the way out to 3D.
    // An invisible strip must not intercept input during the turn.
    divider.hidden = !interactive || (!flat && !amount)
    divider.style.opacity = String(.9*amount)
    divider.inert = !flat || !amount
    if (!flat && !root.hasAttribute('data-transition')) root.style.removeProperty('--kf-wipe')
  }
  function update(state:PhotoState,thumbs:boolean) {
    const {view,photo,loading,error} = state
    const on = view === '2d'
    const changed = flat!==on || previous!==state.photos
    box.hidden = !controls || (!state.photos.length && !error && !loading)
    dim.hidden = !state.photos.length
    photos.hidden = !on || thumbs || state.photos.length < 2
    stills(state,controls && thumbs && on && state.photos.length > 1)
    if (!on) end()
    if (flat !== on) {
      flat = on
      root.toggleAttribute('data-match',on)
      canvas.setAttribute('aria-label', !on ? label : !interactive ? 'Aligned photo and model' :
        'Aligned photo. Drag or use arrows to pan. Plus and minus zoom.' +
        (controls ? ' W focuses the divider. V returns to orbit.' : ''))
      gesture.textContent = on ? 'Pan' : 'Orbit'
      keys.textContent = on ? 'Drag, arrows or two fingers' : 'Drag or arrows'
      for (const hint of wipeHint) hint.hidden = !on
      nudge.hidden = on
      root.setAttribute('aria-label',on ? 'Photo and 3D model comparison' : '3D viewer')
    }
    if (on) position(state.wipe)
    two.setAttribute('aria-checked',String(on))
    three.setAttribute('aria-checked',String(!on))
    two.tabIndex = on ? 0 : -1
    three.tabIndex = on ? -1 : 0
    if (previous !== state.photos) {
      previous = state.photos
      field.max = String((previous.at(-1)??0)+1)
      field.style.width = Math.max(2,field.max.length+1)+'ch'
      selected = null
    }
    if (selected !== photo) {
      selected = photo
      field.value = photo === null ? '' : String(photo+1)
    }
    status.hidden = !loading && !error
    const message = loading ? 'Loading photo…' : error?.message ?? ''
    if (message !== status.textContent) status.textContent = message
    if (changed) port.layout?.()
  }
  signal.addEventListener('abort',end,{once:true})
  return {update,position,presence}
}
