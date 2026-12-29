// SPDX-License-Identifier: Apache-2.0
import { channels, type Channel, type Direction, type Mode, type ModelInfo, type Morph, type Part, type UVLayout, type Viewer } from './api.js'
import { mappedUV, maxUVFaces, maxUVGroups, uvCoverage, uvOutline, uvResolution } from './uv'
import { capturePointer, holdsPointer, releasePointer } from './input'

const pages = { model:'Model', clips:'Animation', morphs:'Shapes', uv:'UV' } as const
type Page = keyof typeof pages
const keys = Object.keys(pages) as Page[]
const directions:Direction[] = ['front','left','top','back','right','bottom']
const fmt = new Intl.NumberFormat('en-US', {maximumFractionDigits:2})
const text = (value:string) => value.slice(0,256)
const count = (n:number,label:string) => fmt.format(n)+' '+label+(n===1?'':'s')
const clamp = (x:number,min:number,max:number) => Math.min(max,Math.max(min,x))
const clean = (s:string) => s.toLowerCase().replace(/[\s.:_-]/g,'')
const sec = (n:number) => n.toFixed(2)+' s'
const partName = (part:Part,i:number) => text(part.name) || 'Part '+(i+1)

function group(morph:Morph) {
  if (morph.group?.trim()) return text(morph.group)
  const name = clean(morph.name)
  for (const [prefix,label] of [['brow','Brows'],['eye','Eyes'],['mouth','Mouth'],['jaw','Jaw'],
    ['nose','Nose'],['cheek','Cheeks'],['tongue','Tongue']]) {
    if (name.includes(prefix)) return label
  }
  return 'Other'
}

// The template contains only application strings. Model and animation names
// are untrusted and always assigned through textContent or native options.
function markup(id:string) {
  const button = (cmd:string,label:string,aria='') =>
    `<button form="" type="button" data-ki="${cmd}"${aria?' aria-label="'+aria+'"':''}>${label}</button>`
  const tick = (key:string,label:string) =>
    `<label class="ki-check"><input form="" type="checkbox" data-ki="${key}">${label}</label>`
  const search = (key:string,label:string) =>
    `<input form="" type="search" data-ki="${key}" aria-label="${label}" placeholder="${label}" autocomplete="off" spellcheck="false" maxlength="256">`
  const range = (key:string,label:string,min:number,max:number,step:number) =>
    `<label class="ki-range">${label}<input form="" type="range" aria-label="${label}" min="${min}" max="${max}" step="${step}" data-ki="${key}"><span></span></label>`
  const page = (key:Page) =>
    `<div role="tabpanel" data-page="${key}" id="${id}-${key}" aria-labelledby="${id}-tab-${key}" hidden>`
  const pager = (what:string) =>
    `<div class="ki-pager" data-ki="${what}-pages" hidden>${button(what+'-back','Previous','Previous '+what)}<span></span>${button(what+'-next','Next','Next '+what)}</div>`
  return `
    <header>
      <strong>Inspect</strong>
      <select form="" data-ki="page" aria-label="Inspector section"></select>
      ${button('close','<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M6 18 18 6"/></svg>','Close inspector')}
    </header>
    <div role="tablist" aria-label="Inspector sections">
      ${keys.map(key=>`<button form="" type="button" role="tab" id="${id}-tab-${key}" data-tab="${key}"
        aria-controls="${id}-${key}">${pages[key]}</button>`).join('')}
    </div>
    <div data-ki="message" role="status" hidden></div>
    <div class="ki-scroll">
      ${page('model')}
        <strong class="ki-name" data-ki="name" dir="auto"></strong>
        <dl data-ki="stats"></dl>
        <div class="ki-row"><h3>Display</h3>${button('reset','Reset','Reset inspection')}</div>
        <label class="ki-field">Shading<select form="" data-ki="shading"></select></label>
        <div class="ki-options">
          ${tick('wireOverlay','Wire overlay')}${tick('checker','UV checker')}
          ${tick('skeleton','Skeleton')}${tick('weights','Weights')}
        </div>
        ${range('explode','Explode',0,1,.01)}
        ${range('turntable','Turntable',-180,180,1)}
        <section class="ki-camera" aria-label="Camera">
          <div class="ki-row"><h3>Camera</h3>${button('reset-camera','Reset','Reset camera view')}</div>
          <div class="ki-directions" role="group" aria-label="Camera direction">
            ${directions.map(dir=>button('view-'+dir,dir[0].toUpperCase()+dir.slice(1))).join('')}
          </div>
          <div class="ki-row"><h3>Field of view</h3>${tick('auto-fov','Auto')}</div>
          ${range('fov','Vertical',10,90,1)}
        </section>
        <div class="ki-row"><h3 data-ki="part-count"></h3>${button('all','Show all','Show all parts')}</div>
        ${search('parts','Search parts or materials')}
        <div class="ki-list" data-ki="part-list"></div>
        ${pager('parts')}
      </div>
      ${page('clips')}
        ${search('animations','Search animations')}
        <label class="ki-field">Animation clip<select form="" data-ki="clip"></select></label>
        <div class="ki-row">
          ${button('play','Play')}${button('play-all','Play all')}${button('rest','Rest pose')}
        </div>
        <details data-ki="together" hidden><summary></summary><ul></ul></details>
        <div class="ki-row ki-times"><span data-ki="time"></span><span data-ki="duration"></span></div>
        <input form="" type="range" min="0" step="any" data-ki="seek" aria-label="Animation time">
        <div class="ki-row ki-controls">
          ${button('start','Start','Go to start')}
          ${button('previous','− 1/30 s','Step back one thirtieth of a second')}
          ${button('next','+ 1/30 s','Step forward one thirtieth of a second')}
          ${button('end','End','Go to end')}
        </div>
        <div class="ki-row">
          <label class="ki-row">Seconds<input form="" type="number" inputmode="decimal" min="0" step="any"
            data-ki="seconds" aria-label="Time in seconds" required></label>
          ${tick('loop','Loop')}
        </div>
        ${range('speed','Speed',.1,4,.05)}
        <p>Scrub or enter seconds to pause on a pose. Each step is 1/30 second.</p>
      </div>
      ${page('morphs')}
        <div class="ki-row"><h3 data-ki="morph-count"></h3>${button('reset-morphs','Reset all','Reset all blendshapes')}</div>
        ${search('shapes','Search blendshapes')}
        <select form="" aria-label="Blendshape group" data-ki="group"></select>
        <div class="ki-list" data-ki="morph-list"></div>
        ${pager('shapes')}
      </div>
      ${page('uv')}
        <select form="" data-ki="uv-part" aria-label="UV part"></select>
        <div class="ki-row">
          <select form="" data-ki="uv-set" aria-label="UV set"></select>
          ${button('out','−','Zoom out UV layout')}${button('fit','Fit','Reset UV layout')}${button('in','+','Zoom in UV layout')}
        </div>
        <select form="" data-ki="uv-map" aria-label="UV texture channel" hidden></select>
        <canvas data-ki="layout" width="1" height="1" role="img" aria-label="UV layout" tabindex="0"
          aria-description="Drag or press arrow keys to pan. Plus and minus zoom. Home resets."></canvas>
        <div class="ki-options">
          ${tick('texture','Texture')}${tick('overlap','Overlap')}
          ${tick('outline','Outline only')}${tick('checker','UV checker')}
          ${tick('transform','Map transform')}
        </div>
        <dl data-ki="uv-stats"></dl>
        <p data-ki="uv-note"></p>
      </div>
    </div>`
}

function stats(box:HTMLElement,items:Record<string,string|number>) {
  box.replaceChildren()
  for (const [key,value] of Object.entries(items)) {
    const dt=document.createElement('dt'), dd=document.createElement('dd')
    dt.textContent=key
    dd.textContent=typeof value==='number'?fmt.format(value):value
    box.append(dt,dd)
  }
}

const pageSize = 64
function entries(ids:number[],page:number,bar:HTMLElement,list:HTMLElement) {
  const start = page * pageSize
  bar.hidden = ids.length <= pageSize
  bar.querySelector('span')!.textContent=`${page+1} / ${Math.ceil(ids.length/pageSize)}`
  const [prev,next] = bar.querySelectorAll('button')
  prev.disabled = page===0
  next.disabled = start + pageSize>=ids.length
  list.textContent = ids.length?'':'No matches'
  return ids.slice(start,start+pageSize)
}

function renderParts(list:HTMLElement,parts:readonly Part[],ids:number[]) {
  for (const i of ids) {
    const part=parts[i], name=partName(part,i)
    const row=document.createElement('div')
    row.className='ki-part'
    row.innerHTML=`<label><input form="" type="checkbox"><span><b dir="auto"></b><small></small></span></label>
      <button form="" type="button" data-ki="isolate">Solo</button>`
    const input=row.querySelector('input')!, button=row.querySelector('button')!
    input.dataset.part=button.dataset.part=String(i)
    input.setAttribute('aria-label','Show '+name)
    button.setAttribute('aria-label','Isolate '+name)
    const b=row.querySelector('b')!, small=row.querySelector('small')!
    b.textContent=b.title=name
    small.textContent=small.title=(part.material?text(part.material)+' · ':'')+
      (part.triangles?count(part.triangles,'triangle'):part.vertices===1?'1 vertex':fmt.format(part.vertices)+' vertices')
    list.append(row)
  }
}

function renderShapes(list:HTMLElement,morphs:readonly Morph[],ids:number[]) {
  const sections=new Map<string,HTMLElement>()
  for (const i of ids) {
    const morph=morphs[i], title=group(morph), name=text(morph.name)||'Target '+(i+1)
    let section=sections.get(title)
    if (!section) {
      section=document.createElement('details')
      section.setAttribute('open','')
      const head=document.createElement('summary')
      head.textContent=title
      section.append(head)
      if (morph.initial!==undefined) {
        const reset=document.createElement('button')
        reset.type='button'
        reset.setAttribute('form','')
        reset.dataset.ki='reset-group'
        reset.dataset.group=title
        reset.setAttribute('aria-label','Reset '+title+' group')
        reset.textContent='Reset group'
        section.append(reset)
      }
      sections.set(title,section)
      list.append(section)
    }
    const row=document.createElement('div')
    row.className='ki-target'
    row.innerHTML=`<label><span dir="auto"></span><input form="" type="range" min="0" max="1" step=".001"></label>
      <input form="" type="number" step="any" min="0" max="1" required>
      <button form="" type="button" data-ki="reset-target">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"
          stroke-linejoin="round" aria-hidden="true"><path d="M4 5v6h6M4 11a8 8 0 1 1 2.5 7"/></svg>
      </button>`
    const reset=row.querySelector('button')!
    reset.hidden=morph.initial===undefined
    reset.dataset.index=String(i)
    reset.title='Reset '+name
    reset.setAttribute('aria-label',reset.title)
    const label=row.querySelector('span')!
    label.textContent=label.title=name
    const [range,value]=row.querySelectorAll('input')
    range.dataset.morph=value.dataset.morph=String(i)
    range.setAttribute('aria-label',name)
    value.setAttribute('aria-label',name+' value')
    section.append(row)
  }
}

function overlapMask(mask:Uint8Array) {
  const canvas=document.createElement('canvas')
  canvas.width=canvas.height=uvResolution
  const ctx=canvas.getContext('2d')
  if (!ctx) return
  const image=ctx.createImageData(uvResolution,uvResolution)
  for (let i=0;i<mask.length;i++) if (mask[i]) {
    image.data[i*4]=255
    image.data[i*4+1]=103
    image.data[i*4+2]=72
    image.data[i*4+3]=185
  }
  ctx.putImageData(image,0,0)
  return canvas
}

// The UV viewer owns only the active selection. Closing it releases the map
// preview, coverage buffer and CPU copies returned by getUV.
function uvView(viewer:Viewer,panel:HTMLElement,signal:AbortSignal) {
  function get<T extends HTMLElement>(key:string) { return panel.querySelector<T>('[data-ki="'+key+'"]')! }
  const part=get<HTMLSelectElement>('uv-part'), set=get<HTMLSelectElement>('uv-set')
  const map=get<HTMLSelectElement>('uv-map')
  const texture=get<HTMLInputElement>('texture'), overlap=get<HTMLInputElement>('overlap')
  const outline=get<HTMLInputElement>('outline'), transform=get<HTMLInputElement>('transform')
  const canvas=get<HTMLCanvasElement>('layout'), note=get('uv-note'), table=get('uv-stats')
  let raw:UVLayout[]=[], layouts:UVLayout[]=[]
  let boundaries:Uint32Array[]|undefined
  let preview:HTMLCanvasElement|undefined, mask:HTMLCanvasElement|undefined
  let zoom=1, x=0, y=0, scheduled=0
  let drag:{id:number;x:number;y:number}|undefined

  function paint() {
    scheduled=0
    if (!layouts.length || canvas.hidden) return
    const ctx=canvas.getContext('2d')
    if (!ctx) return
    const side=canvas.width, scale=side*zoom
    ctx.setTransform(scale,0,0,scale,x*side,y*side)
    ctx.clearRect(-x/zoom,-y/zoom,1/zoom,1/zoom)
    if (preview && texture.checked) ctx.drawImage(preview,0,0,1,1)
    else {
      ctx.fillStyle='#24282e'
      ctx.fillRect(0,0,1,1)
      ctx.fillStyle='#30353c'
      for (let i=0;i<16;i++) for (let j=i%2;j<16;j+=2) ctx.fillRect(i/16,j/16,1/16,1/16)
    }
    ctx.lineWidth=(outline.checked ? 2.8 : 1.2)/scale
    ctx.strokeStyle=preview && texture.checked?'#152942cc':'#a9d2ffc7'
    if (outline.checked) boundaries ??= layouts.map(uvOutline)
    for (const [index,{uv,indices}] of layouts.entries()) {
      if (outline.checked && boundaries) {
        const lines=boundaries[index]
        ctx.beginPath()
        for (let i=0;i<lines.length;i+=2) {
          const a=2*lines[i], b=2*lines[i+1]
          ctx.moveTo(uv[a],uv[a+1])
          ctx.lineTo(uv[b],uv[b+1])
          if (i%4096===4094) { ctx.stroke(); ctx.beginPath() }
        }
        ctx.stroke()
        continue
      }
      const length=indices?.length??uv.length/2
      ctx.beginPath()
      for (let i=0;i+2<length;i+=3) {
        const a=2*(indices?.[i]??i), b=2*(indices?.[i+1]??i+1), c=2*(indices?.[i+2]??i+2)
        ctx.moveTo(uv[a],uv[a+1])
        ctx.lineTo(uv[b],uv[b+1])
        ctx.lineTo(uv[c],uv[c+1])
        ctx.closePath()
        if (i%6144===6141) { ctx.stroke(); ctx.beginPath() }
      }
      ctx.stroke()
    }
    if (mask && overlap.checked) ctx.drawImage(mask,0,0,1,1)
    ctx.strokeStyle='#c8e3ff'
    ctx.strokeRect(0,0,1,1)
  }

  function adjust(ratio=1,dx=0,dy=0) {
    const next=clamp(zoom*ratio,.25,16)
    x=clamp(.5+(x-.5)*next/zoom+dx,.06-next,.94)
    y=clamp(.5+(y-.5)*next/zoom+dy,.06-next,.94)
    zoom=next
    canvas.toggleAttribute('data-zoom',zoom!==1)
    get<HTMLButtonElement>('in').disabled=zoom===16
    get<HTMLButtonElement>('out').disabled=zoom===.25
    if (!scheduled && layouts.length) scheduled=requestAnimationFrame(paint)
  }
  function fit() {
    zoom=1
    x=y=0
    adjust()
  }

  function stopDrag() {
    if (!drag) return
    const {id}=drag
    drag=undefined
    releasePointer(canvas,id)
  }
  function clear() {
    stopDrag()
    cancelAnimationFrame(scheduled)
    scheduled=0
    preview=mask=boundaries=undefined
    raw=layouts=[]
    map.hidden=true
    map.replaceChildren()
    canvas.width=canvas.height=1
  }

  function display(selected?:Channel, preserveView=false) {
    clear()
    canvas.hidden=table.hidden=texture.parentElement!.hidden=overlap.parentElement!.hidden=true
    outline.parentElement!.hidden=transform.parentElement!.hidden=true
    for (const key of ['fit','in','out']) get<HTMLButtonElement>(key).disabled=true
    const all=part.value==='all'
    const uvSet=Number(set.value)
    const parts=viewer.parts
    const ids=parts.map((_,i)=>i).filter(i=>(all || i===+part.value) && parts[i].triangles && parts[i].uvSets.includes(uvSet))
    const faces=ids.reduce((sum,i)=>sum+parts[i].triangles,0)
    if (faces>maxUVFaces) {
      note.textContent='Layout skipped above '+fmt.format(maxUVFaces)+' triangles. Select a smaller part.'
      return
    }
    for (const i of ids) {
      const uv=viewer.getUV(i,uvSet,!all,selected)
      if (!uv) {
        clear()
        note.textContent='This UV set is unavailable.'
        return
      }
      raw.push(uv)
    }
    if (!raw.length || !canvas.getContext('2d')) {
      note.textContent='No UV layout available.'
      return
    }
    const maps=channels.filter(([key])=>raw.some(layout=>layout.channels?.includes(key)))
    if (maps.length) {
      if (all) map.add(new Option('First map per part',''))
      for (const [key,label] of maps) map.add(new Option(label,key))
      if (selected) map.value=selected
      map.hidden=false
    }
    canvas.hidden=false
    canvas.width=canvas.height=768
    outline.parentElement!.hidden=false
    get<HTMLButtonElement>('fit').disabled=false
    measure()
    if (preserveView) adjust()
    else fit()
  }

  function measure() {
    const all=part.value==='all'
    preview=all ? undefined : raw[0].preview
    texture.parentElement!.hidden=!preview
    transform.parentElement!.hidden=!raw.some(layout=>layout.transform)
    layouts=transform.checked ? raw.map(mappedUV) : raw
    boundaries=mask=undefined
    table.hidden=overlap.parentElement!.hidden=true
    const sample=uvCoverage(layouts)
    if (sample) {
      mask=overlapMask(sample.mask)
      overlap.parentElement!.hidden=!mask
      table.hidden=false
      stats(table,{'Coverage':fmt.format(sample.coverage)+'%','Overlap':fmt.format(sample.overlap)+'%',
        'Outside tile':sample.outside,'Zero area':sample.flat})
      const groups=all ? count(sample.groups,'UV group')+'. Only parts sharing an image and placement can overlap. '+
        (sample.unmapped ? count(sample.unmapped,'part')+' without a map measured separately. ' : '') : ''
      note.textContent=groups+'Overlap counts covered area used more than once. Each 0–1 tile uses '+
        uvResolution+' × '+uvResolution+' samples. Counts refer to triangles.'
    } else note.textContent='Statistics unavailable. Select a smaller part. The limit is '+maxUVGroups+' UV groups or four million scanlines.'
  }

  function updateSets() {
    const old=set.value
    const candidates=part.value==='all'?viewer.parts:[viewer.parts[+part.value]]
    const sets=[...new Set(candidates.filter(p=>p.triangles).flatMap(p=>p.uvSets))].sort((a,b)=>a-b)
    set.replaceChildren(...sets.map(n=>new Option('UV '+n,String(n))))
    if (sets.includes(+old) && old) set.value=old
    display()
  }

  function init() {
    const choices:HTMLOptionElement[]=[]
    viewer.parts.forEach((p,i)=>{
      if (p.uvSets.length && p.triangles) choices.push(new Option(partName(p,i),String(i)))
    })
    if (choices.length>1) choices.unshift(new Option('All parts','all'))
    part.replaceChildren(...choices)
    texture.checked=overlap.checked=transform.checked=true
    outline.checked=false
    updateSets()
  }

  part.addEventListener('change',updateSets,{signal})
  set.addEventListener('change',()=>display(),{signal})
  map.addEventListener('change',()=>{
    // Keep zoom and pan. The new map may use different scale, rotation or offset.
    texture.checked=true
    display(channels.find(([key])=>key===map.value)?.[0],true)
  },{signal})
  transform.addEventListener('change',()=>{ if (raw.length) { measure(); adjust() } },{signal})
  for (const box of [texture,overlap,outline]) box.addEventListener('change',()=>adjust(),{signal})
  get('in').addEventListener('click',()=>adjust(2),{signal})
  get('out').addEventListener('click',()=>adjust(.5),{signal})
  get('fit').addEventListener('click',fit,{signal})
  canvas.addEventListener('dblclick',fit,{signal})
  canvas.addEventListener('keydown',e=>{
    if (e.altKey || e.ctrlKey || e.metaKey) return
    switch (e.key) {
      case 'Home': fit(); break
      case '+': case '=': adjust(2); break
      case '-': adjust(.5); break
      case 'ArrowRight': adjust(1,-.1); break
      case 'ArrowLeft': adjust(1,.1); break
      case 'ArrowDown': adjust(1,0,-.1); break
      case 'ArrowUp': adjust(1,0,.1); break
      default: return
    }
    e.preventDefault()
  },{signal})
  canvas.addEventListener('pointerdown',e=>{
    if (drag || e.button!==0 || !e.isPrimary) return
    capturePointer(canvas,e.pointerId)
    drag={id:e.pointerId,x:e.clientX,y:e.clientY}
  },{signal})
  canvas.addEventListener('pointermove',e=>{
    if (drag?.id!==e.pointerId) return
    const size=canvas.getBoundingClientRect().width
    if (size) adjust(1,(e.clientX-drag.x)/size,(e.clientY-drag.y)/size)
    drag.x=e.clientX
    drag.y=e.clientY
  },{signal})
  const release=(e:PointerEvent)=>{ if (drag?.id===e.pointerId) stopDrag() }
  canvas.addEventListener('pointerup',release,{signal})
  canvas.addEventListener('pointercancel',release,{signal})
  canvas.addEventListener('lostpointercapture',release,{signal})
  canvas.addEventListener('pointerleave',e=>{
    if (drag?.id===e.pointerId && !holdsPointer(canvas,e.pointerId)) stopDrag()
  },{signal})
  window.addEventListener('blur',stopDrag,{signal})
  return {init,clear}
}

let serial=0

/** Add an independent, local-only inspector to createViewer. */
export function installInspector(viewer:Viewer,signal:AbortSignal) {
  const {canvas}=viewer
  const root=canvas.closest<HTMLElement>('.kfv')!
  const control=root.querySelector<HTMLButtonElement>('.kf-tools [data-action=inspect]')
  if (!control || signal.aborted) return
  const trigger=control
  const panel=document.createElement('section')
  do panel.id='kf-inspector-'+(++serial)
  while (document.getElementById(panel.id))
  panel.className='kf-inspector'
  panel.hidden=true
  panel.setAttribute('aria-label','Model inspector')
  panel.innerHTML=markup(panel.id)
  trigger.setAttribute('aria-controls',panel.id)
  trigger.setAttribute('aria-expanded','false')
  trigger.setAttribute('aria-keyshortcuts','I')
  root.append(panel)

  const get=(key:string)=>panel.querySelector<HTMLElement>('[data-ki="'+key+'"]')!
  const input=(key:string)=>get(key) as HTMLInputElement
  const select=(key:string)=>get(key) as HTMLSelectElement
  const tab=(key:Page)=>panel.querySelector<HTMLButtonElement>('[data-tab="'+key+'"]')!
  const scroll=panel.querySelector<HTMLElement>('.ki-scroll')!
  const uv=uvView(viewer,panel,signal)
  const message=get('message')
  const clip=select('clip'), groupFilter=select('group')
  const searchClips=input('animations'), seconds=input('seconds'), together=get('together')
  const placeholder=new Option('','')
  placeholder.disabled=true
  let members:readonly number[]|undefined
  const shapeList=get('morph-list'), partList=get('part-list')
  const toggles=['wireOverlay','checker','skeleton','weights'] as const
  const seek=input('seek'), time=get('time')
  input('auto-fov').setAttribute('aria-label','Automatic field of view')
  input('fov').setAttribute('aria-label','Vertical field of view in degrees')
  let loaded:ModelInfo|null=null
  let page:Page='model', partPage=0, shapePage=0
  let frame=0, nextUpdate=0, queued=false, onScreen=true
  let targets=0, paired=-1, listed=false

  function layout(w=root.offsetWidth,h=root.offsetHeight) {
    if (panel.hidden) return
    const side=w>=560
    const extent=side ? Math.min(w*.5,parseFloat(getComputedStyle(root).fontSize)*24) : h*.52
    root.dataset.settings=side?'side':'bottom'
    root.dataset.inspecting=''
    root.style.setProperty('--dock',Math.round(extent)+'px')
    panel.toggleAttribute('data-short',(side?h:extent)<320 || (side?extent:w)<300)
    panel.toggleAttribute('data-tiny',(side?h:extent)<155)
  }

  function parts() {
    const list=viewer.parts, filter=clean(input('parts').value)
    const ids=list.map((_,i)=>i).filter(i=>clean(partName(list[i],i)+' '+(list[i].material??'')).includes(filter))
    renderParts(partList,list,entries(ids,partPage,get('parts-pages'),partList))
  }

  function shapes(list=viewer.morphs) {
    const filter=clean(input('shapes').value)
    const ids=list.map((_,i)=>i).filter(i=>(!groupFilter.value || group(list[i])===groupFilter.value) &&
      clean(list[i].name).includes(filter))
    renderShapes(shapeList,list,entries(ids,shapePage,get('shapes-pages'),shapeList))
  }

  function animations() {
    const filter=clean(searchClips.value)
    const matches=viewer.clips.flatMap((c,i)=>{
      const name=text(c.name)||'Clip '+(i+1)
      return clean(name).includes(filter)?[new Option(name,String(i))]:[]
    })
    clip.replaceChildren(placeholder,...matches)
    clip.disabled=!matches.length
  }

  function currentClip(index:number,active?:readonly number[]) {
    if (members!==active) {
      members=active
      together.hidden=!active
      together.querySelector('summary')!.textContent=active?count(active.length,'clip')+' together':''
      together.querySelector('ul')!.replaceChildren(...(active??[]).map(i=>{
        const row=document.createElement('li')
        row.textContent=text(viewer.clips[i].name)
        row.dir='auto'
        return row
      }))
    }
    // Filtering never changes the pose. A distinct disabled option keeps
    // the first match selectable, even if it is the only one.
    placeholder.text=clip.disabled?'No matching clips':active?'Choose a single clip':'Choose a clip'
    clip.value=active?'':String(index)
    if (clip.selectedIndex<0) clip.value=''
    placeholder.hidden=clip.value!==''
  }

  function summarize(model:ModelInfo) {
    const report=viewer.wireframe, quads=(report?.provided??0)+(report?.inferred??0)
    if (quads===paired) return
    paired=quads
    const trianglesOnly = ['glb','gltf','stl'].includes(model.format) && model.triangles > 0
    const source=model.sourceTopology
    stats(get('stats'),{
      Format:model.format.toUpperCase(),
      ...(model.quality==='compatibility'?{Rendering:'Compatibility'}:{}),
      Size:model.bytes<1024?fmt.format(model.bytes)+' B':model.bytes<1048576?
        fmt.format(model.bytes/1024)+' KiB':fmt.format(model.bytes/1048576)+' MiB',
      Vertices:model.vertices,'Rendered triangles':model.triangles,
      ...(source ? {
        'Source faces':source.triangles+source.quads+source.ngons,
        'Source triangles':source.triangles,'Source quads':source.quads,'Source n-gons':source.ngons,
      } : trianglesOnly ? {Faces:model.triangles,Quads:0} : {}),
      ...(report?.provided?{'Provided pairs':report.provided}:{}),
      ...(report?.inferred?{'Inferred pairs':report.inferred}:{}),
      Textures:model.textures,...(model.pixels?{'Texture pixels':model.pixels,'Uploaded maps':model.uploadedTextures,
        'Map storage (est.)':fmt.format(model.textureBytes/1048576)+' MiB'}:{}),
      ...(targets?{Blendshapes:targets}:{}),
      ...(viewer.clips.length?{Clips:viewer.clips.length}:{}),
    })
  }

  function reset(model:ModelInfo) {
    loaded=model
    const {parts:list,clips,inspection}=viewer
    const hasUV=list.some(part=>part.triangles && part.uvSets.length)
    targets=viewer.morphs.length
    paired=-1
    listed=false
    shapeList.replaceChildren()
    tab('clips').hidden=!clips.length
    tab('morphs').hidden=!targets
    tab('uv').hidden=!hasUV
    select('page').replaceChildren(...keys.filter(key=>!tab(key).hidden).map(key=>new Option(pages[key],key)))
    get('name').textContent=get('name').title=text(model.name)||'Untitled'
    for (const [key,show] of Object.entries({skeleton:inspection.hasSkeleton,weights:inspection.hasWeights,
      checker:hasUV,explode:list.length>1,wireOverlay:model.modes.includes('wireframe')})) {
      input(key).parentElement!.hidden=!show
    }
    get('part-count').textContent=count(list.length,'part')
    const labels:Partial<Record<Mode,string>> = {
      textured:'Material',solid:'Clay',wireframe:'Wireframe',unlit:'Unlit color',normals:'Geometry normals',
    }
    select('shading').replaceChildren(...model.modes.map(id=>
      new Option(labels[id] ?? channels.find(c=>c[0]===id)?.[1] ?? id,id)))
    get('morph-count').textContent=count(targets,'blendshape')
    get('all').hidden=input('parts').hidden=list.length<2
    input('parts').value=input('shapes').value=searchClips.value=''
    input('fov').value='45'
    partPage=shapePage=0
    searchClips.hidden=clips.length<=8
    together.removeAttribute('open')
    get('play-all').hidden=!viewer.canPlayAll
    animations()
    parts()
    choose('model')
  }

  function choose(key:Page) {
    if (tab(key).hidden) return
    if (page==='uv') uv.clear()
    select('page').value=page=key
    for (const item of keys) {
      const current=item===key
      tab(item).setAttribute('aria-selected',String(current))
      tab(item).tabIndex=current?0:-1
      panel.querySelector<HTMLElement>('[data-page="'+item+'"]')!.hidden=!current
    }
    message.hidden=true
    scroll.scrollTop=0
    if (key==='uv') uv.init()
    if (key==='morphs' && !listed) {
      const morphs=viewer.morphs, groups=[...new Set(morphs.map(group))]
      groupFilter.replaceChildren(new Option('All groups',''),...groups.map(g=>new Option(g,g)))
      groupFilter.hidden=groups.length<2
      shapes(morphs)
      listed=true
    }
    sync()
  }

  function range(key:string,value:number,label:string) {
    const slider=input(key)
    // Keep an application-supplied value visible even outside the default
    // interactive range. The public API validates its own wider bounds.
    if (key==='speed') {
      slider.min=String(Math.min(.1,value))
      slider.max=String(Math.max(4,value))
    }
    if (key==='turntable') {
      const limit=Math.max(180,Math.ceil(Math.abs(value)))
      slider.min=String(-limit)
      slider.max=String(limit)
    }
    slider.value=String(value)
    slider.setAttribute('aria-valuetext',label)
    slider.nextElementSibling!.textContent=label
  }

  function stopMotion() {
    cancelAnimationFrame(frame)
    frame=nextUpdate=0
  }
  function tick(now:number) {
    if (now<nextUpdate) {
      frame=requestAnimationFrame(tick)
      return
    }
    frame=0
    // Do not rebuild large morph snapshots at the display refresh rate.
    nextUpdate=now+(page==='morphs'?(targets>1024?125:50):32)
    syncMotion()
  }
  function syncMotion() {
    if (panel.hidden || !loaded || signal.aborted) return
    const {playing,time:t}=viewer.playback
    if (page==='clips') {
      seek.value=String(t)
      seek.setAttribute('aria-valuetext',sec(t))
      time.textContent=sec(t)
      if (!seconds.matches(':focus')) seconds.value=String(+t.toFixed(6))
    } else if (page==='morphs') {
      const morphs=viewer.morphs
      for (const el of shapeList.querySelectorAll<HTMLInputElement>('input[data-morph]')) {
        if (el.type==='number' && el.matches(':focus')) continue
        const value=String(+morphs[Number(el.dataset.morph)].value.toFixed(3))
        if (value!==el.value) el.value=value
      }
    }
    if (playing && onScreen && (page==='clips' || page==='morphs')) {
      if (!frame) frame=requestAnimationFrame(tick)
    } else stopMotion()
  }

  function sync() {
    if (panel.hidden || signal.aborted) return
    const {model}=viewer
    if (!model) return show(false,false)
    if (model!==loaded) return reset(model)
    if (page==='model') {
      summarize(model)
      const {parts,inspection}=viewer
      select('shading').value=viewer.mode
      for (const el of partList.querySelectorAll<HTMLInputElement>('input[data-part]')) {
        el.checked=parts[Number(el.dataset.part)].visible
      }
      range('explode',inspection.explode,fmt.format(100*inspection.explode)+'%')
      range('turntable',inspection.turntable,fmt.format(inspection.turntable)+'°/s')
      const {fov}=viewer
      input('fov').disabled=input('auto-fov').checked=fov==='auto'
      range('fov',fov==='auto'?input('fov').valueAsNumber:fov,fov==='auto'?'Auto':fmt.format(fov)+'°')
      for (const key of toggles) input(key).checked=inspection[key]
    }
    if (page==='uv') panel.querySelector<HTMLInputElement>('[data-page=uv] [data-ki=checker]')!.checked=viewer.inspection.checker
    if (page==='clips') {
      const {playback,clips}=viewer
      const i=Math.max(0,playback.clip)
      currentClip(i,playback.activeClips)
      seek.max=String(clips[i].duration)
      seconds.max=String(+clips[i].duration.toFixed(6))
      get('duration').textContent=sec(clips[i].duration)
      get('play').hidden=!!playback.activeClips
      get('play').textContent=playback.playing?'Pause':'Play'
      get('play-all').textContent=playback.activeClips && playback.playing?'Pause all':'Play all'
      input('loop').checked=playback.loop
      range('speed',playback.speed,fmt.format(playback.speed)+'×')
    }
    syncMotion()
  }

  // A solo operation can change hundreds of parts. Reconcile once, including
  // when the application changes inspection state through the public API.
  function changed() {
    if (queued || panel.hidden) return
    queued=true
    queueMicrotask(()=>{ queued=false; sync() })
  }

  function show(on:boolean,focus=true) {
    if (on) {
      if (!viewer.model || trigger.hidden || root.hasAttribute('data-bare')) return
      root.querySelector<HTMLButtonElement>('.kf-settings:not([hidden]) [data-do=close]')?.click()
      panel.hidden=false
      layout()
      if (page==='uv' && loaded===viewer.model) uv.init()
      sync()
    } else {
      panel.hidden=true
      stopMotion()
      uv.clear()
      if (root.hasAttribute('data-inspecting')) {
        delete root.dataset.inspecting
        delete root.dataset.settings
        root.style.removeProperty('--dock')
      }
    }
    trigger.setAttribute('aria-expanded',String(on))
    if (focus) (on?get('close'):trigger).focus({preventScroll:true})
  }

  function apply(action:()=>void) {
    if (panel.hidden || !loaded || loaded!==viewer.model) return
    message.hidden=true
    try { action() }
    catch {
      message.hidden=false
      message.textContent='This change is unavailable for the current model.'
    }
    changed()
  }
  function visible(solo?:number) {
    const parts=viewer.parts
    if (solo!==undefined && !parts[solo].visible) viewer.setPartVisible(solo,true)
    parts.forEach((part,i)=>{
      if (i!==solo && part.visible!==(solo===undefined)) viewer.setPartVisible(i,solo===undefined)
    })
  }
  function pause() {
    if (viewer.playback.playing) viewer.pause()
  }
  function scrub(t:number) {
    pause()
    if (viewer.playback.clip<0) viewer.setClip(0)
    viewer.seek(clamp(t,0,Number(seek.max)))
  }

  panel.addEventListener('click',event=>{
    event.stopPropagation()
    const button=(event.target as Element).closest('button')
    if (!button) return
    // WebKit can leave focus on the document after a button click. Keep
    // subsequent keyboard navigation within the widget the user just used.
    if (event.isTrusted && !button.matches(':focus')) button.focus({preventScroll:true})
    const {ki,tab,part}=button.dataset
    if (ki==='close') return show(false)
    apply(()=>{
      if (tab) return choose(tab as Page)
      const direction=directions.find(dir=>ki==='view-'+dir)
      if (direction) return viewer.setDirection(direction)
      switch (ki) {
        case 'reset-camera': viewer.reset(); break
        case 'reset':
          visible()
          viewer.setInspection({turntable:0,explode:0,wireOverlay:false,skeleton:false,weights:false,checker:false})
          break
        case 'all': visible(); break
        case 'isolate': visible(Number(part)); break
        case 'reset-morphs': pause(); viewer.resetMorphs(); break
        case 'reset-target': case 'reset-group': {
          pause()
          const index=Number(button.dataset.index)
          viewer.morphs.forEach((morph,i)=>{
            if (morph.initial!==undefined && morph.initial!==morph.value &&
                (ki==='reset-target'?index===i:button.dataset.group===group(morph)))
              viewer.setMorph(i,morph.initial)
          })
          break
        }
        case 'play': if (viewer.playback.playing) viewer.pause(); else viewer.play(); break
        case 'play-all':
          if (viewer.playback.activeClips && viewer.playback.playing) viewer.pause()
          else viewer.playAll()
          break
        case 'rest': viewer.restPose(); break
        case 'start': scrub(0); break
        case 'end': scrub(Number(seek.max)); break
        case 'previous': scrub(viewer.playback.time-1/30); break
        case 'next': scrub(viewer.playback.time+1/30); break
        case 'parts-back': case 'parts-next':
          partPage+=(ki==='parts-back'?-1:1)
          parts()
          input('parts').focus()
          break
        case 'shapes-back': case 'shapes-next':
          shapePage+=(ki==='shapes-back'?-1:1)
          shapes()
          groupFilter.hidden?input('shapes').focus():groupFilter.focus()
          break
      }
    })
  },{signal})

  panel.addEventListener('input',event=>{
    const el=event.target as HTMLInputElement
    const {ki,morph}=el.dataset
    if (el===seconds) {
      if (el.validity.valid) apply(()=>scrub(el.valueAsNumber))
      return
    }
    if (morph!==undefined && el.validity.valid) {
      apply(()=>{ pause(); viewer.setMorph(Number(morph),el.valueAsNumber) })
      return
    }
    if (el.type==='search' || el.type==='range') apply(()=>{
      switch (ki) {
        case 'turntable': case 'explode': viewer.setInspection({[ki]:el.valueAsNumber}); break
        case 'speed': viewer.setSpeed(el.valueAsNumber); break
        case 'fov': viewer.setFOV(el.valueAsNumber); break
        case 'seek': scrub(el.valueAsNumber); break
        case 'animations': animations(); break
        case 'parts': partPage=0; parts(); break
        case 'shapes': shapePage=0; shapes(); break
      }
    })
  },{signal})

  panel.addEventListener('change',event=>{
    const el=event.target as HTMLInputElement
    const {ki,part}=el.dataset
    apply(()=>{
      if (part!==undefined) return viewer.setPartVisible(Number(part),el.checked)
      switch (ki) {
        case 'page': choose(el.value as Page); break
        case 'shading': {
          const mode=el.value as Mode
          if (viewer.inspection.checker || viewer.inspection.weights) viewer.setInspection({checker:false,weights:false})
          viewer.setMode(mode)
          break
        }
        case 'group': shapePage=0; shapes(); break
        case 'clip': if (el.value!=='') viewer.setClip(Number(el.value)); break
        case 'loop': viewer.setLoop(el.checked); break
        case 'auto-fov': viewer.setFOV(el.checked?'auto':input('fov').valueAsNumber); break
        case 'wireOverlay': case 'checker': case 'skeleton': case 'weights':
          viewer.setInspection({[ki]:el.checked})
          // A wire-only view has no visible surface for these diagnostics.
          if (el.checked && ki!=='skeleton' && viewer.mode==='wireframe') viewer.setMode('textured')
          break
      }
    })
  },{signal})
  panel.addEventListener('focusout',event=>{
    if ((event.target as HTMLInputElement).type==='number') changed()
  },{signal})
  seek.addEventListener('pointerdown',event=>{
    if (event.isPrimary && event.button===0) apply(pause)
  },{signal})

  trigger.addEventListener('click',event=>{
    event.stopPropagation()
    show(panel.hidden)
  },{signal})
  root.addEventListener('click',event=>{
    if (!panel.hidden && (event.target as Element).closest('[data-action=settings]')) show(false,false)
  },{capture:true,signal})
  root.addEventListener('keydown',event=>{
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return
    const target=event.target as HTMLElement
    if (event.key.toLowerCase()==='i' && !event.repeat && !root.hasAttribute('data-static') &&
        (target===canvas || target===trigger || target===get('close'))) {
      if (!viewer.model || trigger.hidden || root.hasAttribute('data-bare')) return
      event.preventDefault()
      show(panel.hidden)
      return
    }
    if (panel.hidden) return
    if (target===seconds && event.key==='Enter') {
      event.preventDefault()
      if (seconds.reportValidity()) seconds.blur()
      return
    }
    if (event.key==='Escape' && !root.querySelector('[data-action=maps][aria-expanded=true],.kf-help:not([hidden])')) {
      event.preventDefault()
      if (target instanceof HTMLInputElement && target.type==='search' && target.value) {
        target.value=''
        target.dispatchEvent(new Event('input',{bubbles:true}))
      } else show(false)
      return
    }
    if (target===seek && ['Home','End','ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key)) {
      event.preventDefault()
      // Home/End must pause even if the native range still shows its limit
      // and the browser would otherwise skip the input event.
      apply(()=>scrub(event.key==='Home'?0:event.key==='End'?Number(seek.max):
        viewer.playback.time+(/Right|Up/.test(event.key)?1:-1)/30))
      return
    }
    if (!target.dataset.tab) return
    const list=keys.filter(key=>!tab(key).hidden)
    const delta=event.key==='ArrowRight'?1:event.key==='ArrowLeft'?-1:0
    const index=event.key==='Home'?0:event.key==='End'?list.length-1:
      delta?(list.indexOf(page)+delta+list.length)%list.length:-1
    if (index<0) return
    event.preventDefault()
    choose(list[index])
    tab(list[index]).focus()
  },{signal})

  root.addEventListener('kfdocksize',event=>layout(...(event as CustomEvent<[number,number]>).detail),{signal})
  const visibility=new IntersectionObserver(entries=>{
    onScreen=entries[entries.length-1].isIntersecting
    if (onScreen) changed()
    else stopMotion()
  })
  visibility.observe(panel)
  canvas.addEventListener('kfinspectchange',changed,{signal})
  canvas.addEventListener('webglcontextlost',()=>show(false,false),{signal})
  signal.addEventListener('abort',()=>{
    visibility.disconnect()
    show(false,false)
    trigger.removeAttribute('aria-controls')
    trigger.removeAttribute('aria-keyshortcuts')
    panel.remove()
  },{once:true})
}
