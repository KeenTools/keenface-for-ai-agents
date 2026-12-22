// SPDX-License-Identifier: Apache-2.0
import type { Light, Settings, Viewer } from './api.js'

const svg = (path:string) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"
  stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`
const gear = svg('M10 2h4l.6 2.7 2 .9 2.4-1.4 2.8 2.8-1.4 2.4.9 2L23 12v2l-2.5.7-.9 1.9 1.2 2.3-2.6 2.5-2.4-1.4-1.4.6-.6 2.4h-3.6l-.6-2.4-1.4-.6-2.4 1.4-2.6-2.5 1.2-2.3-.9-1.9L1 14v-2l1.7-.6.9-2L2.2 7 5 4.2l2.4 1.4 2-.9zM15.5 12.5a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0')

function row(key:string,label:string,min:number,max:number,step:number,unit='') {
  const limits = `min="${min}" max="${max}"`
  const suffix = unit==='°'?' in degrees':unit==='×'?' as a multiplier':unit
  return `<div class="ks-row" data-field="${key}">
    <label>${label}<input form="" type="range" ${limits} step="${step}"></label>
    <span><input form="" type="number" ${limits} step="any" required aria-label="${label} value${suffix}">${unit}</span>
  </div>`
}
function color(key:string,label:string) {
  return `<div class="ks-row" data-field="${key}">
    <label>${label}<input form="" type="color"></label>
    <input form="" type="text" aria-label="${label} hex" spellcheck="false" autocomplete="off" required
      pattern="#[a-fA-F0-9]{6}" maxlength="7">
  </div>`
}
let sequence = 0

/** Pass as settingsPanel to either widget. All handlers belong to this mount. */
export function mountSettings(viewer:Viewer,signal:AbortSignal) {
  const root = viewer.canvas.parentElement!
  const trigger = document.createElement('button')
  trigger.setAttribute('form','')
  trigger.type = 'button'
  trigger.dataset.action = 'settings'
  trigger.setAttribute('aria-label','Settings')
  trigger.setAttribute('aria-expanded','false')
  trigger.innerHTML = gear
  const panel = document.createElement('section')
  do panel.id = 'kf-settings-'+ ++sequence
  while (document.getElementById(panel.id))
  trigger.setAttribute('aria-controls',panel.id)
  panel.hidden = true
  panel.className = 'kf-settings'
  panel.setAttribute('aria-label','Settings')
  const radio = (key:string,title:string,labels:string[]) =>
    `<div class="ks-choice" role="radiogroup" aria-label="${title}">${labels.map((text,i)=>
      `<label><input form="" type="radio" name="${panel.id}-${key}" data-option="${key}" value="${text.toLowerCase()}"
        ${i?'':'checked'}><span>${text}</span></label>`).join('')}</div>`
  const pair = (a:string,b:string,one:string,two:string) =>
    `<div role="group" aria-label="${a==='Copy'?'Save settings':'Load settings'}">${[[a,one],[b,two]].map(([label,tip])=>
      `<button form="" type="button" data-do="${label}" data-tip="${tip}" aria-description="${tip}">${label}</button>`).join('')}</div>`
  panel.innerHTML = `
    <header><strong>Settings</strong>
      <button form="" type="button" data-do="reset" aria-label="Reset settings">${svg('M4 5v6h6M4 11a8 8 0 1 1 2 7')}Reset</button>
      <button form="" type="button" data-do="close" aria-label="Close settings">${svg('M6 6l12 12M6 18 18 6')}</button>
    </header>
    <div class="ks-scroll">
      ${radio('page','Settings section',['Lighting','Color','Scene'])}
      <div data-page="lighting">
        <button form="" type="button" data-do="preview">Preview in Material</button>
        ${row('exposure','Exposure',-3,3,.1,' EV')}
        ${row('ambient','Ambient',0,2,.01)}
        ${radio('source','Light source',['Key','Fill','Rim'])}
        ${row('intensity','Intensity',0,200,.1)}
        ${color('color','Color')}
        ${row('azimuth','Azimuth',-180,180,1,'°')}
        ${row('elevation','Elevation',-90,90,1,'°')}
        ${row('distance','Distance',2,50,.1)}
        ${row('size','Size',0,90,1,'°')}
        ${row('shadow','Shadow',0,1,.01)}
        <h3>Studio</h3>
        ${radio('environment','Studio environment',['Off','Dark','Light'])}
        ${row('power','Studio power',0,2,.01,'×')}
        <div data-reflections hidden>${row('reflections','Reflections',0,1,.01)}</div>
        ${radio('floor','Ground plane',['No floor','Floor'])}
      </div>
      <div data-page="color" hidden>
        <h3>Tone curve</h3>
        ${radio('tone','Tone curve',['Neutral','Reinhard','Linear'])}
        ${row('contrast','Contrast',0,10,.01)}
        ${row('saturation','Saturation',0,2,.01)}
        <h3>Material</h3>
        ${row('normalStrength','Normal strength',0,2,.01,'×')}
        ${row('roughnessScale','Roughness',0,2,.01,'×')}
        ${row('metallicScale','Metallic',0,2,.01,'×')}
        ${row('specularGain','Specular',0,2,.01,'×')}
        <div data-portrait hidden>
          <h3>Portrait</h3>
          ${row('scatterMix','Skin scattering',0,1,.01)}
          ${row('scatterRadius','Scatter radius',.01,2,.01)}
          ${row('corneaCoat','Cornea coat',0,1,.01)}
        </div>
        <h3>Color lookup <small></small></h3>
        <div class="ks-actions">
          <button form="" type="button" data-do="cube">Load .cube</button>
          <button form="" type="button" data-do="clear" aria-label="Remove LUT">Remove</button>
        </div>
        <p>Material only. Use a display sRGB curve or 3D LUT. Settings include the table.</p>
      </div>
      <div data-page="scene" hidden>
        <div class="ks-center" hidden>
          <h3>3D orbit center</h3>
          ${radio('center','3D orbit center',['Auto','Origin','Point'])}
          <div class="ks-point" hidden>
            ${['X','Y','Z'].map(axis=>`<label>${axis}<input form="" type="number" step="any"
              required aria-label="Center ${axis}"></label>`).join('')}
          </div>
          <p>Drag in 3D to orbit. Points use GLB world coordinates.</p>
        </div>
        <h3>Wireframe</h3>
        ${radio('ink','Wireframe color',['Auto','Custom'])}
        ${color('wireframeColor','Wire')}
        ${row('wireframeOpacity','Opacity',0,1,.01)}
        ${row('wireframeWidth','Width',.25,4,.05,'×')}
        ${radio('stroke','Wireframe zoom',['Adaptive','Fixed'])}
        <p>Adaptive makes lines thinner and fainter as you zoom out.</p>
        <h3>Background</h3>
        ${radio('back','Background',['Default','Color','Transparent'])}
        ${color('background','Backdrop')}
        <div class="ks-actions">
          <button form="" type="button" data-do="image">Choose image</button>
          <button form="" type="button" data-do="remove" aria-label="Remove image">Remove</button>
        </div>
        <p>Images stay local. Presets save the background color only.</p>
        <div class="ks-references">
          <h3>References</h3>
          <div class="ks-actions">
            <button form="" type="button" data-do="references">Choose references</button>
            <button form="" type="button" data-do="clear-references" aria-label="Remove references">Remove</button>
          </div>
          <p>Open the round thumbnail to browse these images separately from calibrated photos.</p>
        </div>
      </div>
      <div class="ks-manual" hidden>
        <label><span></span><textarea form="" spellcheck="false" autocomplete="off"></textarea></label>
        <button form="" type="button" data-do="apply">Apply JSON</button>
      </div>
    </div>
    <footer><div role="status" aria-live="polite"></div>
      ${pair('Copy','Export','Copy settings JSON','Download JSON file')}
      ${pair('Paste','Import','Paste settings JSON','Open JSON file')}
    </footer>`
  const get = <T extends HTMLElement=HTMLElement>(selector:string)=>panel.querySelector<T>(selector)!
  const action = (name:string)=>get<HTMLButtonElement>('[data-do="'+name+'"]')
  const rows = [...panel.querySelectorAll<HTMLElement>('[data-field]')]
  const point = get('.ks-point')
  const references = root.querySelector<HTMLButtonElement>('[data-action=references]')!
  const syncReferences = ()=>{ action('clear-references').hidden = references.hidden }
  get('.ks-references').hidden = root.hasAttribute('data-bare')
  root.addEventListener('kfreferenceschange',syncReferences,{signal})
  const axes = [...point.querySelectorAll('input')]
  get('[data-option=center][value=auto]').setAttribute('aria-label','Auto center')
  const manual = get('.ks-manual'), text = get<HTMLTextAreaElement>('textarea'), note = get('[role=status]')
  const close = action('close')
  let source:'key'|'fill'|'rim' = 'key'
  let revision = 0
  let editing:HTMLInputElement|undefined
  let picker:HTMLInputElement|undefined
  root.classList.add('kf-configurable')
  root.querySelector('.kf-tools')!.prepend(trigger)
  root.append(panel)

  function layout(w=root.offsetWidth,h=root.offsetHeight) {
    if (panel.hidden) return
    const side = w>=560
    const extent = side ? Math.min(w*.5,parseFloat(getComputedStyle(root).fontSize)*22.5) : h*.51
    root.dataset.settings = side?'side':'bottom'
    root.style.setProperty('--dock',Math.round(extent)+'px')
    panel.toggleAttribute('data-short',(side?h:extent)<330)
    panel.toggleAttribute('data-tiny',(side?h:extent)<155)
  }
  root.addEventListener('kfdocksize',event=>layout(...(event as CustomEvent<[number,number]>).detail),{signal})
  function clear() {
    revision++
    note.textContent = text.value = ''
    manual.hidden = true
    picker?.remove()
    picker = undefined
  }
  function select(name:string,value:string) {
    get<HTMLInputElement>('[data-option="'+name+'"][value="'+value+'"]').checked = true
  }
  function syncCenter() {
    const {center,centerPoint} = viewer
    get('.ks-center').hidden = !centerPoint
    if (!centerPoint) return
    select('center',typeof center === 'string' ? center : 'point')
    point.hidden = typeof center === 'string'
    axes.forEach((input,i)=>{
      if (input===editing) return
      const value = centerPoint[i]
      const full = input.title = String(value)
      input.value = full.length<=7 || input.matches(':focus') ? full : String(+value.toPrecision(4))
    })
  }
  viewer.canvas.addEventListener('kfcenterchange',syncCenter,{signal})
  point.addEventListener('focusin',syncCenter,{signal})
  function sync() {
    const s = viewer.settings, lamp = s.lighting[source]
    syncCenter()
    get('[data-portrait]').hidden = viewer.model?.profile !== 'portrait'
    syncReferences()
    select('tone',s.toneMapping)
    select('environment',s.studio.environment)
    select('floor',s.studio.floor?'floor':'no floor')
    get('[data-reflections]').hidden = (s.studio.environment==='off' && !s.studio.floor) || viewer.model?.quality==='compatibility'
    select('ink',s.wireframeColor?'custom':'auto')
    select('stroke',s.wireframeAdaptive?'adaptive':'fixed')
    select('back',!s.background?'default':s.background==='transparent'?'transparent':'color')
    for (const row of rows) {
      const key = row.dataset.field!
      const value = key==='background' && s.background==='transparent' ? null :
        Object.hasOwn(s,key) ? s[key as keyof Settings] :
        Object.hasOwn(s.material,key) ? s.material[key as keyof Settings['material']] :
        Object.hasOwn(s.studio,key) ? s.studio[key as keyof Settings['studio']] :
        key==='ambient'||key==='exposure'?s.lighting[key]:lamp[key as keyof Light]
      row.hidden = value==null
      for (const input of row.querySelectorAll('input')) if (input!==editing && value!=null) input.value = String(value)
    }
    get('small').textContent = s.lut ? s.lut.dimension+'D · '+s.lut.size : ''
    action('clear').hidden = !s.lut
    action('remove').hidden = !viewer.hasBackgroundImage
  }
  function show(on:boolean) {
    clear()
    panel.hidden = !on
    trigger.setAttribute('aria-expanded',String(on))
    if (on) {
      layout()
      sync()
    } else {
      delete root.dataset.settings
      root.style.removeProperty('--dock')
    }
    ;(on?close:trigger).focus({preventScroll:true})
  }
  trigger.addEventListener('click',e=>{ e.stopPropagation(); show(panel.hidden) },{signal})
  root.addEventListener('keydown',e=>{
    if (e.key==='Escape' && !panel.hidden && !e.defaultPrevented &&
        !root.querySelector('[data-action=maps][aria-expanded=true],.kf-help:not([hidden])')) {
      e.preventDefault()
      show(false)
    }
  },{signal})
  root.addEventListener('kfsettingschange',()=>{
    clear()
    if (!panel.hidden) sync()
  },{signal})
  panel.addEventListener('focusout',()=>{ if (!panel.hidden) sync() },{signal})
  panel.addEventListener('input',e=>{
    const input = e.target
    if (!(input instanceof HTMLInputElement) || !input.validity.valid) return
    const {value,dataset:{option}} = input
    if (option==='center' || point.contains(input)) {
      clear()
      editing = input
      try {
        if (option) viewer.setCenter(value==='point' ? viewer.centerPoint! : value as 'auto'|'origin')
        else {
          // Other fields may show rounded values in a narrow dock.
          const next: [number,number,number] = [...viewer.centerPoint!]
          next[axes.indexOf(input)] = input.valueAsNumber
          viewer.setCenter(next)
        }
      } catch (e) { message(e) }
      finally { editing = undefined }
      return
    }
    if (option) {
      clear()
      if (option==='page') {
        for (const el of panel.querySelectorAll<HTMLElement>('[data-page]')) el.hidden = el.dataset.page!==value
        get('.ks-scroll').scrollTop = 0
      } else if (option==='source') { source = value as typeof source; sync() }
      else if (option==='environment') viewer.setSettings({studio:{environment:value as Settings['studio']['environment']}})
      else if (option==='floor') viewer.setSettings({studio:{floor:value==='floor'}})
      else if (option==='tone') viewer.setSettings({toneMapping:value as Settings['toneMapping']})
      else if (option==='ink') viewer.setSettings({wireframeColor:value==='auto'?null:'#b8b8b8'})
      else if (option==='stroke') viewer.setSettings({wireframeAdaptive:value==='adaptive'})
      else viewer.setSettings({background:value==='default'?null:value==='color'?'#212121':'transparent'})
      return
    }
    const key = input.closest<HTMLElement>('[data-field]')?.dataset.field
    if (!key) return
    const next = input.type==='range'||input.type==='number' ? input.valueAsNumber : value
    editing = input
    try {
      if (Object.hasOwn(viewer.settings,key)) viewer.setSettings({[key]:next})
      else if (Object.hasOwn(viewer.settings.material,key)) viewer.setSettings({material:{[key]:next}})
      else if (Object.hasOwn(viewer.settings.studio,key)) viewer.setSettings({studio:{[key]:next}})
      else viewer.setLighting(key==='exposure'||key==='ambient'?{[key]:next}:{[source]:{[key]:next}})
    } finally { editing = undefined }
  },{signal})

  function message(error:unknown) {
    note.textContent = error instanceof Error && error.name==='ViewerError' ? error.message : 'Could not open that file.'
  }
  function choose(kind:string) {
    const file = picker = document.createElement('input')
    file.setAttribute('form','')
    file.type = 'file'
    file.multiple = kind==='references'
    file.hidden = true
    file.accept = kind==='Import'?'.json':kind==='cube'?'.cube':'.jpg,.jpeg,.png,.webp'
    const ticket = revision
    file.onchange = async ()=>{
      const items = Array.from(file.files ?? [])
      const item = items[0]
      file.value = ''
      file.remove()
      if (picker===file) picker = undefined
      if (!item || ticket!==revision) return
      try {
        if (kind==='references') await viewer.setReferences(items)
        else if (kind==='image') await viewer.setBackgroundImage(item)
        else {
          if (item.size>(kind==='cube'?16:5)*1024**2) { note.textContent='File too large.'; return }
          const data = await item.text()
          if (ticket!==revision) return
          if (kind==='cube') viewer.setLUT(data)
          else { viewer.importSettings(data); note.textContent='Settings imported' }
        }
      } catch (e) { if (ticket===revision) message(e) }
    }
    file.oncancel = ()=>file.remove()
    panel.append(file)
    file.click()
  }
  async function clipboard(copy:boolean) {
    const ticket = revision
    const json = copy?viewer.exportSettings():''
    let data = ''
    try {
      if (copy) await navigator.clipboard.writeText(json)
      else data = await navigator.clipboard.readText()
    } catch {
      if (ticket!==revision) return
      note.textContent = 'Clipboard unavailable'
      manual.hidden = false
      get('.ks-manual span').textContent = copy?'Copy this settings JSON':'Paste settings JSON here'
      text.readOnly = action('apply').hidden = copy
      text.value = json
      text.focus()
      text.select()
      return
    }
    if (ticket!==revision) return
    try {
      if (!copy) viewer.importSettings(data)
      note.textContent = copy?'Copied':'Settings pasted'
    } catch (e) { message(e) }
  }
  panel.addEventListener('click',e=>{
    e.stopPropagation()
    const button = (e.target as Element).closest('button')
    const command = button?.dataset.do
    if (!command) return
    // WebKit can leave focus on the document after a button click.
    button.focus({preventScroll:true})
    if (command==='apply') {
      try { viewer.importSettings(text.value); clear(); note.textContent='Settings applied' }
      catch (error) { message(error) }
      return
    }
    clear()
    if (command==='close') show(false)
    else if (command==='reset') { viewer.resetSettings(); sync(); note.textContent='Settings reset' }
    else if (command==='preview') viewer.setMode('textured')
    else if (command==='clear') viewer.setLUT(null)
    else if (command==='remove') void viewer.setBackgroundImage(null)
    else if (command==='clear-references') void viewer.setReferences(null)
    else if (command==='Copy' || command==='Paste') {
      if (e.isTrusted) void clipboard(command==='Copy')
    } else if (command==='Export') {
      const a = document.createElement('a')
      a.href = URL.createObjectURL(new Blob([viewer.exportSettings()],{type:'application/json'}))
      a.download = 'viewer-settings.json'
      panel.append(a)
      a.click()
      a.remove()
      setTimeout(()=>URL.revokeObjectURL(a.href),1000)
    } else choose(command)
  },{signal})
  signal.addEventListener('abort',()=>{
    clear()
    panel.remove()
    trigger.remove()
  },{once:true})
}
