// SPDX-License-Identifier: Apache-2.0
import type { Channel, MapSources } from './api'
import { icon } from './icons'
import { reserve } from './positions'

type Button = HTMLButtonElement
type Tile = HTMLCanvasElement | undefined
type Gallery = {
  readonly count:number
  at(i:number, edge:number, current:()=>boolean): Tile | Promise<Tile>
}
const focus = (el:HTMLElement)=>el.focus({preventScroll:true})

// Prefer a single row alongside the trigger. Trade visible cells for space
// before covering the model or any of the controls on a short stage.
function referenceStrip(root:HTMLElement, button:Button, total:number) {
  const W=root.clientWidth, H=root.clientHeight, unit=button.offsetHeight
  const ideal = Math.max(36,Math.min(96,2*unit,Math.floor(H/5),Math.floor(W/6)))
  const rect = (el:HTMLElement)=>({x:el.offsetLeft,y:el.offsetTop,w:el.offsetWidth,h:el.offsetHeight})
  const trigger = rect(button)
  const used = [trigger]
  for (const el of root.querySelectorAll<HTMLElement>('.kf-bases i,.kf-dim,.kf-strip,.kf-photos'))
    if (el.offsetWidth) used.push(rect(el))
  let best, cost=Infinity
  for (const step of new Set([ideal,Math.max(36,Math.floor(ideal*.75)),48,40,32,28])) {
    if (step>ideal || (step===28 && best)) continue
    const height=step+6, nav=Math.min(36,Math.max(28,step-10),unit-4,step-4)
    const y = Math.max(4,Math.min(H-height-4,trigger.y+(unit-height)/2))
    // On a very short stage allow the row to overlap the edges of the
    // trays, keeping button centers and the entire trigger accessible.
    const pad = step===28 ? 13 : step===32 ? 6 : 0
    const keep = pad ? used.map(b=>b===trigger?b:{x:b.x+pad,y:b.y+pad,w:b.w-2*pad,h:b.h-2*pad}) : used
    for (let count=Math.min(6,total);count;count--) {
      const width=count*step+12+(count<total?3:1)*nav
      if (width>W-12) continue
      const x = trigger.x+unit/2<W/2 ? trigger.x+unit+10 : trigger.x-width-10
      const box = reserve(keep,W,H,pad?1:4,{x,y},width,height)
      if (!box) continue
      const d = Math.abs(box.x-x)+4*Math.abs(box.y-y)-Math.min(count,3)*unit*.75-step-count
      if (d<cost) {
        best={...box,count,step,nav}
        cost=d
      }
      if (box.x===x && box.y===y) break
    }
  }
  return best
}

// The rail may be transformed, folded or split across several stage edges.
// Keep the gallery beside it in tab order and out of its stacking context.
export function mapTip(root:HTMLElement, buttons:Button[], signal:AbortSignal) {
  const tip = document.createElement('div')
  tip.className = 'kf-sources'
  tip.tabIndex = -1
  tip.setAttribute('role','group')
  tip.innerHTML = `
    <div class="kf-source-row"></div>
    <div aria-live="polite"><span></span><small></small></div>
    <button form="" type="button" data-step="-1" aria-label="Previous textures">${icon('arrow')}</button>
    <button form="" type="button" data-step="1" aria-label="Next textures">${icon('arrow')}</button>
    <button form="" type="button" data-close aria-label="Close textures">${icon('close')}</button>`
  const row = tip.querySelector('div')!
  const title = tip.querySelector('span')!, status = tip.querySelector('small')!
  const [prev,next,close] = tip.querySelectorAll('button')
  let maps:MapSources | undefined, anchor:Button | undefined
  let sources:Gallery
  let references = false
  let label = '', step = 0, count = 0, detail = -1, selected = 0
  let touch = false, fixed = false, timer = 0
  let zone:DOMRect
  const cells:Button[] = []

  function clear(el:HTMLElement=row) {
    // Drop the backing stores even when a host retains the removed DOM.
    for (const tile of el.querySelectorAll('canvas')) tile.width = tile.height = 0
    el.replaceChildren()
    if (el===row) cells.length = 0
  }
  function hide() {
    clearTimeout(timer)
    if (!anchor) return
    if (references) anchor.setAttribute('aria-expanded','false')
    references = false
    anchor = undefined
    detail = -1
    tip.remove()
    clear()
  }
  function dismiss() {
    if (anchor && tip.contains(document.activeElement)) focus(anchor.hidden ? root.querySelector('.kf-canvas')! : anchor)
    hide()
  }
  function range(first:number, last:number, size='') {
    const total = sources.count, more = total > (detail<0 ? count : 1)
    prev.hidden = next.hidden = !more
    prev.setAttribute('aria-disabled',String(detail<0 ? row.scrollLeft<=0 : first===0))
    next.setAttribute('aria-disabled',String(detail<0 ? row.scrollLeft>=(total-count)*step : last===total))
    status.textContent = (more ? (first+1)+(last>first+1?'–'+last:'')+' / '+total : '') +
      (size && more ? ' · ' : '') + size
  }
  // A slot belongs to a single request. A late decode must not populate a
  // different cell after a fling, or a detail view that has already closed.
  async function render(i:number, slot:HTMLElement, large=false) {
    const current = ()=>row.contains(slot)
    const edge = references ? (large?2048:192) : (large?1024:96)
    const image = await (sources.at(i,edge,current) ?? (large && sources.at(i,96,current)))
    if (!current()) {
      if (image) image.width = image.height = 0
      return
    }
    const name = label+' '+(i+1)
    if (!image) {
      slot.textContent = 'Unavailable'
      if (large) range(i,i+1,'Unavailable')
      else cells[i].setAttribute('aria-label',name+' · Unavailable')
      return
    }
    const size = image.dataset.size!
    if (large) {
      range(i,i+1,size)
      image.setAttribute('role','img')
      image.setAttribute('aria-label',name)
      slot.replaceWith(image)
      fit(image)
    } else {
      slot.dataset.size = size
      slot.append(image)
      cells[i].setAttribute('aria-label',name+' · '+size)
    }
  }
  function fit(image:HTMLCanvasElement) {
    const [w,h] = image.dataset.size!.split('×').map(Number)
    image.style.width = Math.min(row.clientWidth,row.clientHeight*w/h)+'px'
    image.style.height = 'auto'
  }
  // The empty buttons give the browser a native touch scroller. Only read
  // pixels for the visible part, even after jumping straight to the end.
  function visible() {
    if (!anchor || detail>=0) return
    const left = Math.max(0,Math.min(cells.length-count,row.scrollLeft/step))
    const first = Math.floor(left), last = Math.ceil(left+count)
    range(first,last)
    for (let i=0;i<cells.length;i++) {
      const cell = cells[i]
      if (i<first || i>=last) {
        if (cell.firstChild) clear(cell)
      } else if (!cell.firstChild) {
        const frame = document.createElement('i')
        cell.append(frame)
        void render(i,frame)
      }
    }
    const current = Math.max(Math.round(left),Math.min(selected,Math.round(left)+count-1))
    cells[selected].tabIndex = -1
    cells[current].tabIndex = 0
    selected = current
  }
  function reveal(i:number) {
    cells[selected].tabIndex = -1
    selected = i
    if (i*step < row.scrollLeft) row.scrollLeft = i*step
    else if ((i+1-count)*step > row.scrollLeft) row.scrollLeft = (i+1-count)*step
    visible()
    focus(cells[i])
  }
  function list(i=0) {
    clear()
    detail = -1
    tip.removeAttribute('data-detail')
    close.setAttribute('aria-label',references?'Close references':'Close textures')
    for (let n=0;n<sources.count;n++) {
      const b = document.createElement('button')
      b.type = 'button'
      b.setAttribute('form','')
      b.dataset.source = String(n)
      b.setAttribute('aria-label',label+' '+(n+1))
      b.tabIndex = -1
      cells.push(b)
    }
    row.append(...cells)
    selected = i
    row.scrollLeft = Math.min(i,cells.length-count)*step
    visible()
  }
  function inspect(i:number) {
    if (detail===i) return
    clear()
    detail = i
    tip.dataset.detail = String(i)
    close.setAttribute('aria-label',references?'Back to references':'Back to textures')
    range(i,i+1)
    const slot = document.createElement('span')
    slot.textContent = 'Loading…'
    row.append(slot)
    void render(i,slot,true)
    if (!tip.contains(document.activeElement) || document.activeElement===row) focus(close)
  }
  function back() {
    if (detail<0) return dismiss()
    list(detail)
    if (references && anchor) position(anchor,anchor)
    focus(cells[selected])
  }
  function move(delta:number) {
    if (detail<0) row.scrollLeft = (Math.round(row.scrollLeft/step)+count*delta)*step
    else inspect(Math.max(0,Math.min(sources.count-1,detail+delta)))
  }
  function show(button:Button, target=button, keep=false, images?:Gallery) {
    if (target===anchor) { fixed ||= keep; return }
    hide()
    const entry = images ?? maps?.get(button.dataset.mode as Channel)
    if (!entry?.count) return
    anchor = target
    fixed = keep
    sources = entry
    references = !!images
    label = references ? 'Reference' : button.getAttribute('aria-label')!
    tip.setAttribute('aria-label',references?'References':label+' textures')
    if (references) target.setAttribute('aria-expanded','true')
    const noun = references?'references':'textures'
    prev.setAttribute('aria-label','Previous '+noun)
    next.setAttribute('aria-label','Next '+noun)
    root.querySelector('.kf-rail')!.after(tip)
    position(button,target)
  }
  function position(button:Button, target:Button) {
    const w = root.clientWidth, h = root.clientHeight, box = root.getBoundingClientRect()
    const group = root.hasAttribute('data-fold') ? target.closest<HTMLElement>('.kf-maps') ?? target : target
    const rect = group.getBoundingClientRect()
    if (!rect.width || !box.width || !box.height || w<120 || h<90) return hide()
    if (detail>=0) {
      const image = row.querySelector('canvas')
      if (image) fit(image)
      return
    }
    const strip = references && referenceStrip(root,target,sources.count)
    tip.toggleAttribute('data-references',!!strip)
    if (strip) {
      tip.style.setProperty('--ref-nav',strip.nav+'px')
      size(strip.count,strip.step,strip.w,false,false)
      tip.style.left = strip.x+'px'
      tip.style.top = strip.y+'px'
      return
    }
    const x = (rect.left-box.left)*root.offsetWidth/box.width
    const y = (rect.top-box.top)*root.offsetHeight/box.height
    const right = w-x-group.offsetWidth, below = h-y-group.offsetHeight
    const space = Math.max(x,right)-12, above = y>below
    const horizontal = root.hasAttribute('data-positioned') && group===button &&
      buttons.some(b=>b!==button && !b.hidden && b.offsetTop===button.offsetTop)
    const side = !references && !horizontal && space>=184
    let top = side || above ? 6 : h-below+6
    let bottom = side || !above ? h-6 : y-6
    // A tap folds the map grid back into its trigger. Leave room for the
    // tools and filmstrip along the bottom of short stages.
    if (target.dataset.action==='maps' && h<=315) {
      for (const el of root.querySelectorAll('.kf-tools button,.kf-strip,.kf-dim,[data-action=open]')) {
        const r = el.getBoundingClientRect()
        if (!r.width) continue
        const edge = (r.top-box.top)*root.offsetHeight/box.height
        if (edge>h/2) bottom = Math.min(bottom,edge-4)
        else if (edge<30) top = Math.max(top,edge+r.height*root.offsetHeight/box.height+4)
      }
      if (bottom-top<48) top = 6
    }
    const height = bottom-top, head = 10+Math.max(30,Math.min(48,target.offsetHeight-6))
    const compact = references || height<head+40
    const short = compact && sources.count<=3
    const available = Math.floor((compact ? w-12-(short ? 100 : 144) : side ? space : w-12)-12)
    const columns = short ? sources.count : Math.max(1,Math.min(6,sources.count,Math.floor(available/(compact ? 36 : 54))))
    const sizes = !references && height>=head+86 && available/columns>=68
    const stride = Math.max(30,Math.min(102,target.offsetHeight*2+6,Math.floor(available/columns),
      Math.floor(height-(compact ? 6 : sizes ? head+18 : head))))
    const width = compact ? w-12 : Math.max(184,columns*stride+12)
    size(columns,stride,width,compact,sizes)
    if (!references && width>=300 && !compact) title.textContent += ' · '+button.getAttribute('aria-description')
    const tw = tip.offsetWidth, th = tip.offsetHeight
    const px = side ? (x>right ? x-tw-6 : x+group.offsetWidth+6) : x+(group.offsetWidth-tw)/2
    const py = side ? y+(group.offsetHeight-th)/2 : above ? bottom-th : top
    tip.style.left = Math.max(6,Math.min(w-tw-6,px))+'px'
    tip.style.top = Math.max(6,Math.min(bottom-th,Math.max(top,py)))+'px'
    // Track the whole passage without putting a transparent hit target over
    // the model. There is no expiry while crossing the gap in either direction.
    const r = tip.getBoundingClientRect()
    const left = Math.min(rect.left,r.left), start = Math.min(rect.top,r.top)
    zone = new DOMRect(left,start,Math.max(rect.right,r.right)-left,Math.max(rect.bottom,r.bottom)-start)
  }
  function size(columns:number,stride:number,width:number,compact:boolean,sizes:boolean) {
    const left = step ? Math.round(row.scrollLeft/step) : 0
    count = columns
    step = stride
    tip.toggleAttribute('data-small',compact)
    tip.toggleAttribute('data-sizes',sizes)
    tip.style.setProperty('--tile',step-6+'px')
    tip.style.setProperty('--row',step*count+'px')
    tip.style.setProperty('--width',width+'px')
    title.textContent = references ? 'References' : label
    if (!cells.length) list()
    else {
      row.scrollLeft = Math.max(left,selected-count+1)*step
      visible()
    }
  }
  const transient = ()=>!fixed && detail<0 && !tip.contains(document.activeElement)
  root.addEventListener('pointermove',e=>{
    if (e.pointerType==='touch' || e.buttons || detail>=0 || references) return
    clearTimeout(timer)
    const b = (e.target as Element).closest<Button>('.kf-maps button')
    if (anchor && e.clientX>=zone.left && e.clientX<=zone.right && e.clientY>=zone.top && e.clientY<=zone.bottom) {
      // A diagonal approach can cross another chip in a folded grid.
      if (b && b!==anchor) timer = window.setTimeout(()=>show(b),220)
    } else if (b) show(b)
    else if (transient()) hide()
  },{signal})
  root.addEventListener('pointerleave',e=>{ if (e.pointerType!=='touch' && transient()) hide() },{signal})
  root.addEventListener('pointerdown',e=>{ touch=e.pointerType==='touch'; clearTimeout(timer) },{signal})
  for (const b of buttons) {
    b.addEventListener('focus',()=>{ if (b.matches(':focus-visible')) show(b,b,true) },{signal})
  }
  root.addEventListener('keydown',e=>{
    if (anchor===e.target && detail<0 && e.key==='Tab' && !e.shiftKey) { e.preventDefault(); reveal(selected) }
  },{signal})
  row.onscroll = visible
  tip.onclick = e=>{
    e.stopPropagation()
    const b = (e.target as Element).closest('button')
    if (!b) return
    focus(b)
    if (b===close) back()
    else if (b.dataset.step) move(Number(b.dataset.step))
    else inspect(Number(b.dataset.source))
  }
  tip.onkeydown = e=>{
    if (e.ctrlKey || e.metaKey || e.altKey) return
    if (e.key==='Tab' && e.shiftKey && e.target===cells[selected] && anchor) {
      e.preventDefault()
      focus(anchor)
      return
    }
    const i = detail<0 ? selected : detail
    const dest = e.key==='Home' ? 0 : e.key==='End' ? sources.count-1 :
      e.key==='ArrowLeft' ? i-1 : e.key==='ArrowRight' ? i+1 : undefined
    if (dest===undefined) return
    e.preventDefault()
    if (dest<0 || dest>=sources.count) return
    if (detail<0) reveal(dest)
    else inspect(dest)
  }
  // Keep native scrolling on the strip. A flick on a single image must
  // not start a browser fling that swallows the next tap on an arrow.
  let swipe = NaN
  row.ontouchstart = e=>{
    if (detail<0) return
    e.preventDefault()
    swipe = e.touches.length===1 ? e.touches[0].clientX : NaN
  }
  row.ontouchend = e=>{
    const dx = swipe-e.changedTouches[0].clientX
    if (detail>=0 && Math.abs(dx)>30) move(Math.sign(dx))
    swipe = NaN
  }
  let wheel = 0, last = 0
  tip.addEventListener('wheel',e=>{
    e.preventDefault()
    const delta = (Math.abs(e.deltaX)>Math.abs(e.deltaY) ? e.deltaX : e.deltaY) *
      (e.deltaMode===1 ? 18 : e.deltaMode===2 ? row.clientWidth : 1)
    if (detail<0) row.scrollLeft += delta
    else {
      if (e.timeStamp-last>250 || delta*wheel<0) wheel=0
      last = e.timeStamp
      wheel += delta
      if (Math.abs(wheel)>=60) { move(Math.sign(wheel)); wheel=0 }
    }
  },{passive:false,signal})
  document.addEventListener('keydown',e=>{
    if (!anchor || e.key!=='Escape') return
    if (references && root.contains(e.target as Node) && detail<0) { e.preventDefault(); focus(anchor); hide() }
    else if (tip.contains(document.activeElement)) { e.preventDefault(); back() }
    else hide()
  },{capture:true,signal})
  window.addEventListener('blur',hide,{signal})
  signal.addEventListener('abort',hide,{once:true})
  return {
    hide() { if (!references) dismiss() },
    set(value?:MapSources) { if (!references) hide(); maps=value },
    layout() { if (references && anchor) position(anchor,anchor) },
    reset() { if (references) dismiss() },
    toggle(button:Button, images:Gallery) {
      if (references) return dismiss()
      show(button,button,true,images)
      if (references) focus(cells[selected])
    },
    inside(e:Event) {
      if (!anchor) return false
      const path = e.composedPath()
      if (path.includes(tip)) return true
      if (references && detail<0 && path.includes(root) &&
          (e.target as Element).closest('.kf-canvas,.kf-wipe')) return false
      if (!path.includes(anchor)) hide()
      return false
    },
    tap(button:Button,target:Button) {
      if (touch) show(button,target,true)
      touch = false
    },
  }
}
