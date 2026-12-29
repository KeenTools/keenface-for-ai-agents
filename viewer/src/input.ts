// SPDX-License-Identifier: Apache-2.0
import type { Navigation } from './api'
import type { CameraPort } from './port'

// Some embedded browsers deliver a press but deny capture. The receiver
// can still track local movement until the pointer leaves its surface.
export function capturePointer(target:Element,id:number) {
  try { target.setPointerCapture(id) } catch { /* local drag */ }
}

export function holdsPointer(target:Element,id:number) {
  try { return target.hasPointerCapture(id) } catch { return false }
}

export function releasePointer(target:Element,id:number) {
  if (!holdsPointer(target,id)) return
  try { target.releasePointerCapture(id) } catch { /* already discarded by the host */ }
}

function pair(points: Map<number, PointerEvent>) {
  const [a, b] = points.values()
  return {
    x: (a.clientX + b.clientX) / 2,
    y: (a.clientY + b.clientY) / 2,
    distance: Math.max(1, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)),
  }
}

type Coast = (yaw:number, pitch:number, duration:number) => void

export function bindInput(canvas: HTMLCanvasElement, nav: Navigation, signal: AbortSignal, focusWheel: boolean,
  portrait: () => boolean, coast:Coast, locked?: CameraPort) {
  const points = new Map<number, PointerEvent>()
  const scale = () => locked?.active ? locked.zoom : nav.camera!.zoom
  let vx = 0, vy = 0, distance = 0
  let pinchScale = 1
  const offset = (x: number, y: number) => {
    const r = canvas.getBoundingClientRect()
    return [((x - r.left) / r.width) - 0.5, ((y - r.top) / r.height) - 0.5] as const
  }

  function begin(e:PointerEvent) {
    const camera = nav.camera
    if (!camera || points.size >= 2 || e.button > (locked?.active ? 2 : 0)) return
    vx = vy = distance = 0
    canvas.focus({ preventScroll: true })
    if (signal.aborted) return
    capturePointer(canvas,e.pointerId)
    points.set(e.pointerId, e)
    if (points.size === 2) pinchScale = scale() / pair(points).distance
    canvas.dataset.dragging = ''
  }
  canvas.addEventListener('pointerdown',begin,{signal})

  canvas.addEventListener('pointermove', e => {
    const then = points.get(e.pointerId)
    if (!then) return
    const dx = e.clientX - then.clientX, dy = e.clientY - then.clientY
    if (!dx && !dy) return
    const w = canvas.clientWidth, h = canvas.clientHeight
    if (!w || !h) return
    if (points.size === 2) {
      const old = pair(points)
      points.set(e.pointerId, e)
      const current = pair(points)
      // Touch points report separately. Anchor both views at touch-down so
      // translating fingers at a zoom limit cannot ratchet the scale.
      const ratio = current.distance * pinchScale / scale()
      if (locked?.active) {
        nav.pan((current.x - old.x) / w, (current.y - old.y) / h)
        nav.zoom(ratio, ...offset(current.x, current.y))
      } else nav.zoom(ratio)
    } else {
      if (locked?.active) nav.pan(dx / w, dy / h)
      else {
        const speed = portrait() ? 360 / h : 210 / Math.min(w,h)
        const yaw = -dx * speed, pitch = dy * speed
        nav.rotate(yaw,pitch)
        // Filter velocity in degrees/ms, independent of pointer event rate.
        // Only the release uses this estimate. Dragging stays one-to-one.
        const dt = Math.max(1,e.timeStamp-then.timeStamp)
        const keep = Math.exp(-dt/32)
        vx = keep*vx + (1-keep)*yaw/dt
        vy = keep*vy + (1-keep)*pitch/dt
        distance += Math.hypot(yaw,pitch)
      }
      points.set(e.pointerId, e)
    }
  }, { signal })

  const release = (e: PointerEvent) => {
    const last = points.get(e.pointerId)
    if (!last) return
    points.delete(e.pointerId)
    if (!points.size) delete canvas.dataset.dragging
    if (e.type === 'pointerup' && !points.size && !locked?.active && distance > 1.5) {
      // Holding still before release means stop. Small corrections should
      // never throw the model farther than half the distance just dragged.
      const fade = Math.max(0,Math.min(1,(85-(e.timeStamp-last.timeStamp))/65))
      const speed = Math.hypot(vx,vy)
      if (speed*fade > .02) {
        const duration = Math.min(320,130+600*speed*fade)
        const scale = Math.min(fade*duration/3, Math.min(24,distance*.5)/speed)
        coast(vx*scale,vy*scale,duration)
      }
    }
    vx = vy = distance = 0
  }
  function cancel() {
    for (const id of points.keys()) releasePointer(canvas,id)
    points.clear()
    vx = vy = distance = 0
    delete canvas.dataset.dragging
  }
  signal.addEventListener('abort',cancel,{once:true})
  window.addEventListener('blur',cancel,{signal})
  canvas.addEventListener('blur',cancel,{signal})
  canvas.addEventListener('pointerleave',e=>{
    if (points.has(e.pointerId) && !holdsPointer(canvas,e.pointerId)) release(e)
  },{signal})
  canvas.addEventListener('lostpointercapture', release, { signal })
  canvas.addEventListener('pointercancel', release, { signal })
  canvas.addEventListener('pointerup', release, { signal })
  canvas.addEventListener('contextmenu', e => e.preventDefault(), { signal })
  canvas.addEventListener('dblclick', () => nav.reset(), { signal })
  function wheel(e:WheelEvent) {
    if (!nav.camera || (focusWheel && !canvas.matches(':focus') && !(e.currentTarget as Element).matches(':focus')) || e.metaKey ||
      (e.ctrlKey && e.deltaMode !== 0)) return
    const units = e.deltaMode === 1 ? 18 : e.deltaMode === 2 ? canvas.clientHeight : 1
    const delta = Math.max(-300, Math.min(300, e.deltaY * units))
    e.preventDefault()
    const ratio = Math.exp(-delta * (e.ctrlKey ? 0.009 : 0.0017))
    if (locked?.active) nav.zoom(ratio,...offset(e.clientX,e.clientY))
    else nav.zoom(ratio)
  }
  canvas.addEventListener('wheel',wheel,{passive:false,signal})
  if (locked) {
    locked.touch = begin
    locked.wheel = wheel
  }
  canvas.addEventListener('keydown', e => {
    if (!nav.camera || e.ctrlKey || e.metaKey || e.altKey) return
    const h = Number(e.key === 'ArrowRight') - Number(e.key === 'ArrowLeft')
    const v = Number(e.key === 'ArrowDown') - Number(e.key === 'ArrowUp')
    if (h || v) {
      if (locked?.active) nav.pan(h * 0.05, v * 0.05)
      else nav.rotate(-h * 12, v * 12)
    } else if (e.key === '+' || e.key === '=') nav.zoom(1.2)
    else if (e.key === '-' || e.key === '_') nav.zoom(1 / 1.2)
    else if (['Home', '0', 'r', 'R'].includes(e.key)) nav.reset()
    else return
    e.preventDefault()
  }, { signal })
  return cancel
}
