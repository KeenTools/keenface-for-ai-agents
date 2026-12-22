// SPDX-License-Identifier: Apache-2.0
import { ViewerError, type Control, type ControlPosition, type Positions } from './api'
import { fields } from './lighting'

const defaults:Record<Control,ControlPosition> = {
  open:'top-left', settings:'bottom-right', inspect:'bottom-right', reset:'bottom-right', help:'bottom-right', fullscreen:'bottom-right',
  shading:'right', wireframe:'right', solid:'right', textured:'right', maps:'right',
  info:'bottom-left', view:'top', photos:'bottom', references:'top-left',
}
const anchors = ['top-left','top','top-right','right','bottom-right','bottom','bottom-left','left']

export function positions(input?:Positions|null):Positions|undefined {
  if (input==null) return
  fields(input,defaults,'positions')
  const copy = {...input}
  for (const [key,value] of Object.entries(copy)) {
    if (key==='references' && typeof value==='object') {
      fields(value,{relativeTo:'',side:''},'positions',true)
      if (!['open','settings','inspect','reset','help','fullscreen','wireframe','solid','textured','maps'].includes(value.relativeTo)
        || !['left','right'].includes(value.side)) throw new ViewerError('positions')
      copy.references = Object.freeze({...value})
    } else if (typeof value!=='string' || !anchors.includes(value)) throw new ViewerError('positions')
  }
  if (Object.keys(copy).length) return Object.freeze(copy)
}

type Box = { x:number; y:number; w:number; h:number }

// The nearest available position is either the requested one, a container
// edge or an edge of an occupied rectangle. The search runs on layout only.
export function reserve(used:Box[], W:number,H:number,pad:number,side:ControlPosition | {x:number;y:number},w:number,h:number) {
  const maxX = W-w-pad, maxY = H-h-pad
  const x = typeof side==='object' ? side.x : side.endsWith('left') ? pad : side.endsWith('right') ? maxX : (W-w)/2
  const y = typeof side==='object' ? side.y : side.startsWith('top') ? pad : side.startsWith('bottom') ? maxY : (H-h)/2
  const xs = [x,pad,maxX], ys = [y,pad,maxY]
  for (const b of used) {
    xs.push(b.x+b.w+pad,b.x-w-pad)
    ys.push(b.y+b.h+pad,b.y-h-pad)
  }
  let best:Box|undefined, score=Infinity
  for (const a of xs) for (const b of ys) {
    if (a<pad || b<pad || a>maxX || b>maxY) continue
    const d = (x-a)**2+(y-b)**2
    if (d>=score || used.some(r=>a<r.x+r.w+pad && a+w+pad>r.x && b<r.y+r.h+pad && b+h+pad>r.y)) continue
    best = {x:a,y:b,w,h}
    score = d
    if (!d) return best
  }
  return best
}

function place(el:HTMLElement,x:number,y:number) {
  el.dataset.placed = ''
  el.style.setProperty('--x',x+'px')
  el.style.setProperty('--y',y+'px')
}

export function clearPositions(root:HTMLElement) {
  root.removeAttribute('data-positioned')
  root.querySelector('.kf-bases')?.remove()
  for (const el of root.querySelectorAll<HTMLElement>('[data-placed],[data-above],[data-before],.kf-maps,.kf-maps button')) {
    for (const key of ['placed','above','before']) delete el.dataset[key]
    for (const key of ['x','y','tip-width','length']) el.style.removeProperty('--'+key)
  }
  root.querySelector<HTMLElement>('.kf-caption')!.style.visibility=''
}

// Keep each original control in its toolbar for roving focus and shortcuts.
// Only their visual positions change. No layout reads occur during a drag.
export function arrange(root:HTMLElement, custom:Positions, unit:number, maps:number) {
  const W=root.clientWidth, H=root.clientHeight
  if (!W || !H) return
  const css = getComputedStyle(root)
  const px = (key:string)=>parseFloat(css.getPropertyValue('--'+key))
  const folded=root.hasAttribute('data-fold')
  const groups = new Map<ControlPosition, HTMLElement[]>()
  const find=(s:string)=>root.querySelector<HTMLElement>(s)
  const base=find('.kf-bases') ?? document.createElement('div')
  const auto = Object.keys(custom).every(key=>key==='references')
  root.dataset.positioned = auto ? 'auto' : ''
  for (const el of root.querySelectorAll(folded?'.kf-maps button':'.kf-maps')) el.removeAttribute('data-placed')
  if (!base.parentNode) {
    base.className='kf-bases'
    base.setAttribute('aria-hidden','true')
    root.prepend(base)
  }
  const toolbar = '[data-action=open],.kf-tools>button:not([data-action=references]),.kf-rail>button'
  const ref = find('[data-action=references]'), location = custom.references
  let partner:HTMLElement|undefined
  const add = (anchor:ControlPosition,button:HTMLElement)=>{
    if (!groups.has(anchor)) groups.set(anchor,[])
    groups.get(anchor)!.push(button)
  }
  for (const button of root.querySelectorAll<HTMLElement>(toolbar+(folded?'':',.kf-maps button'))) {
    if (!button.getClientRects().length) continue
    const key = (button.closest('.kf-maps') ? 'maps' : button.dataset.action ?? button.dataset.mode) as Exclude<Control,'references'>
    const anchor = custom[key] ?? (button.closest('.kf-rail') ? custom.shading : undefined) ?? defaults[key]
    if (!partner && ref?.offsetWidth && typeof location==='object' && location.relativeTo===key) partner = button
    add(anchor,button)
  }
  if (!partner && ref?.offsetWidth) add(typeof location==='string' ? location : defaults.references,ref)
  const view=find('.kf-dim'), strip=find('.kf-strip'), picker=find('.kf-photos'), info=find('.kf-caption')
  const used:Box[]=[]
  const trays:HTMLElement[]=[]
  // Prefer a free central handle. In a crowded corner wrap a row before
  // spilling into the opposite edge. The photo strip can scroll independently.
  const layout=(small:boolean)=>{
    const edge=small?3:px('edge'), pad=small?1:px('pad'), gap=pad+1, full=unit+2*gap
    const innerW=W-2*edge, innerH=H-2*edge
    const fit=(where:ControlPosition,w:number,h:number)=> {
      const box=reserve(used,innerW+2*gap,innerH+2*gap,gap,where,w,h)
      if (box) {
        used.push(box)
        return {...box,x:box.x+edge-gap,y:box.y+edge-gap}
      }
    }
    function block(el:HTMLElement|null,key:'info'|'view'|'photos') {
      if (!el?.offsetWidth) return true
      const box=fit(custom[key]??defaults[key],Math.ceil(el.offsetWidth),Math.ceil(el.offsetHeight))
      if (auto && !small && key==='view' && box && box.y>edge) return false
      if (box) place(el,box.x,box.y)
      return !!box
    }
    trays.length=used.length=0
    if (root.hasAttribute('data-match')) used.push({x:innerW/2+gap-13,y:innerH/2+gap-10,w:26,h:20})
    function photoControls() {
      if (!block(view,'view') || !block(picker,'photos')) return false
      if (!strip?.offsetWidth) return true
      const still=px('still')
      const w=Math.min(strip.firstElementChild!.scrollWidth,Math.max(still,Math.floor(innerW*.5)))
      let box
      for (let width=small?still:w;!box; width=Math.max(still,width-still)) {
        const corner=auto && root.hasAttribute('data-low')
        box=fit(corner?'bottom-left':custom.photos??defaults.photos,width,strip.offsetHeight)
        if (width<=still) break
      }
      if (!box) return false
      strip.style.setProperty('--length',box.w+'px')
      place(strip,box.x,box.y)
      return true
    }
    // The automatic layout can shorten the filmstrip to keep the tools at
    // the edges. Give explicitly positioned photo controls priority instead.
    if (!auto && !photoControls()) return false
    function tray(x:number,y:number,w:number,h:number) {
      const el=document.createElement('i')
      place(el,x,y)
      el.style.width=w+'px'
      el.style.height=h+'px'
      trays.push(el)
    }
    function tool(el:HTMLElement,x:number,y:number) {
      place(el,x,y)
      el.toggleAttribute('data-above',y+unit/2>H/2)
      el.toggleAttribute('data-before',x+unit/2>W/2)
      el.style.setProperty('--tip-width',Math.max(x+unit,W-x)-gap+'px')
    }
    // Reserve the pair together, even across a wrap. On a vertical edge the
    // reference sits beside its partner without adding a row to the rail.
    const before = typeof location==='object' && location.side==='left', stride = unit+pad
    for (const [anchor,buttons] of groups) {
      const vertical=anchor==='left' || anchor==='right'
      const pair = partner ? buttons.indexOf(partner) : -1
      for (let i=0;i<buttons.length;) {
        let n=buttons.length-i, box:Box|undefined, extra=0
        for (;n>0;n--) {
          const length=full+stride*(n-1)
          extra = pair>=i && pair<i+n ? stride : 0
          box=fit(anchor,(vertical?full:length)+extra,vertical?length:full)
          if (box) break
        }
        if (!box) return false
        const start = box.x+(vertical && before ? extra : 0)
        tray(start,box.y,vertical?full:box.w,box.h)
        for(let j=0;j<n;j++,i++){
          const el=buttons[i], d=j*stride
          const x=start+gap+(vertical?0:d+(i>pair || (before && i===pair) ? extra : 0)),y=box.y+gap+(vertical?d:0)
          if (el===partner) {
            const rx=x+(before?-stride:stride)
            tool(ref!,rx,y)
            if (vertical) tray(rx-pad/2,y-pad/2,stride,stride)
          }
          tool(el,x,y)
          if (el.dataset.action==='maps') {
            const w=3*unit+2*gap,h=Math.ceil(maps/3)*unit+2*gap
            const clamp=(v:number,limit:number)=>Math.max(3,Math.min(v,limit-3))
            place(find('.kf-maps')!,clamp(x<W/2-unit/2?x+unit+8:x-w-8,W-w),clamp(y+(unit-h)/2,H-h))
          }
        }
      }
    }
    if (auto && !photoControls()) return false
    if (info) {
      info.style.visibility=''
      if (!block(info,'info')) info.style.visibility='hidden'
    }
    return true
  }
  if (!layout(false) && !layout(true)) {
    // At impractically small sizes fall back to the standard compact controls.
    clearPositions(root)
  } else base.replaceChildren(...trays)
}
