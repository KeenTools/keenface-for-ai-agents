// SPDX-License-Identifier: Apache-2.0
import { createCore, type CoreOptions, type Mode, type ViewerState } from './core.js'
import { ViewerError, type Channel, type MapSources, type ModelInfo, type Positions, type Settings, type SettingsPatch, type Viewer } from './api.js'
import { arrange, clearPositions, positions } from './positions'
import { appearance, initialSettings } from './appearance'
import { railHeight, sizeControls } from './sizing'
import { channels } from './material'
import { mapTip } from './map-tip'
import { referenceImages } from './references'
import { icon, type Icon } from './icons'
import { cameraPort, displayPort, type CameraPort, type Display } from './port'

export * from './core.js'
export type { ColorLUT, Control, ControlPosition, Positions, Settings, SettingsPatch, MaterialSettings, StudioSettings, Viewer } from './api.js'

export interface ViewerOptions extends CoreOptions {
  /** Show the camera and shading controls. */
  controls?: boolean
  /** Place individual buttons or groups along the stage edges. */
  positions?: Positions
  /** Independent local PNG, JPEG or WebP stills, in display order. */
  references?: readonly Blob[]
  /** Set false if the host owns fullscreen or forbids probing the feature. */
  fullscreen?: boolean
  /** Enable a local file picker and drop target. Disabled by default. */
  openFile?: boolean
  /** Optional UI from settings.js. The programmatic API is always available. */
  settingsPanel?: (viewer:Viewer, signal:AbortSignal) => void
  /** Optional inspection panel from inspector.js. */
  inspectorPanel?: (viewer:Viewer, signal:AbortSignal) => void
  /** Offer file selections to a separate local media viewer before loading a model. */
  handleFiles?: (files:readonly File[], current:()=>boolean) => Promise<boolean>
  appearance?: SettingsPatch
  /** Receive a validated snapshot on edits from the API or settings panel. */
  onSettingsChange?: (settings:Settings)=>void
  /** Show the name, triangle count and file size. Defaults to openFile. */
  showInfo?: boolean
  /** @deprecated Accepted for compatibility. The embed no longer adds a wordmark. */
  branded?: boolean
}

function button(action: string, label: string, symbol: Icon) {
  return `<button form="" type="button" data-action="${action}" aria-label="${label}">
    ${icon(symbol)}</button>`
}

// The keyboard shortcuts retain their original order independently of the UI.
const empty = Object.freeze({})
const shortcuts = ['textured', 'solid', 'wireframe'] as const
const styles = [['wireframe', 'Wireframe'], ['solid', 'Clay'], ['textured', 'Material']] as const

function controls() {
  return `
    <div class="kf-rail" role="toolbar" aria-label="Shading" aria-orientation="vertical">
      ${styles.map(([key, label]) => `<button form="" type="button" data-mode="${key}" aria-label="${label}">
        ${key === 'wireframe' ? icon(key) : '<i class="kf-ball" aria-hidden="true"></i>'}</button>`).join('')}
      <i class="kf-rule" aria-hidden="true"></i>
      ${button('maps', 'Texture maps', 'maps')}
      <div class="kf-maps" role="group" aria-label="Texture maps" hidden>
        ${channels.map(([key,label,,component]) => {
          const detail = key === 'normal' ? 'Object space' : key === 'normalRGB' ? 'Tangent space' : component
          return `<button form="" type="button" data-mode="${key}" aria-label="${label}" aria-description="${detail}">
            <i class="kf-chip" aria-hidden="true"></i></button>`
        }).join('')}
      </div>
    </div>
    <div class="kf-tools" role="group" aria-label="View controls">
      <button form="" type="button" data-action="references" aria-label="References" aria-expanded="false" hidden></button>
      ${button('inspect', 'Inspect model', 'inspect')}
      ${button('reset', 'Center and reset view', 'reset')}
      ${button('help', 'Controls and shortcuts', 'help')}
      ${button('fullscreen', 'Enter fullscreen', 'enter')}
    </div>
    <div class="kf-help" role="group" aria-label="Controls and shortcuts" hidden>
      <div><strong>Controls</strong>${button('close', 'Close controls', 'close')}</div>
      <dl>
        <dt>Orbit</dt><dd>Drag or arrows</dd>
        <dt>Zoom</dt><dd>Wheel, pinch or + / −</dd>
        <dt data-wipe hidden>Wipe</dt><dd data-wipe hidden>W, then arrows or Home / End</dd>
        <dt>Center &amp; reset</dt><dd>Double-click or R</dd>
        <dt>Shading</dt><dd>1 Material · 2 Clay · 3 Wireframe</dd>
        <dt data-overlay hidden>Wire overlay</dt><dd data-overlay hidden>W in 3D</dd>
        <dt data-explode hidden>Separate parts</dt><dd data-explode hidden>X</dd>
        <dt data-inspect hidden>Inspect model</dt><dd data-inspect hidden>I</dd>
      </dl>
      <div class="kf-nudge" role="group" aria-label="Rotate in steps">
        ${button('left', 'Rotate left', 'arrow')}${button('up', 'Rotate up', 'arrow')}
        ${button('down', 'Rotate down', 'arrow')}${button('right', 'Rotate right', 'arrow')}
      </div>
      <div class="kf-step" role="group" aria-label="Zoom in steps">
        ${button('minus', 'Zoom out', 'minus')}${button('plus', 'Zoom in', 'plus')}
      </div>
      <p hidden></p>
    </div>`
}

function template(files:boolean, match:boolean) {
  return `
    <canvas class="kf-canvas" tabindex="0" aria-label="3D model. Drag or use arrow keys to orbit. Plus and minus zoom. Home resets."></canvas>
    ${files ? `<input form="" type="file" ${match ? 'multiple accept=".glb,.json,.jpg,.jpeg,.png,.webp"' : 'accept=".glb,model/gltf-binary"'} hidden>
      ${button('open',match ? 'Open local files' : 'Open GLB','open')}
      <div class="kf-drop" hidden>${icon('open')}${match ? 'Drop local files' : 'Drop one GLB file'}</div>` : ''}
    ${controls()}
    <div class="kf-caption" hidden><b></b><span></span></div>
    <div class="kf-status" role="status" hidden></div>
    <div class="kf-error" role="alert" hidden>
      ${icon('warning')}<span></span>${button('dismiss','Dismiss error','close')}
    </div>`
}

function padding(w: number, h: number, controls: boolean, portrait: boolean) {
  // A regular touch rail occupies 66 CSS pixels including the edge gap.
  const side = !controls ? w*.05 : portrait ? Math.min(w*.32,Math.max(68,w*.11))
    : Math.min(w*.2,Math.max(64,w*.08))
  if (portrait) return {left:side, right:side, top:h*.075, bottom:h*.225}
  const gap = h * (controls ? .15 : .05)
  return { left: side, right: side, top: gap, bottom: gap }
}

/** Mount in a container with a nonzero CSS width and height. */
export function createViewer(container: HTMLElement, {references,...opts}: ViewerOptions = {}): Viewer {
  let placement = positions(opts.positions)
  const showControls = opts.controls !== false
  const allowFiles = opts.openFile === true
  const port = (opts as { [cameraPort]?: CameraPort })[cameraPort]
  const root = document.createElement('div')
  root.className = 'kfv'
  root.setAttribute('role', 'region')
  root.setAttribute('aria-label', '3D viewer')
  root.toggleAttribute('data-bare', !showControls)
  root.toggleAttribute('data-static', opts.interactive === false)
  root.innerHTML = template(allowFiles,!!port)
  const el = <T extends HTMLElement = HTMLElement>(selector: string) => root.querySelector<T>(selector)!
  const canvas = el<HTMLCanvasElement>('.kf-canvas')
  if (opts.interactive === false) {
    canvas.removeAttribute('tabindex')
    canvas.setAttribute('role','img')
    canvas.setAttribute('aria-label','3D model')
  }
  const input = el<HTMLInputElement>('input')
  const maps = el('.kf-maps'), help = el('.kf-help'), caption = el('.kf-caption')
  const status = el('.kf-status'), warning = el('.kf-error'), drop = el('.kf-drop')
  const action = (key: string) => el<HTMLButtonElement>('[data-action="' + key + '"]')
  if (allowFiles && port) action('open').setAttribute('aria-description','Open GLB · Add camera JSON and photo-0.jpg, photo-1.jpg… for 2D')
  const buttons = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-mode]'))
  const trigger = action('maps')
  const rail = el('.kf-rail')
  const swatches = buttons.filter(b => maps.contains(b))
  const normal = el<HTMLButtonElement>('[data-mode=normal]')
  const rgb = el<HTMLButtonElement>('[data-mode=normalRGB]')
  const panel = { help, maps }
  const life = new AbortController()
  const { signal } = life
  const tip = showControls ? mapTip(root,swatches,signal) : undefined
  const ref = action('references')
  let referenceError = false
  const images = referenceImages(ref,signal,()=>{
    tip?.reset()
    if (referenceError) error()
    layout()
    root.dispatchEvent(new Event('kfreferenceschange'))
  })
  let open: keyof typeof panel | null = null
  const initial: ViewerState = { mode: 'textured', model: null, error: null, destroyed: false, loading: false }
  let state = initial
  let initialized = false

  let pairedNormals = false
  let folded = false
  let showMaps = false
  let lastMap: HTMLButtonElement | undefined

  function preferredMap() {
    return (lastMap && !lastMap.hidden ? lastMap : undefined) ??
      swatches.find(b=>!b.hidden && b.dataset.mode===state.mode) ?? swatches.find(b=>!b.hidden)
  }

  function popup(key: typeof open, focus = true) {
    const previous = open
    open = key
    help.hidden = key !== 'help'
    maps.hidden = !showMaps || (folded && key !== 'maps')
    action('help').setAttribute('aria-expanded', String(key === 'help'))
    trigger.setAttribute('aria-expanded', String(key === 'maps'))
    if (!focus) return
    const next = key==='maps' ? preferredMap() : key ? help.querySelector('button') : previous && action(previous)
    next?.focus({ preventScroll: true })
  }

  function tabs(selected = buttons.find(b => b.dataset.mode === state.mode)) {
    for (const b of buttons) b.tabIndex = b === selected ? 0 : -1
    trigger.tabIndex = selected && (selected === trigger || maps.contains(selected)) ? 0 : -1
  }

  // Measure the widget, not the page. Fold only if the available maps would
  // run into the view controls. Keep the same hit areas for every map.
  function layout() {
    if (signal.aborted) return
    tip?.hide()
    const positioned = showControls && !ref.hidden || (!!placement && Object.keys(placement).some(k=>k!=='references'))
    if (!positioned && root.hasAttribute('data-positioned')) clearPositions(root)
    const h = root.clientHeight, w = root.clientWidth
    const unit = parseFloat(root.style.getPropertyValue('--unit')) || 40
    const mapCount = swatches.filter(b => !b.hidden).length
    const styleCount = buttons.filter(b => !b.hidden).length - mapCount
    // The dock can leave less height than a folded rail, especially on touch.
    const count = styleCount+Number(showMaps)
    const rim = 2*Math.round(unit/12)+2
    // A dock changes the inner box twice in one resize. Container queries
    // in some engines can retain the intermediate size until a later resize.
    root.toggleAttribute('data-low',h<=315)
    root.toggleAttribute('data-limited',h<=315 || w<=700)
    root.toggleAttribute('data-tight',h<Math.max(180,count*unit+(count-1)*Math.round(unit/10)+rim+8))
    const total = styleCount+mapCount, space = h-(folded?8:0)
    const crowded = showMaps && railHeight(total,styleCount,unit)>space
    // An embedded portrait has an empty lower-left corner. Move the view
    // controls there before hiding direct map buttons behind an extra tap.
    const tools = 3+Number(!!opts.inspectorPanel)+Number(!!opts.settingsPanel)
    const split = crowded && !positioned && !port && !allowFiles && !opts.showInfo &&
      state.model?.profile==='portrait' && w>=(tools+2)*unit+2*rim &&
      railHeight(total,styleCount,unit,true)<=space
    root.toggleAttribute('data-split-tools',split)
    const compact = showMaps && ((crowded && !split) || (positioned && w<unit*6))
    const moveFocus = folded !== compact && (trigger.matches(':focus') || maps.matches(':focus-within'))
    folded = compact
    root.toggleAttribute('data-fold', folded)
    trigger.hidden = !folded
    el('.kf-rule').hidden = !showMaps || folded
    popup(open === 'maps' && !folded ? null : open, false)
    if (positioned) arrange(root,placement ?? empty,unit,mapCount)
    tip?.layout()
    if (moveFocus) {
      const next = folded ? trigger : preferredMap()
      next?.focus({ preventScroll: true })
      if (next) tabs(next)
    }
  }

  function previews(model: ModelInfo, tiles: ReadonlyMap<Channel, HTMLCanvasElement>, sources:MapSources) {
    tip?.set(sources)
    for (const b of swatches) {
      const key = b.dataset.mode as Channel
      const chip = b.querySelector('i')!
      const tile = tiles.get(key)
      chip.replaceChildren()
      if (!tile || !model.modes.includes(key)) continue
      // Let an optional host callback move its canvases to another container.
      const thumb = opts.mapPreviews ? tile.cloneNode() as HTMLCanvasElement : tile
      if (thumb !== tile) thumb.getContext('2d')?.drawImage(tile, 0, 0)
      thumb.setAttribute('aria-hidden', 'true')
      chip.append(thumb)
    }
    opts.mapPreviews?.(model, tiles, new Map(sources))
  }

  function error(message?: string, fromReferences=false) {
    referenceError = fromReferences
    warning.hidden = !message
    el('.kf-error span').textContent = message ?? ''
  }

  function update(next: ViewerState) {
    const { model, loading, mode, destroyed } = next
    if (destroyed) {
      life.abort()
      state = next
      for (const chip of maps.querySelectorAll('.kf-chip')) chip.replaceChildren()
      caption.replaceChildren()
      root.remove()
      if (initialized) opts.onChange?.(next)
      return
    }
    const replaced = state.model !== model
    if (next.error?.code==='lost') tip?.set()
    if (replaced || loading) { tip?.hide(); popup(null, false) }
    if (next.error !== state.error || loading) error(next.error?.message)
    state = next
    root.toggleAttribute('data-ready', !!model)
    action('inspect').hidden = !model || !showControls || !opts.inspectorPanel
    if (replaced) {
      const multiple = !!model && viewer.parts.length > 1
      for (const hint of help.querySelectorAll<HTMLElement>('[data-inspect]')) hint.hidden = action('inspect').hidden
      for (const hint of help.querySelectorAll<HTMLElement>('[data-overlay]')) hint.hidden = !model?.modes.includes('wireframe')
      for (const hint of help.querySelectorAll<HTMLElement>('[data-explode]')) hint.hidden = !multiple
    }
    status.hidden = !loading
    status.textContent = loading ? 'Loading model…' : ''
    status.toggleAttribute('data-busy', loading)
    caption.hidden = !model || !(opts.showInfo ?? allowFiles)
    if (model && replaced) {
      el('[data-mode=specular]').setAttribute('aria-description',model.specularChannel === 'red' ? 'R' :
        model.specularChannel === 'mixed' ? 'R or A by material' : 'A')
      el('.kf-caption b').textContent = model.name
      const size = model.bytes < 1024 ** 2 ? Math.ceil(model.bytes / 1024) + ' KB' :
        (model.bytes / 1024 ** 2).toFixed(1) + ' MB'
      const count = model.triangles || model.vertices
      el('.kf-caption span').textContent = count.toLocaleString('en-US') +
        (model.triangles ? ' triangles' : ' vertices') + '  ·  ' + size
      pairedNormals = model.profile === 'portrait' && model.modes.includes('normal') && model.modes.includes('normalRGB')
      if (pairedNormals) normal.after(rgb)
      else maps.append(rgb)
      const notes = el('.kf-help p')
      notes.textContent = [pairedNormals ? 'Select Normal twice to inspect tangent-space RGB.' : '',
        model.partial.length ? 'Gray marks surfaces without the selected map.' : '',
        ...model.warnings].join(' ').trim()
      notes.hidden = !notes.textContent
    }
    for (const b of buttons) {
      const id = b.dataset.mode as Mode
      b.hidden = !model?.modes.includes(id)
      b.setAttribute('aria-pressed', String(id === mode))
    }
    // Portraits share a single map slot for the two normal diagnostics.
    if (pairedNormals) {
      normal.hidden = mode === 'normalRGB'
      rgb.hidden = !normal.hidden
    }
    normal.setAttribute('aria-description', pairedNormals && mode === 'normal' ? 'Select again for RGB' : 'Object space')
    const channel = channels.find(([key]) => key === mode)
    trigger.setAttribute('aria-pressed', String(!!channel))
    trigger.setAttribute('aria-label', channel ? 'Texture maps, ' + channel[1] : 'Texture maps')
    tabs()
    if (replaced || ((placement || !ref.hidden) && pairedNormals)) {
      if (replaced) lastMap = undefined
      showMaps = swatches.some(b => !b.hidden)
      layout()
    }
    if (initialized) opts.onChange?.(next)
  }

  const display:Display = {settings:initialSettings}
  let viewer!: Viewer
  try {
    container.append(root)
    const config: CoreOptions & { [displayPort]: Display } = {
      ...opts, [displayPort]:display, wheel: opts.wheel ?? 'focus', releaseContextOnDestroy: opts.releaseContextOnDestroy ?? true,
      padding: opts.padding ?? ((w, h, profile) => padding(w,h,showControls,profile==='portrait')),
      mapPreviews: showControls ? previews : opts.mapPreviews,
      onChange: update,
    }
    viewer = appearance(createCore(canvas,config),display,signal)
    viewer.setReferences = images.set
    if (references!==undefined) {
      const pending = viewer.setReferences(references)
      const revision = images.revision
      void pending.catch(e=>{
        if (revision===images.revision && e instanceof ViewerError) error(e.message,true)
      })
    }
    Object.defineProperty(viewer,'positions',{get:()=>placement ?? empty,enumerable:true})
    viewer.setPositions = next=>{
      if (viewer.destroyed) throw new ViewerError('disposed')
      placement = positions(next)
      layout()
    }
    if (port) port.layout=layout
    if (opts.appearance !== undefined) viewer.setSettings(opts.appearance)
    if (allowFiles && (viewer.formats.length > 1 || opts.handleFiles)) {
      input.multiple = true
      input.removeAttribute('accept')
      action('open').setAttribute('aria-label','Open local files')
      action('open').setAttribute('aria-description',viewer.formats.join(', ').toUpperCase() +
        ' and local companion files' + (port ? '. Add camera JSON and numbered images for 2D.' : ''))
      drop.lastChild!.textContent = 'Drop local files'
    }
    opts.settingsPanel?.(viewer,signal)
    if (showControls && !signal.aborted) opts.inspectorPanel?.(viewer,signal)
    if (signal.aborted) throw new ViewerError('disposed')
    if (opts.onSettingsChange) root.addEventListener('kfsettingschange',()=>opts.onSettingsChange!(viewer.settings),{signal})
  } catch (e) {
    viewer?.destroy()
    life.abort()
    root.remove()
    throw e
  }
  if (showControls || allowFiles || opts.showInfo || opts.settingsPanel) sizeControls(container,root,signal,layout)
  // In a sandbox even probing this feature can emit a permissions error.
  const canExpand = showControls && opts.fullscreen !== false && document.fullscreenEnabled
  action('fullscreen').hidden = !canExpand
  popup(null, false)
  update(state)
  // A panel may start a load during setup. Give the host its handle before
  // reporting the latest state, and skip it if the host has moved on.
  initialized = true
  const startup = state
  if (opts.onChange) queueMicrotask(()=>{ if (state===startup) opts.onChange!(startup) })
  let choice = 0
  async function local(files: FileList | null) {
    if (!files?.length) return
    const id = ++choice
    const revision = images.revision
    const current = () => !signal.aborted && choice === id
    // Drop references only when the local model actually commits. A camera
    // file alone, a failed load or a newer selection must leave them alone.
    const load:Viewer['load'] = async (file,settings)=>{
      const model = await viewer.load(file,settings)
      if (revision && revision===images.revision && model===viewer.model) await viewer.setReferences(null)
      return model
    }
    error()
    try {
      const local = Array.from(files)
      if (opts.handleFiles && (await opts.handleFiles(local,current) || !current())) return
      if (port) await port.openFiles(local,current,load)
      else if (files.length === 1) await load(files[0])
      else {
        const models = local.filter(f=>viewer.formats.includes(f.name.split('.').pop()!.toLowerCase()))
        if (viewer.formats.length === 1) return error('Open one GLB file at a time.')
        if (models.length !== 1) return error('Choose one model and its companion files.')
        await load(models[0],{files:local.filter(f=>f!==models[0])})
      }
      if (!current()) return
      canvas.dataset.focus = action('open').matches(':focus-visible') ? 'key' : 'pointer'
      canvas.focus({ preventScroll: true })
    } catch (e) {
      if (current() && e instanceof Error && e.name !== 'AbortError') error(e.message)
    }
  }
  if (allowFiles) {
    input.addEventListener('change', () => {
      void local(input.files)
      input.value = ''
    }, { signal })
    root.addEventListener('dragover', e => {
      if (!e.dataTransfer?.types.includes('Files')) return
      e.preventDefault()
      e.dataTransfer.dropEffect = 'copy'
      drop.hidden = false
    }, { signal })
    root.addEventListener('dragleave', e => {
      if (!root.contains(e.relatedTarget as Node | null)) drop.hidden = true
    }, { signal })
    root.addEventListener('drop', e => {
      e.preventDefault()
      drop.hidden = true
      void local(e.dataTransfer?.files ?? null)
    }, { signal })
  }
  function fullscreen() {
    if (!canExpand) return
    const change = document.fullscreenElement === root ? document.exitFullscreen() : root.requestFullscreen()
    change.catch(() => error('Fullscreen is unavailable in this window.'))
  }
  if (canExpand) document.addEventListener('fullscreenchange', () => {
    const active = document.fullscreenElement === root
    const b = action('fullscreen')
    b.setAttribute('aria-label', active ? 'Exit fullscreen' : 'Enter fullscreen')
    b.innerHTML = icon(active ? 'exit' : 'enter')
  }, { signal })
  const actions: Record<string, () => void> = {
    open: () => { if (allowFiles) input.click() },
    fullscreen, dismiss: () => error(), close: () => popup(null),
    plus: () => viewer.zoom(1.25), minus: () => viewer.zoom(0.8), reset: () => viewer.reset(),
    help: () => popup(open === 'help' ? null : 'help'),
    maps: () => popup(open === 'maps' ? null : 'maps'),
    references: () => tip?.toggle(ref,images),
    left: () => viewer.rotate(15,0), right: () => viewer.rotate(-15,0),
    up: () => viewer.rotate(0,-15), down: () => viewer.rotate(0,15),
  }
  function chooseShading(mode:Mode) {
    // Surface diagnostics take precedence in the renderer. A direct selection
    // from the rail or keyboard should reveal the requested channel immediately.
    if (viewer.inspection.checker || viewer.inspection.weights) viewer.setInspection({checker:false,weights:false})
    viewer.setMode(mode)
  }
  root.addEventListener('click', e => {
    const b = (e.target as Element).closest<HTMLButtonElement>('button')
    if (!b) return
    // WebKit does not focus buttons on pointer activation. Keep Escape and
    // arrow navigation inside the active panel on every engine.
    b.focus({ preventScroll: true })
    if (signal.aborted) return
    if (b.dataset.mode) {
      const mode = b.dataset.mode as Mode
      const repeat = maps.contains(b) && viewer.mode === mode && !viewer.inspection.checker && !viewer.inspection.weights
      chooseShading(!repeat ? mode : pairedNormals && mode === 'normal' ? 'normalRGB' : 'textured')
      if (open) popup(null)
      else if (b.hidden) (b === normal ? rgb : normal).focus({ preventScroll: true })
      if (maps.contains(b) && e.detail) tip?.tap(b,folded ? trigger : b.hidden ? (b === normal ? rgb : normal) : b)
    } else if (b.dataset.action) actions[b.dataset.action]?.()
  }, { signal })
  const outside = (event: Event) => {
    if (tip?.inside(event) || !open) return
    const path = event.composedPath()
    if (!path.includes(panel[open]) && !path.includes(action(open))) popup(null, false)
  }
  document.addEventListener('pointerdown', outside, { signal, capture: true })
  document.addEventListener('focusin', outside, { signal, capture: true })
  maps.addEventListener('focusin',e=>{ lastMap=e.target as HTMLButtonElement },{signal})
  // Programmatic focus enables wheel input after a drop. Reserve its ring for keyboard use.
  canvas.addEventListener('pointerdown', () => { canvas.dataset.focus = 'pointer' }, { signal })
  canvas.addEventListener('blur', () => canvas.removeAttribute('data-focus'), { signal })
  root.addEventListener('keydown', e => {
    // Orbit keys are consumed on the canvas before bubbling to the widget.
    if (e.target===canvas && opts.interactive===false) return
    if (e.target === canvas) canvas.dataset.focus = 'key'
    if (e.defaultPrevented || e.altKey || e.metaKey || e.ctrlKey || !showControls) return
    const target = e.target as HTMLElement
    if (e.key === 'Escape' && (open || rail.contains(target))) {
      e.preventDefault()
      if (open) popup(null)
      else canvas.focus({ preventScroll: true })
    } else if (target === canvas) {
      const mode = shortcuts[Number(e.key) - 1]
      if (mode && viewer.model?.modes.includes(mode)) chooseShading(mode)
      if (e.repeat) return
      if (e.key === '?') actions.help()
      if (e.key.toLowerCase() === 'f') fullscreen()
      if (!port?.active && e.key.toLowerCase() === 'w' && viewer.model?.modes.includes('wireframe')) {
        try {
          const wireOnly = viewer.mode === 'wireframe'
          viewer.setInspection({wireOverlay:wireOnly || !viewer.inspection.wireOverlay})
          if (wireOnly) viewer.setMode('textured')
        } catch (e) {
          if (!(e instanceof ViewerError)) throw e
          error(e.message)
        }
      }
      if (e.key.toLowerCase() === 'x' && viewer.parts.length > 1)
        viewer.setInspection({explode:viewer.inspection.explode ? 0 : 1})
    } else if (open || rail.contains(target)) {
      const region = open ? panel[open] : rail
      const group = [...region.querySelectorAll<HTMLButtonElement>('button:not([hidden])')]
        .filter(b => !maps.hidden || !maps.contains(b))
      const index = group.findIndex(b => b === target)
      if (index < 0) return
      const cols = open === 'maps' && group.length > 3 ? 3 : 1
      const delta = e.key === 'ArrowUp' ? -cols : e.key === 'ArrowDown' ? cols :
        e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0
      const dest = e.key === 'Home' ? 0 : e.key === 'End' ? group.length - 1 :
        delta ? (index + delta + group.length) % group.length : -1
      if (dest < 0) return
      e.preventDefault()
      if (!open) tabs(group[dest])
      group[dest].focus()
    }
  }, { signal })
  return viewer
}
