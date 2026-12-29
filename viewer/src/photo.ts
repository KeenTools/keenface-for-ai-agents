// SPDX-License-Identifier: Apache-2.0
import { createViewer, ViewerError, type ViewerOptions } from './viewer.js'
import type { Viewer, ModelInput } from './api.js'
import { travel } from './transition'
import { cameraPort, type CameraPort, type Pose } from './port'
import { calibrate, CalibrationError, type CameraSet, type Fit } from './calibration.js'
import { decodePhoto, PhotoError } from './photo-decode.js'
import { photoControls } from './photo-controls'
import { openSet } from './photo-files'

export * from './viewer.js'
export { CalibrationError, type CameraSet, type HeadCameras, type PhotoCamera } from './calibration.js'
export { PhotoError, type PhotoErrorCode } from './photo-decode.js'

export type PhotoView = '2d' | '3d'
export type PhotoProvider = (photo:number, signal:AbortSignal) => ModelInput | Promise<ModelInput>
export type PhotoSource = readonly (ModelInput | null | undefined)[] | PhotoProvider
export interface PhotoOptions {
  /** Original zero-based photo number, including any skipped slots. */
  photo?: number
  /** Override the starting view for this collection. */
  view?: PhotoView
  /** Optional subset of available indices, useful with a lazy provider. */
  available?: readonly number[]
  /** Visible thumbnails only. Array sources default to local, sequential previews. */
  thumbnails?: PhotoProvider | false
}
export interface PhotoState {
  readonly view: PhotoView
  readonly photos: readonly number[]
  readonly photo: number | null
  readonly pending: number | null
  readonly loading: boolean
  readonly wipe: number
  readonly zoom: number
  readonly panX: number
  readonly panY: number
  readonly error: CalibrationError | PhotoError | null
}
export interface PhotoViewerOptions extends ViewerOptions {
  /** Default on attaching a collection. In 3D no originals are decoded. */
  view?: PhotoView
  transitions?: boolean
  onPhotoChange?: (state: PhotoState) => void
}
export interface PhotoViewer extends Viewer {
  readonly photoState: PhotoState
  setPhotos<T extends CameraSet>(cameras:T | null, photos?:PhotoSource, options?:PhotoOptions): Promise<void>
  clearPhotos(): void
  selectPhoto(photo:number): Promise<void>
  setView(view:PhotoView): Promise<void>
  /** Fraction of the stage with the model superimposed, from 0 to 1. */
  setWipe(fraction:number): void
}

type Pair = ReturnType<typeof calibrate>
type Collection = {
  pairs: Map<number,Pair>
  photos: readonly number[]
  source: PhotoProvider
  thumbs?: PhotoProvider
}

function collect(input:CameraSet, source:PhotoSource, fit:Fit, {thumbnails,available}:PhotoOptions): Collection {
  if (!Array.isArray(input?.items)) throw new CalibrationError('calibration')
  const loader = typeof source === 'function'
  if (!loader && !Array.isArray(source)) throw new CalibrationError('source')
  const pairs = new Map<number,Pair>()
  const files = new Map<number,ModelInput>()
  if (available !== undefined && (!Array.isArray(available) || available.some(i=>!Number.isInteger(i) || i<0)))
    throw new CalibrationError('selection')
  const subset = available && new Set(available)
  input.items.forEach((camera,i) => {
    if (camera === null || (subset && !subset.has(i))) return
    const pair = calibrate(camera,i,fit)
    if (!loader) {
      const file = source[i]
      if (file == null) return
      if (!(file instanceof Blob || file instanceof ArrayBuffer)) throw new CalibrationError('source')
      if (!(file instanceof Blob ? file.size : file.byteLength)) return
      files.set(i,file)
    }
    pairs.set(i,pair)
  })
  const get:PhotoProvider = loader ? source : i=>{
    const file = files.get(i)!
    if (file instanceof Blob) return file
    if (file.byteLength > 64*1024**2) throw new PhotoError('photo-limit')
    const immutable = new Blob([file])
    files.set(i,immutable)
    return immutable
  }
  const thumbs = thumbnails === undefined ? loader ? undefined : get : thumbnails || undefined
  if (thumbs && typeof thumbs !== 'function') throw new CalibrationError('source')
  return {pairs, photos:Object.freeze(Array.from(pairs.keys())), source:get, thumbs}
}

// A host is allowed to ignore AbortSignal. Settle callers immediately even
// then. The decoder itself stays serialized until all native work finishes.
function cancellable<T>(task:Promise<T>, signal:AbortSignal) {
  return new Promise<T>((resolve,reject)=>{
    const stop = () => reject(signal.reason)
    signal.addEventListener('abort',stop,{once:true})
    task.then(resolve,reject).finally(()=>signal.removeEventListener('abort',stop))
    if (signal.aborted) stop()
  })
}

const none:readonly number[] = Object.freeze([])
const fadeMs = 160, turnMs = 320
const ease = (t:number) => t*t*(3-2*t)
type Plate = HTMLCanvasElement
type Flight = {
  from:Pose; start:number; old?:Plate; amount:number; out:number; turn:number
  width:number; height:number
}

function arrival({out,turn,amount}:Flight, elapsed:number) {
  const start = turn ? 0 : amount
  return start+(1-start)*ease((elapsed-out-turn)/fadeMs)
}

export function createPhotoViewer(container:HTMLElement, {references,...options}:PhotoViewerOptions = {}):PhotoViewer {
  const initial = options.view === undefined ? '3d' : options.view
  if (initial !== '3d' && initial !== '2d') throw new CalibrationError('view')
  let fit:Fit | undefined, set:Collection | undefined
  let selected:number | null = null, image:Plate | undefined
  let job: { photo:number; controller:AbortController } | undefined
  let decoded = Promise.resolve()
  let error:PhotoState['error'] = null
  let wipe = .5, zoom = 1, panX = 0, panY = 0
  let revision = 0, raf = 0
  let last:Pose | undefined
  let shown:Plate | undefined, opacity = 0
  let flight:Flight | undefined
  const life = new AbortController()
  const reduce = matchMedia('(prefers-reduced-motion: reduce)')
  const port:CameraPort = {
    active:false,
    get zoom() { return zoom },
    openFiles:(...args)=>openSet(viewer,...args),
    mounted(scene,restoring,pose) {
      fit = {origin:scene.origin,scale:scene.scale}
      // The first validated draw can precede mounting. Keep its exact lens
      // so a photo selected before a second draw still has a departure pose.
      last = pose
      if (!restoring && (set || job || error)) clear(false)
    },
    frame(width,height,orbit) {
      let pose = orbit
      if (port.active && set && selected !== null && image) {
        pose = set.pairs.get(selected)!.frame(width,height,zoom,panX,panY)
        const b = pose.bounds
        // One transform avoids accumulated CSS layout rounding at high zoom.
        image.style.transform = 'matrix('+[b.width/image.width,0,0,b.height/image.height,
          b.x-b.width/2,b.y-b.height/2].join(',')+')'
      }
      if (flight) {
        const {from,old,start,out,turn} = flight
        const elapsed = Math.max(0,performance.now()-start)
        if (width !== flight.width || height !== flight.height || elapsed >= out+turn+(port.active?fadeMs:0)) {
          settle(false)
        } else {
          if (!raf) raf = requestAnimationFrame(advance)
          if (elapsed < out) {
            fade(old,flight.amount*(1-ease(elapsed/out)))
            return last = from
          }
          if (elapsed < out+turn) {
            fade(undefined,0)
            const moving = travel(from,pose,(elapsed-out)/turn)
            return last = moving.overlay ? {...moving,overlay:false} : moving
          }
          fade(image,arrival(flight,elapsed))
        }
      }
      return last = pose
    },
  }
  const settings = { ...options, references, [cameraPort]:port }
  const viewer = createViewer(container,settings) as PhotoViewer
  const {canvas} = viewer
  const root = canvas.parentElement!
  const ui = photoControls(viewer,options.controls !== false,options.interactive !== false,life.signal,thumbnail,port)
  const layer = document.createElement('div')
  layer.className = 'kf-fade'
  layer.setAttribute('aria-hidden','true')
  const snapshot = document.createElement('canvas')
  snapshot.className = 'kf-snapshot'
  const free = {pan:viewer.pan,rotate:viewer.rotate,zoom:viewer.zoom,reset:viewer.reset,destroy:viewer.destroy}
  function live() {
    if (viewer.destroyed || life.signal.aborted) throw new ViewerError('disposed')
  }
  function state():PhotoState {
    return Object.freeze({view:port.active?'2d':'3d', photos:set?.photos ?? none, photo:selected,
      pending:job?.photo ?? null, loading:!!job,wipe,zoom,panX,panY,error})
  }
  function emit(value=state()) {
    if (life.signal.aborted) return
    try { options.onPhotoChange?.(value) }
    catch (e) { queueMicrotask(()=>{ throw e }) }
  }
  function update(notify=true) {
    const value = state()
    ui.update(value,!!set?.thumbs)
    if (notify) emit(value)
  }
  function cancel() {
    const token = ++revision
    const old = job
    job = undefined
    // Abort listeners run synchronously and can select another photo.
    old?.controller.abort()
    if (revision !== token) throw new DOMException('Photo loading was canceled.', 'AbortError')
  }
  function presence(value:number) {
    opacity = value
    if (flight) canvas.style.setProperty('--kf-presence',String(value))
    else canvas.style.removeProperty('--kf-presence')
    layer.style.opacity = String(value)
    ui.presence(value)
  }
  function present(plate?:Plate) {
    if (shown && shown !== plate) {
      if (shown === image) {
        shown.hidden = true
        canvas.before(shown)
      } else release(shown)
    }
    shown = plate
    if (plate) plate.hidden = false
    if (!plate || !flight) {
      layer.remove()
      if (snapshot.parentElement) release(snapshot)
      if (plate) canvas.before(plate)
    }
  }
  // Fade a complete registered comparison as one composite. Independently
  // fading a mask and its background would square the photo contribution on
  // the right. Reuse the decoded plate and copy just the viewport-sized model.
  function fade(plate:Plate | undefined, value:number) {
    present(plate)
    presence(value)
    if (!plate) return
    if (plate.parentElement !== layer) {
      layer.replaceChildren(plate,snapshot)
      canvas.after(layer)
    }
    port.capture = () => {
      port.capture = undefined
      try {
        snapshot.width = canvas.width
        snapshot.height = canvas.height
        const ctx = snapshot.getContext('2d')
        if (!ctx) throw new PhotoError('photo-decode')
        ctx.drawImage(canvas,0,0)
        return true
      } catch {
        settle(false)
        return false
      }
    }
  }
  // The lens is stationary throughout each fade. Only the DOM opacity
  // changes between endpoints, so those animation ticks need no GL draws.
  function advance() {
    raf = 0
    if (!flight) return
    const {start,out,turn,amount} = flight
    const t = Math.max(0,performance.now()-start)
    if (t < out) presence(amount*(1-ease(t/out)))
    else if (t >= out+turn && t < out+turn+fadeMs && shown && shown === image && port.active) {
      presence(arrival(flight,t))
    } else {
      port.render?.()
      return
    }
    raf = requestAnimationFrame(advance)
  }
  function settle(redraw=true) {
    if (!flight) return
    cancelAnimationFrame(raf)
    raf = 0
    flight = undefined
    port.capture = undefined
    root.removeAttribute('data-transition')
    present(port.active ? image : undefined)
    presence(port.active ? 1 : 0)
    if (redraw && !life.signal.aborted) viewer.resize()
  }
  const interrupt = () => settle()
  reduce.addEventListener('change',interrupt,{signal:life.signal})
  document.addEventListener('visibilitychange',interrupt,{signal:life.signal})
  canvas.addEventListener('webglcontextlost',()=>settle(false),{signal:life.signal})
  canvas.addEventListener('pointerdown',interrupt,{signal:life.signal})
  function home() {
    zoom = 1
    panX = panY = 0
  }
  function release(plate:Plate) {
    plate.remove()
    plate.width = plate.height = 0
  }
  function clear(render=true) {
    revision++
    const old = job
    job = undefined
    const active = port.active || !!flight
    settle(false)
    port.active = false
    selected = null
    set = undefined
    error = null
    if (image) release(image)
    image = shown = undefined
    home()
    presence(0)
    root.style.removeProperty('--kf-wipe')
    // Detach the old camera set before calling any host abort listener.
    old?.controller.abort()
    if (!life.signal.aborted) {
      update(render)
      if (active && render) port.render?.()
      if (!render) queueMicrotask(()=>{ if (!set && !job && !viewer.destroyed) update() })
    }
  }
  function commit(collection:Collection, index:number, next:Plate | undefined, flat:boolean) {
    const wasActive = port.active
    const width = canvas.clientWidth, height = canvas.clientHeight
    const animate = (flat || wasActive || flight) && options.transitions !== false &&
      !reduce.matches && !document.hidden && width && height
    // On a second selection depart from the pose and opacity actually on
    // screen. Never snap to a destination the user hasn't reached.
    cancelAnimationFrame(raf)
    raf = 0
    const reverse = flat && shown && shown === next
    // A fitted camera reuses its projection buffer. Going A → B → A before
    // the first fade finishes must not overwrite A's zoomed departure pose.
    flight = animate && last ? {from:{...last,projection:last.projection.slice()},old:shown,amount:opacity,width,height,start:performance.now(),
      out:reverse ? 0 : fadeMs*opacity,turn:reverse ? 0 : turnMs} : undefined
    root.toggleAttribute('data-transition',!!flight)
    if (image && image !== shown && image !== next) release(image)
    image = next
    if (set !== collection || selected !== index) home()
    set = collection
    selected = index
    port.active = flat
    error = null
    job = undefined
    update(false)
    if (!flight) {
      present(flat ? image : undefined)
      presence(flat ? 1 : 0)
    }
    if (flat || wasActive || flight) port.render?.()
    emit()
  }
  async function read(provider:PhotoProvider,pair:Pair,index:number,signal:AbortSignal,max=4096) {
    let input:ModelInput | undefined
    try {
      const result = provider(index,signal)
      input = result instanceof ArrayBuffer || result instanceof Blob ? result : await result
      signal.throwIfAborted()
      // Keep lazy slots cheap. Snapshot a mutable buffer only on selection,
      // before yielding to another decoder or user code.
      if (input instanceof ArrayBuffer) {
        if (input.byteLength > 64*1024**2) throw new PhotoError('photo-limit')
        input = input.slice(0)
      }
    } catch (reason) {
      if (reason instanceof PhotoError) throw new PhotoError(reason.code)
      throw new CalibrationError('source')
    }
    signal.throwIfAborted()
    // A cancelled request queued behind a slow native decode should not
    // keep its source alive until the first bitmap eventually resolves.
    const forget = () => { input = undefined }
    signal.addEventListener('abort',forget,{once:true})
    const decoding = decoded.then(async () => {
      signal.removeEventListener('abort',forget)
      signal.throwIfAborted()
      const bitmap = await decodePhoto(input!,pair.size,signal,max)
      try {
        signal.throwIfAborted()
        const next = document.createElement('canvas')
        next.setAttribute('aria-hidden','true')
        next.width = bitmap.width
        next.height = bitmap.height
        const ctx = next.getContext('2d')
        if (!ctx) throw new PhotoError('photo-decode')
        ctx.drawImage(bitmap,0,0)
        return next
      } finally { bitmap.close() }
    })
    decoded = decoding.then(()=>{},()=>{})
    return decoding
  }
  async function thumbnail(index:number,signal:AbortSignal) {
    if (!set?.thumbs) throw new CalibrationError('unavailable')
    if (selected === index && image) {
      const thumb = document.createElement('canvas')
      const scale = 192/Math.max(image.width,image.height)
      thumb.width = Math.max(1,Math.round(image.width*scale))
      thumb.height = Math.max(1,Math.round(image.height*scale))
      thumb.getContext('2d')!.drawImage(image,0,0,thumb.width,thumb.height)
      return thumb
    }
    const task = read(set.thumbs,set.pairs.get(index)!,index,signal,192)
    return cancellable(task,signal)
  }
  async function show(collection:Collection,index:number,flat:boolean) {
    live()
    const pair = collection.pairs.get(index)
    if (!pair) throw new CalibrationError('selection')
    // Registering a lazy collection in 3D leaves the opening orbit alone.
    // Stop input as soon as the user requests a photo, before awaiting it.
    if (flat || port.active) port.stop?.()
    cancel()
    if (collection === set && selected === index && flat === port.active) {
      error = null
      update()
      return
    }
    const cached = collection === set && index === selected ? image : undefined
    if (cached || !flat) {
      commit(collection,index,cached,flat)
      return
    }
    const controller = new AbortController()
    const {signal} = controller
    job = {photo:index,controller}
    error = null
    update()
    try {
      signal.throwIfAborted()
      const next = await cancellable(read(collection.source,pair,index,signal),signal)
      next.className = 'kf-source'
      signal.throwIfAborted()
      commit(collection,index,next,true)
    } catch (e) {
      signal.throwIfAborted()
      job = undefined
      const reason = error = e instanceof PhotoError || e instanceof CalibrationError ? e : new PhotoError('photo-decode')
      update()
      throw reason
    }
  }
  function move(dx:number,dy:number) {
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) throw new ViewerError('input')
    settle()
    const limit = (v:number) => Math.max(-zoom,Math.min(zoom,v))
    panX = limit(panX+dx)
    panY = limit(panY+dy)
    port.move?.()
    emit()
  }
  Object.defineProperty(viewer,'photoState',{get:state,enumerable:true})
  viewer.setPhotos = async (cameras,source=[],settings={}) => {
    live()
    if (cameras === null) return clear()
    if (!fit) throw new CalibrationError('unavailable')
    const collection = collect(cameras,source,fit,settings)
    if (!collection.photos.length) return clear()
    if (settings.view !== undefined && settings.view !== '2d' && settings.view !== '3d') throw new CalibrationError('view')
    await show(collection,settings.photo ?? collection.photos[0],(settings.view ?? initial) === '2d')
  }
  viewer.clearPhotos = () => { live(); clear() }
  viewer.selectPhoto = async index => {
    live()
    if (!set) throw new CalibrationError('unavailable')
    await show(set,index,true)
  }
  viewer.setView = async view => {
    live()
    if (view !== '2d' && view !== '3d') throw new CalibrationError('view')
    if (!set || selected === null) {
      if (view === '2d') throw new CalibrationError('unavailable')
      cancel()
      update()
      return
    }
    await show(set,selected,view === '2d')
  }
  viewer.setWipe = value => {
    live()
    if (!Number.isFinite(value) || value < 0 || value > 1) throw new CalibrationError('wipe')
    if (wipe === value) return
    wipe = value
    if (port.active || shown) ui.position(value)
    emit()
  }
  viewer.rotate = (x,y) => {
    live()
    settle()
    if (!port.active) free.rotate(x,y)
  }
  viewer.pan = (x,y) => {
    live()
    settle()
    if (port.active) move(x,y)
    else free.pan(x,y)
  }
  viewer.zoom = (ratio,x,y) => {
    live()
    settle()
    if (!port.active) return free.zoom(ratio,x,y)
    if (![ratio,x??0,y??0].every(Number.isFinite) || ratio <= 0) throw new ViewerError('input')
    const next = Math.max(.5,Math.min(8,zoom*ratio)), diff = 1-next/zoom
    zoom = next
    move(((x??0)-panX)*diff,((y??0)-panY)*diff)
  }
  viewer.reset = () => {
    live()
    settle()
    if (!port.active) return free.reset()
    home()
    port.render?.()
    update()
  }
  viewer.destroy = () => {
    if (life.signal.aborted) return
    life.abort()
    clear(false)
    fit = undefined
    port.layout = port.move = port.render = port.stop = port.touch = port.wheel = undefined
    free.destroy()
  }
  ui.update(state(),false)
  ui.presence(0)
  return viewer
}
