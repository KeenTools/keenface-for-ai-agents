// SPDX-License-Identifier: Apache-2.0
import { createMediaViewer, identifyMedia } from './media.js'

const ranges = [
  ['tiling','Tiling',.1,32,.1], ['roughness','Roughness',0,1,.01], ['metallic','Metallic',0,1,.01],
  ['occlusion','Occlusion',0,4,.05], ['environment','Environment',0,8,.05], ['exposure','Exposure',0,8,.05],
]
const names = {panorama:'360° panorama',material:'Material',splat:'Gaussian splats'}

// The example owns a second canvas only while a media preview is open.
// Closing the dialog returns to the previous model, camera and settings.
export function mediaPanel(host, getViewer) {
  let dialog, media, controller
  function close() {
    controller?.abort()
    media?.destroy()
    if (dialog?.open) dialog.close()
    dialog?.remove()
    media = dialog = controller = undefined
  }
  window.addEventListener('pagehide',event => { if (!event.persisted) close() })
  return async (files, current) => {
    const input = await identifyMedia(files)
    if (!input || !current()) return false
    close()
    const active = controller = new AbortController()
    const element = dialog = document.createElement('dialog')
    element.className = 'kf-media'
    element.setAttribute('aria-label','Media preview')
    element.innerHTML = `
      <canvas aria-label="Media preview. Drag to rotate and scroll to zoom." tabindex="0"></canvas>
      <header><button type="button" data-do="back">‹ Model</button>
        <div><strong></strong><span></span></div>
        <button type="button" data-do="reset">Reset view</button>
        <button type="button" data-do="settings" aria-expanded="false" disabled>Display</button>
      </header>
      <section aria-label="Display" hidden><h2></h2>
        <button type="button" data-do="switch" hidden></button>
        <label data-for="splat">Camera<select name="cameraMode">
          <option value="orbit">Orbit</option><option value="fly">Fly</option>
        </select></label>
        <button type="button" data-do="inside" hidden>Fly from center</button>
        <label data-for="splat">Up axis<select name="up">
          <option value="0,1,0">+Y</option><option value="0,-1,0">−Y</option>
          <option value="0,0,1">+Z</option><option value="0,0,-1">−Z</option>
        </select></label>
        <label data-for="splat">Lock horizon<input type="checkbox" name="horizonLock"></label>
        <label class="km-slider" data-for="splat">Roll (°)<b></b>
          <input type="range" min="-180" max="180" step="1" name="roll"></label>
        <button type="button" data-do="pick" hidden>Pick pivot</button>
        <button type="button" data-do="center" hidden>Clear pivot</button>
        <label data-for="material">Shape<select name="shape">
          <option value="sphere">Sphere</option><option value="plane">Plane</option>
          <option value="box">Box</option><option value="cylinder">Cylinder</option>
        </select></label>
        ${ranges.map(([key,label,min,max,step]) => `<label class="km-slider" data-for="${key === 'exposure' ? 'material panorama splat' : 'material'}">
          ${label}<b></b><input type="range" min="${min}" max="${max}" step="${step}" name="${key}"></label>`).join('')}
        <label data-for="splat">Performance mode<input type="checkbox" name="performance"></label>
        <label data-for="material splat">Background<input type="color" name="background"></label>
        <p></p>
      </section>
      <div role="status">Loading preview…</div>`
    host.append(element)
    const find = name => element.querySelector(name)
    const action = name => find('[data-do=' + name + ']')
    const panel = find('section'), canvas = find('canvas'), status = find('[role=status]')
    const switching = files.length === 1 && /\.(?:png|webp|avif|jpe?g)$/i.test(files[0].name)
    const material = input === files[0] ? {baseColor:files[0]} : input
    const controls = panel.querySelectorAll('input,select')
    const number = new Intl.NumberFormat('en-US')
    let picking = false
    const update = ({model, camera, appearance, loading, error, destroyed}) => {
      if (destroyed || active.signal.aborted) return
      if (!picking) {
        status.hidden = !loading && !error
        status.textContent = error?.message ?? (loading ? 'Loading preview…' : '')
      }
      if (!model) return
      if (action('settings').disabled) {
        action('settings').disabled = false
        showPanel(true)
      }
      const {kind, format, visible, count, maps, width, height} = model
      element.dataset.kind = kind
      find('strong').textContent = model.name
      find('h2').textContent = names[kind]
      find('header span').textContent = kind === 'splat'
        ? number.format(visible) + ' of ' + number.format(count) + ' splats'
        : [format.toUpperCase(), width && height ? width + ' × ' + height : ''].filter(Boolean).join(' · ')
      const help = appearance.cameraMode === 'fly'
        ? 'Focus the canvas. Drag to look, use WASD to fly and Space or C to move up or down.'
        : 'Drag to orbit. Scroll or pinch to zoom.'
      find('p').textContent = kind === 'material' ? 'Maps · ' + maps.join(', ') :
        kind === 'panorama' ? 'Drag to look around. Scroll or pinch to zoom.' :
        help + (appearance.horizonLock ? '' : ' Use Q and E to roll.') +
        (model.previewOnly ? ' This preview keeps 500,000 splats.' : ' Performance mode shows up to 500,000 splats.')
      action('inside').hidden = kind !== 'splat'
      action('pick').hidden = kind !== 'splat'
      action('center').hidden = !camera?.pivot
      action('center').title = camera?.pivot?.map(value=>number.format(value)).join(', ') ?? ''
      action('switch').hidden = !switching
      action('switch').textContent = kind === 'material' ? 'View as panorama' : 'View as material'
      for (const label of panel.querySelectorAll('label')) label.hidden = !label.dataset.for.includes(kind)
      for (const control of controls) {
        if (control.name === 'up') {
          control.value = camera?.up.join(',') ?? '0,1,0'
          continue
        }
        const value = control.name === 'roll' ? Math.round(camera?.roll ?? 0) : appearance[control.name]
        if (control.name === 'roll') control.parentElement.hidden = !camera || appearance.horizonLock
        if (control.type === 'checkbox') {
          control.disabled = control.name === 'performance' && model.previewOnly
          control.checked = value
        }
        else control.value = value
        if (control.type === 'range') control.previousElementSibling.textContent = number.format(value)
      }
    }
    function showPanel(visible) {
      panel.hidden = !visible
      action('settings').setAttribute('aria-expanded',String(visible))
    }
    function choosePivot(enabled) {
      picking = enabled
      canvas.style.cursor = picking ? 'crosshair' : ''
      status.hidden = !picking
      status.textContent = picking ? 'Pick a splat or press Enter for the center. Escape cancels.' : ''
      showPanel(!picking)
      canvas.focus({preventScroll:true})
    }
    function pick(x,y) {
      if (media.pickPivot(x,y)) choosePivot(false)
      else status.textContent = 'No splat here. Try another point or press Escape.'
    }
    canvas.addEventListener('click',e => {
      if (!picking) return
      const bounds = canvas.getBoundingClientRect()
      const fraction = n => Math.max(0,Math.min(1,n))
      pick(fraction((e.clientX-bounds.left)/bounds.width),fraction((e.clientY-bounds.top)/bounds.height))
    })
    canvas.addEventListener('keydown',e => {
      if (picking && e.key === 'Enter') { e.preventDefault(); pick(.5,.5) }
    })
    element.addEventListener('cancel',e => {
      e.preventDefault()
      if (picking) choosePivot(false)
      else close()
    })
    action('back').onclick = () => { close(); getViewer()?.canvas.focus({preventScroll:true}) }
    action('settings').onclick = () => {
      if (picking) choosePivot(false)
      else showPanel(panel.hidden)
    }
    action('inside').onclick = () => { media.setCamera('center'); canvas.focus({preventScroll:true}) }
    action('pick').onclick = () => choosePivot(true)
    action('center').onclick = () => { media.setPivot(null); canvas.focus({preventScroll:true}) }
    action('reset').onclick = () => {
      if (picking) choosePivot(false)
      media.reset()
    }
    panel.addEventListener('input', ({target}) => {
      const value = target.type === 'checkbox' ? target.checked : target.type === 'range' ? target.valueAsNumber : target.value
      if (target.name === 'roll') media.setRoll(value)
      else if (target.name === 'up') media.setCameraUp(value.split(',').map(Number))
      else media.setAppearance({[target.name]:value})
    })
    action('switch').onclick = async () => {
      const next = media.state.model.kind === 'material' ? files[0] : material
      try { await media.load(next,{signal:active.signal}) }
      catch { /* The status line reports a failed switch without losing the previous view. */ }
    }
    element.addEventListener('dragover',e => e.preventDefault())
    element.addEventListener('drop',e => {
      e.preventDefault()
      if (!e.dataTransfer?.files.length) return
      close()
      host.querySelector('.kfv').dispatchEvent(new DragEvent('drop',{dataTransfer:e.dataTransfer,bubbles:true,cancelable:true}))
    })
    try {
      element.showModal()
      media = createMediaViewer(canvas,{wheel:'always',onChange:update})
      await media.load(input,{signal:active.signal})
      if (!current() && active === controller) close()
      else if (!active.signal.aborted) {
        if (getViewer()?.playback.playing) getViewer().pause()
        if (getViewer()?.inspection.turntable) getViewer().setInspection({turntable:0})
        canvas.focus({preventScroll:true})
      }
    } catch (error) {
      if (active.signal.aborted) return true
      close()
      throw error
    }
    return true
  }
}
