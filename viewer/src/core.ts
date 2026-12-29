// SPDX-License-Identifier: Apache-2.0
import { defaults, fields, updateLighting } from './lighting'
import { updateWire, wireDefaults, wireStyle } from './wireframe'
import { cameraPort, displayPort, type CameraPort, type Display, type Pose } from './port'
import { Camera } from './camera'
import { check, limits, num, parseGLB, ViewerError } from './gltf'
import { noInspection, type GPUScene } from './gpu'
import { stopped } from './animation'
import { modelError, type ModelImporter } from './api'
import { bindInput } from './input'
import { channels } from './material'
import { Renderer } from './renderer'
import { scene } from './scene'
import { readCenter, snapshot } from './profile'

import type { Core, CoreOptions, ModelInfo, ModelInput, LoadOptions, Mode, WireframeSettings } from './api.js'
export { ViewerError, limits } from './api.js'
export type { Lighting, Light, LightingPatch, Channel, Mode, Orbit, Center, Padding, View, ModelInput, LoadOptions, Profile, Surface, PrimitiveHint, WireReport,
  ModelImporter, Direction, FieldOfView, SourceTopology, RenderQuality, Inspection, InspectionPatch, Clip, Playback, Morph, Part, UVLayout, MapSources, ModelInfo, ViewerState, WireframeSettings, CoreOptions, Core } from './api.js'

function notify<T>(fn: ((data: T) => void) | undefined, data: T) {
  try { fn?.(data) } catch (e) { queueMicrotask(() => { throw e }) }
}

// A host importer can ignore cancellation. Settle the caller promptly and
// consume any late result or rejection without letting it reach the parser.
function importResult(task:Promise<ArrayBuffer>, signal:AbortSignal) {
  return new Promise<ArrayBuffer>((resolve,reject)=>{
    const cancel = () => reject(signal.reason)
    if (signal.aborted) cancel()
    else signal.addEventListener('abort',cancel,{once:true})
    Promise.resolve(task).then(resolve,reject).finally(()=>signal.removeEventListener('abort',cancel))
  })
}

function readBlob(blob: Blob, signal: AbortSignal) {
  return new Promise<ArrayBuffer>((resolve, reject) => {
    signal.throwIfAborted()
    const reader = new FileReader()
    const abort = () => reader.abort()
    signal.addEventListener('abort', abort, { once: true })
    reader.onloadend = () => {
      signal.removeEventListener('abort', abort)
      if (reader.result instanceof ArrayBuffer) resolve(reader.result)
      else reject(new ViewerError('damaged'))
    }
    reader.readAsArrayBuffer(blob)
  })
}

export function createCore(canvas: HTMLCanvasElement, options: CoreOptions = {}): Core {
  const importers = new Map<string,ModelImporter>()
  for (const importer of options.importers ?? []) {
    check(importer && Array.isArray(importer.extensions) && typeof importer.load === 'function','input')
    for (const extension of importer.extensions) {
      check(typeof extension === 'string' && /^[a-z0-9]{1,16}$/.test(extension) && !importers.has(extension),'input')
      importers.set(extension,importer)
    }
  }
  const formats = Object.freeze([...new Set(['glb',...importers.keys()])])
  const port = (options as { [cameraPort]?: CameraPort })[cameraPort]
  const widget = (options as { [displayPort]?: Display })[displayPort]
  const display:Display = widget ?? {settings:wireDefaults}
  function applyWire(patch:Partial<WireframeSettings>) {
    fields(patch,wireDefaults,'settings')
    const next = wireStyle({...display.settings,...patch})
    if (!updateWire(display,next)) return false
    display.settings = Object.freeze(next)
    return true
  }
  if (!widget && options.appearance!==undefined) applyWire(options.appearance)
  const maxDpr = Math.min(3, Math.max(0.5, num(options.pixelRatio ?? 2)))
  let rig = options.lighting === undefined ? defaults : updateLighting(defaults,options.lighting)
  let renderer = new Renderer(canvas, options.imageConcurrency, options.maxTextureSize, options.renderQuality, options.antialias)
  display.prepareTable = texture => renderer.prepareTable(texture)
  const adaptive = options.adaptiveQuality ?? renderer.constrained
  const life = new AbortController()
  let pending: AbortController | undefined
  let gpu: GPUScene | undefined, camera: Camera | undefined
  let restore: { source: ModelInput; settings: LoadOptions } | undefined
  let recovered: ReturnType<GPUScene['snapshot']> | undefined
  let model: ModelInfo | null = null
  let mode: Mode = 'textured'
  let error: ViewerError | null = null
  let lost = false, destroyed = false, frames = 0, raf = 0
  let size = ''
  let lastTick = 0, lastPaint = 0, slow = 0, settleTimer = 0
  let scale = 1
  const inspectChanged = () => canvas.dispatchEvent(new Event('kfinspectchange'))
  const inspect = (change:(scene:GPUScene)=>void) => {
    live()
    check(gpu,'mode')
    change(gpu)
    inspectChanged()
    invalidate()
  }
  const poseClip = (change:(scene:GPUScene)=>void) => inspect(scene=>{
    const playing = scene.rig.state.playing
    change(scene)
    if (!playing || !scene.rig.state.playing) lastTick = 0
    if (scene.inspection.explode) scene.setInspection({explode:0})
  })
  let centerX = 0, centerY = 0
  const reduce = matchMedia('(prefers-reduced-motion: reduce)')
  let arrival: { start:number; fade?:Animation } | undefined
  let glide: { start:number; duration:number; yaw:number; pitch:number; remaining:number } | undefined
  let glideOnly = false
  function coast(yaw:number, pitch:number, duration:number) {
    if (options.inertia === false || reduce.matches || document.hidden || !camera || lost || port?.active) return
    glide = {start:performance.now(),duration,yaw,pitch,remaining:1}
    invalidate(true)
  }
  function settle() {
    glide = undefined
    // Keep an outstanding paint owed to input, resize or a scene change.
    if (raf && glideOnly) {
      cancelAnimationFrame(raf)
      raf = 0
    }
    if (!arrival) return
    arrival.fade?.cancel()
    arrival = undefined
    invalidate()
  }
  const live = () => check(!destroyed, 'disposed')
  const centerChanged = () => widget && canvas.dispatchEvent(new Event('kfcenterchange'))
  const emit = (final = false) => {
    // A synchronous event listener may already have destroyed the viewer.
    if (destroyed && !final) return
    const state = { model, mode, loading: !!pending, error, destroyed }
    notify(options.onChange, state)
  }

  function paint() {
    try { renderFrame(gpu,camera,mode) }
    catch (e) {
      if (!(e instanceof ViewerError)) throw e
      error = e
      emit()
    }
  }

  function renderFrame(gpu:GPUScene|undefined, camera:Camera|undefined, view:Mode,
      mounting?:{ enter:boolean; restoring:boolean; signal:AbortSignal; commit(pose?:Pose):void }) {
    if (raf) cancelAnimationFrame(raf)
    raf = 0
    if (!gpu || !camera || destroyed || lost) return
    const now = performance.now()
    const active = !document.hidden && (!!gpu.rig.state.playing || !!gpu.inspection.turntable && !port?.active)
    // Sample clips by elapsed visible time. Capping the interval would
    // stretch a take on slow devices. Limit only the camera's angular step.
    const delta = active && lastTick ? (now-lastTick)*.001 : 0
    lastTick = active ? now : 0
    // Media query changes can become visible before their change event.
    if (glide && (reduce.matches || document.hidden)) {
      glide = undefined
      if (glideOnly) return
    }
    const w = canvas.clientWidth, h = canvas.clientHeight
    if (!w || !h) {
      settle()
      lastTick = 0
      size = ''
      mounting?.commit()
      return
    }
    if (delta > 0) {
      if (gpu.rig.advance(delta)) inspectChanged()
      if (destroyed || lost) return
      if (!gpu.rig.state.playing && !gpu.inspection.turntable) lastTick = 0
      if (gpu.inspection.turntable && !port?.active) camera.rotate(gpu.inspection.turntable*Math.min(delta,.25),0)
    }
    // Reduce quality only after sustained slow movement. A single settled
    // frame restores the full backing store and the skin diffusion pass.
    const interval = now - lastPaint
    lastPaint = now
    // A long gap between gestures is idle time. During playback a slow GPU
    // can take longer than the settling delay for every frame.
    if (interval > 220 && !delta) slow = 0
    else if (interval > 37) slow++
    else if (interval < 24) slow = Math.max(0,slow-1)
    if (adaptive && slow >= 6 && (active || arrival || glide || interval < 100)) {
      scale = slow >= 14 ? .5 : .75
    }
    if (scale < 1) {
      clearTimeout(settleTimer)
      if (!lastTick) settleTimer = window.setTimeout(() => {
        slow = 0
        scale = 1
        lastPaint = 0
        invalidate()
      },200)
    }
    const budget = renderer.compatibility ? 640_000 : 4_000_000
    const dpr = scale * Math.min(devicePixelRatio || 1, renderer.compatibility ? 1 : maxDpr,
      maxDpr, Math.sqrt(budget / (w*h)), 8192 / Math.max(w,h))
    const width = Math.max(1, Math.round(w*dpr)), height = Math.max(1, Math.round(h*dpr))
    renderer.resize(width,height)
    size = [w, h, devicePixelRatio].join('/')
    const pad = options.padding?.(w, h, camera.profile) ?? (camera.profile === 'portrait'
      ? {top:h*.075, right:w*.1, bottom:h*.225, left:w*.1}
      : {top:h*.08, right:w*.08, bottom:h*.08, left:w*.08})
    if (destroyed || lost || mounting?.signal.aborted) return
    if (glide) {
      // Integrate a cubic ease-out by elapsed time. The total turn is the
      // same at 30, 60 or 120 Hz, even when the GPU misses a frame.
      const left = Math.max(0,1-(performance.now()-glide.start)/glide.duration)**3
      const delta = glide.remaining-left
      const pitch = camera.state.pitch
      camera.rotate(glide.yaw*delta,glide.pitch*delta)
      glide.remaining = left
      if (!left || (!glide.yaw && delta && camera.state.pitch === pitch)) glide = undefined
    }
    // The transient camera offset never writes to the navigation state.
    // An input event or API call can take over on the very first frame.
    const intro = mounting?.enter ? 1 : arrival ? Math.max(0,1-(performance.now()-arrival.start)/700)**3 : 0
    const free = camera.matrices(w,h,pad,intro)
    // Keep an existing registered photograph intact until the incoming
    // scene has a valid first frame. A replacement starts in orbit mode.
    const pose = mounting && !mounting.restoring ? free : port?.frame(w,h,free) ?? free
    let bounds
    const drawingWire = view === 'wireframe' || gpu.inspection.wireOverlay
    try { bounds = renderer.draw(gpu,view,pose,rig,display,scale <= .5,!!mounting) }
    catch (e) {
      if (mounting || !drawingWire || !(e instanceof ViewerError) || e.code !== 'memory') throw e
      if (mode === 'wireframe') mode = 'solid'
      error = e
      inspectChanged()
      invalidate()
      emit()
      return
    }
    mounting?.commit(pose)
    if (destroyed || lost || mounting?.signal.aborted) return
    if (port?.capture) {
      // If the optional surface failed, finish in this same paint. A
      // deferred redraw would expose an old pose over the new photograph.
      if (!port.capture()) { paint(); return }
      // Photo wire is dark and transparent. The unobstructed model behind
      // it needs the regular 3D strokes, at exactly the same camera pose.
      if (view === 'wireframe') renderer.draw(gpu,view,{...pose,overlay:false},rig,display)
    }
    // Pointer anchors are relative to the canvas. Recover the unpanned fit
    // center, including the portrait lift or asymmetric host padding.
    centerX = bounds.x / w - .5 - camera.state.panX
    centerY = bounds.y / h - .5 - camera.state.panY
    if (intro) invalidate()
    else arrival = undefined
    if (glide) invalidate(true)
    if (!document.hidden && (gpu.rig.state.playing || gpu.inspection.turntable && !port?.active)) invalidate()
    frames++
    if (options.onFrame) {
      const pivot = pose === free && !port?.active && camera.project(free,w,h)
      notify(options.onFrame, pivot ? {...bounds,pivot} : bounds)
    }
  }

  if (port) {
    port.render = () => { settle(); paint() }
    port.move = invalidate
    port.stop = stop
  }

  function invalidate(extra=false) {
    if (!extra) glideOnly = false
    if (!raf && !destroyed && !lost && gpu) {
      glideOnly = extra
      raf = requestAnimationFrame(paint)
    }
  }

  async function load(input: ModelInput, settings: LoadOptions = {}, restoring=false): Promise<ModelInfo> {
    live()
    check(!lost, 'lost')
    stop()
    // An importer's synchronous abort listener can start a newer load or
    // destroy the viewer. Publish this job first so either action cancels it.
    const prior = pending
    const job = pending = new AbortController()
    const { signal } = job
    prior?.abort()
    signal.throwIfAborted()
    error = null
    emit()
    let staged: GPUScene | undefined
    try {
      signal.throwIfAborted()
      check(input instanceof ArrayBuffer || input instanceof Blob, 'input')
      settings = snapshot(settings)
      const length = input instanceof Blob ? input.size : input.byteLength
      check(length <= limits.file, 'limit')
      // Take one synchronous snapshot of a caller-owned buffer. Blobs are
      // already immutable. Yield before parsing so a newer call can supersede it.
      const source = input instanceof Blob ? input : input.slice(0)
      const name = settings.name ?? (input instanceof File ? input.name : 'Model.' + (settings.format ?? 'glb'))
      const suffix = /\.([a-z0-9]{1,16})$/i.exec(input instanceof File ? input.name : name)?.[1]?.toLowerCase()
      const format = settings.format?.toLowerCase() ?? (suffix && importers.has(suffix) ? suffix : 'glb')
      const files = settings.files ?? []
      check(files.reduce((sum,f) => sum + (f === input ? 0 : f.size),length) <= limits.file,'limit')
      const convert = async () => {
        const importer = importers.get(format)
        check(importer,'format')
        const bytes = await importResult(importer.load(source,{name,format,files,signal}),signal)
        signal.throwIfAborted()
        return parseGLB(bytes)
      }
      let file
      if (format === 'glb') {
        const bytes = await (source instanceof Blob ? readBlob(source, signal) : source)
        signal.throwIfAborted()
        try { file = parseGLB(bytes) } catch (e) {
          if (!(e instanceof ViewerError) || !importers.has(format) || !['external','codec'].includes(e.code)) throw e
          file = await convert()
        }
      } else file = await convert()
      signal.throwIfAborted()
      let parsed = scene(file,settings)
      try {
        staged = await renderer.prepare(file,parsed,signal)
      } catch (e) {
        signal.throwIfAborted()
        // Some WebKit builds have no AVIF decoder. An optional glTF
        // texture extension can carry a second, standard image source.
        if (!(e instanceof ViewerError) || e.code !== 'avif' ||
            file.json.extensionsRequired?.includes('EXT_texture_avif')) throw e
        let changed = false
        for (const texture of file.json.textures ?? []) {
          if (texture.extensions?.EXT_texture_avif &&
              (texture.source !== undefined || texture.extensions.EXT_texture_webp)) {
            delete texture.extensions.EXT_texture_avif
            changed = true
          }
        }
        if (!changed) throw e
        file.warnings.push('Using fallback images because an AVIF texture could not be decoded.')
        parsed = scene(file,settings)
        staged = await renderer.prepare(file,parsed,signal)
      }
      signal.throwIfAborted()
      // The camera owns no geometry. Reuse its exact live orbit and anchor on recovery.
      const next = restoring && camera ? camera : new Camera(parsed, settings.view, settings.center)
      const partial = channels.filter(([key, , i]) => parsed.modes.includes(key) &&
        parsed.draws.some(({ material }) => !material.slots[i] ||
          (key === 'metallic' && material.surface[0] <= 0))).map(([key]) => key)
      const sources = new Set(parsed.draws.filter(d => d.material.slots[3]).map(d => d.specularRed))
      const info:ModelInfo = Object.freeze({
        profile: parsed.profile, sourceTopology:parsed.sourceTopology,
        quality:renderer.compatibility ? 'compatibility' : 'full',
        specularChannel: sources.size > 1 ? 'mixed' : sources.has(true) ? 'red' : 'alpha',
        name, format,
        bytes: length, vertices: parsed.vertices, triangles: parsed.triangles,
        textures: staged.textures, pixels: staged.pixels, modes: Object.freeze(parsed.modes),
        uploadedTextures:staged.uploadedTextures, uploadedPixels:staged.uploadedPixels, textureBytes:staged.textureBytes,
        partial: Object.freeze(partial), warnings: Object.freeze(parsed.warnings),
      })
      if (restoring && recovered) {
        staged.rig.restore(recovered.pose)
        recovered.visible.forEach((visible,index) => staged!.setPartVisible(index,visible))
        staged.setInspection(recovered.view)
      }
      stop()
      // Factors, vertex colors and emissive materials work without a base map.
      const view = restoring && info.modes.includes(mode) ? mode : 'textured'
      lastTick = lastPaint = slow = 0
      scale = 1
      clearTimeout(settleTimer)
      const enter = !!options.entrance && !reduce.matches && !document.hidden && info.profile === 'portrait' &&
        !Object.keys(settings.view ?? {}).length && !restoring
      renderFrame(staged,next,view,{enter,restoring,signal,commit(pose) {
        signal.throwIfAborted()
        const previous = gpu
        recovered = undefined
        gpu = staged
        staged = undefined
        camera = next
        model = info
        mode = view
        restore = { source, settings: { ...settings, name:info.name } }
        previous?.dispose()
        if (enter && pose) {
          arrival = {start:performance.now(),fade:canvas.animate?.([{opacity:0},{opacity:1}],{
            duration:450,easing:'cubic-bezier(.333,1,.667,1)',
          })}
        }
        port?.mounted(parsed,restoring,pose)
        if (!signal.aborted) centerChanged()
        if (!signal.aborted) inspectChanged()
      }})
      if (!signal.aborted && options.mapPreviews && gpu && model === info) {
        const maps = renderer.previews(gpu)
        notify(({tiles,sources}) => options.mapPreviews?.(info,tiles,sources), maps)
      }
      signal.throwIfAborted()
      return info
    } catch (e) {
      staged?.dispose()
      signal.throwIfAborted()
      if (staged) invalidate()
      error = modelError(e)
      throw error
    } finally {
      if (pending === job) {
        pending = undefined
        emit()
      }
    }
  }

  const viewer: Core = {
    canvas, formats, load:(input,settings) => load(input,settings),
    get clips() { return gpu?.rig.clips ?? [] },
    get canPlayAll() { return gpu?.rig.canPlayAll ?? false },
    get playback() { return gpu ? Object.freeze({...gpu.rig.state}) : stopped },
    get morphs() { return gpu?.rig.morphs ?? [] },
    get parts() { return gpu?.parts ?? [] },
    get inspection() { return gpu?.inspection ?? noInspection },
    setClip(index) { poseClip(s => s.rig.setClip(index)) },
    play(index) { poseClip(s => s.rig.play(index)) },
    playAll() { poseClip(s => s.rig.playAll()) },
    pause() { inspect(s => { s.rig.pause(); lastTick = 0 }) },
    seek(time) { poseClip(s => s.rig.seek(time)) },
    setSpeed(speed) { inspect(s => s.rig.setSpeed(speed)) },
    setLoop(loop) { inspect(s => s.rig.setLoop(loop)) },
    restPose() { inspect(s => s.rig.restPose()) },
    setMorph(index,value) { inspect(s => s.rig.setMorph(index,value)) },
    resetMorphs() { inspect(s => s.rig.resetMorphs()) },
    setPartVisible(index,visible) { inspect(s => s.setPartVisible(index,visible)) },
    setInspection(patch) {
      inspect(s => {
        s.setInspection(patch)
        if (patch.explode && s.rig.state.playing) {
          s.rig.pause()
          lastTick = 0
        }
      })
    },
    getUV(index,uvSet,preview,channel) { live(); return gpu?.getUV(index,uvSet,preview,channel) ?? null },
    get fov() { return camera?.fov ?? 'auto' },
    setDirection(direction) {
      live()
      check(camera,'mode')
      camera.setDirection(direction)
      stop()
      invalidate()
    },
    setFOV(fov) {
      live()
      check(camera,'mode')
      if (camera.fov === fov) return
      camera.setFOV(fov)
      stop()
      invalidate()
      inspectChanged()
    },
    get settings() { return display.settings },
    setSettings(patch) {
      live()
      if (applyWire(patch) && (mode==='wireframe' || gpu?.inspection.wireOverlay)) invalidate()
    },
    resetSettings() { viewer.setSettings(wireDefaults) },
    get lighting() { return rig },
    setLighting(patch) {
      live()
      const next = updateLighting(rig,patch)
      if (next === rig) return
      settle()
      rig = next
      if (mode === 'textured') invalidate()
    },
    resetLighting() { viewer.setLighting(defaults) },
    get wireframe() { return gpu?.wire ?? null },
    get camera() { return camera ? { ...camera.state } : null },
    get center() { return camera?.center ?? 'auto' },
    get centerPoint() { return camera?.centerPoint ?? null },
    setCenter(value) {
      live()
      const center = readCenter(value)
      check(camera, 'mode')
      if (!camera.setCenter(center)) return
      if (!port?.active) { stop(); invalidate() }
      centerChanged()
    },
    get model() { return model },
    get frames() { return frames },
    get mode() { return mode },
    get loading() { return !!pending },
    get error() { return error },
    get destroyed() { return destroyed },
    setMode(value: Mode) {
      live()
      check(model?.modes.includes(value), 'mode')
      settle()
      if (mode === value) return
      if (value === 'wireframe') {
        try { gpu?.prepareWire() } catch {
          mode = 'solid'
          error = new ViewerError('memory')
          inspectChanged()
          invalidate()
          emit()
          return
        }
      }
      mode = value
      inspectChanged()
      invalidate()
      emit()
    },
    rotate(x, y) { live(); settle(); camera?.rotate(x, y); invalidate() },
    pan(x, y) { live(); settle(); camera?.pan(x, y); invalidate() },
    zoom(ratio, x = centerX, y = centerY) {
      live()
      settle()
      camera?.zoom(ratio, x-centerX, y-centerY)
      invalidate()
    },
    reset() { live(); stop(); camera?.reset(); invalidate(); inspectChanged() },
    resize() { live(); invalidate() },
    destroy() {
      if (destroyed) return
      destroyed = true
      clearTimeout(settleTimer)
      settle()
      pending?.abort()
      pending = undefined
      life.abort()
      observer.disconnect()
      if (raf) cancelAnimationFrame(raf)
      gpu?.dispose()
      display.prepareTable = undefined
      renderer.dispose(!!options.releaseContextOnDestroy)
      gpu = camera = restore = recovered = undefined
      model = error = null
      emit(true)
    },
  }
  const { signal } = life
  const interactive = options.interactive !== false
  const cancelInput = interactive ? bindInput(canvas, viewer, signal, options.wheel === 'focus',
    () => model?.profile === 'portrait',coast,port) : undefined
  function stop() {
    cancelInput?.()
    settle()
  }
  if (interactive) {
    canvas.addEventListener('pointerdown',settle,{signal})
    window.addEventListener('blur',stop,{signal})
  }
  if (interactive || options.entrance) {
    reduce.addEventListener('change',stop,{signal})
  }
  document.addEventListener('visibilitychange',()=>{
    stop()
    lastTick = 0
    if (!document.hidden && (gpu?.rig.state.playing || gpu?.inspection.turntable)) invalidate()
  },{signal})
  const resized = () => {
    if (size !== [canvas.clientWidth, canvas.clientHeight, devicePixelRatio].join('/')) invalidate()
  }
  const observer = new ResizeObserver(resized)
  observer.observe(canvas)
  window.addEventListener('resize', resized, { signal })
  canvas.addEventListener('webglcontextlost', event => {
    event.preventDefault()
    lost = true
    lastTick = 0
    stop()
    pending?.abort()
    if (destroyed) return
    pending = undefined
    if (gpu) recovered = gpu.snapshot()
    gpu?.dispose()
    gpu = undefined
    renderer.dispose()
    error = new ViewerError('lost')
    emit()
  }, { signal })
  canvas.addEventListener('webglcontextrestored', async () => {
    lost = false
    try {
      renderer = new Renderer(canvas, options.imageConcurrency, options.maxTextureSize, options.renderQuality, options.antialias)
      error = null
      if (restore) await load(restore.source, restore.settings,true)
      else emit()
    } catch (e) {
      if (!destroyed && !error && e instanceof ViewerError) {
        error = e
        emit()
      }
    }
  }, { signal })
  return viewer
}
