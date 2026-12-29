// SPDX-License-Identifier: Apache-2.0
import {icon} from '../../src/icons.ts'

// A native chat can take over a gesture despite touch-action. Expose the
// existing step controls without changing the canvas size or the orbit.
function interruptedGestures(canvas,signal) {
  const root = canvas.closest('.kfv')
  let steps
  function hide() {
    steps.hidden = true
    canvas.focus({preventScroll:true})
  }
  canvas.addEventListener('pointercancel',event=>{
    if (event.pointerType!=='touch' && event.pointerType!=='pen') return
    if (!steps) {
      steps = document.createElement('div')
      steps.className = 'kf-gesture'
      steps.setAttribute('role','group')
      steps.setAttribute('aria-label','Rotate and zoom')
      for (const b of root.querySelectorAll('.kf-nudge button,.kf-step button')) steps.append(b.cloneNode(true))
      const close = document.createElement('button')
      close.type = 'button'
      close.setAttribute('aria-label','Close rotation controls')
      close.innerHTML = icon('close')
      close.addEventListener('click',hide,{signal})
      steps.append(close)
      root.append(steps)
      root.addEventListener('keydown',e=>{
        if (e.key==='Escape' && !steps.hidden && !e.defaultPrevented) hide()
      },{signal})
    }
    steps.hidden = false
  },{signal})
}

// The parent owns the frame. A resize or a display-mode change must never
// consume another ticket, recreate the canvas or reset the camera.
export function hostDisplay(stage,send) {
  let mode = 'inline', allowed = [], box, height, button, pending, timeout
  const life = new AbortController()
  const target = () => mode==='fullscreen' ? 'inline' : 'fullscreen'
  function refresh() {
    const full = mode==='fullscreen'
    stage.toggleAttribute('data-full',full)
    const limit = Number.isFinite(box?.maxHeight) && box.maxHeight>0 ? box.maxHeight : 440
    const desired = mode==='inline' && box?.height===undefined ? Math.min(440,limit) : undefined
    if (desired && desired!==height) send({method:'ui/notifications/size-changed',params:{height:desired}})
    height = desired
    if (!button) return
    button.hidden = !allowed.includes(target())
    button.disabled = !!pending
    button.setAttribute('aria-label',full ? 'Exit fullscreen' : 'Enter fullscreen')
    button.innerHTML = icon(full ? 'exit' : 'enter')
  }
  function settled() {
    clearTimeout(timeout)
    pending = undefined
  }
  function request() {
    if (pending || button.hidden) return
    pending = crypto.randomUUID()
    button.disabled = true
    timeout = setTimeout(()=>{ settled(); refresh() },8000)
    send({id:pending,method:'ui/request-display-mode',params:{mode:target()}})
  }
  return {
    update(context) {
      // A notification can arrive before the answer to our request.
      if (context.displayMode!==mode && ['inline','fullscreen'].includes(context.displayMode)) {
        mode = context.displayMode
        settled()
      }
      if ('availableDisplayModes' in context)
        allowed = Array.isArray(context.availableDisplayModes) ? context.availableDisplayModes : []
      if ('containerDimensions' in context) box = context.containerDimensions
      if ('safeAreaInsets' in context) {
        stage.style.padding = ['top','right','bottom','left'].map(edge=>{
          const px = context.safeAreaInsets?.[edge]
          return Number.isFinite(px) && px>0 ? 'min(20vmin,'+px+'px)' : '0'
        }).join(' ')
      }
      refresh()
    },
    reply(message) {
      if (!pending || message.id!==pending) return
      settled()
      if (!('error' in message) && !('params' in message) && ['inline','fullscreen'].includes(message.result?.mode))
        mode = message.result.mode
      refresh()
    },
    attach(canvas) {
      interruptedGestures(canvas,life.signal)
      const edge = document.createElement('div')
      edge.className = 'kf-scroll'
      canvas.after(edge)
      // Reuse the keyboard-accessible control. Native fullscreen is disabled.
      button = stage.querySelector('[data-action=fullscreen]')
      button.addEventListener('click',request,{signal:life.signal})
      canvas.addEventListener('keydown',e=>{
        if (e.key.toLowerCase()==='f' && !e.repeat && !e.altKey && !e.metaKey && !e.ctrlKey) request()
      },{signal:life.signal})
      refresh()
    },
    dispose() {
      settled()
      life.abort()
      button = undefined
    },
  }
}
