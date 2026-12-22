// SPDX-License-Identifier: Apache-2.0
import { ACESFilmicToneMapping, PerspectiveCamera, type WebGLRenderer } from 'three'
import { createEngine } from '../context'
import { constrainedDevice } from '../device'
import { bindInput } from '../input'
import type { Navigation } from '../api'
import type { MediaAppearance, MediaError, MediaInput, MediaLoadOptions, MediaOptions, MediaPoint, MediaState, MediaViewer } from '../media'
import { check, detect, extension, failure, filename, fileSize, imageLimit, isFile, previewCount, read, stills } from './files'
import { gaussian } from './gaussian'
import { material, panorama, type Content } from './scene'
import { decodeSplats } from './splats'
import { bindFlight, MediaView, readCamera } from './camera'

const defaults: MediaAppearance = {
  shape:'sphere', tiling:1, metallic:0, roughness:.5, occlusion:1, environment:1,
  exposure:1, performance:true, background:'#25282c', cameraMode:'orbit', horizonLock:true,
}
const range = (n:number,min:number,max:number) => Number.isFinite(n) && n>=min && n<=max

function validate(source:Partial<MediaAppearance>) {
  check(source && typeof source==='object' && !Array.isArray(source) &&
    Reflect.ownKeys(source).every(key=>Object.hasOwn(defaults,key)),'settings')
  const value = {...defaults,...source}
  check(['sphere','cylinder','box','plane'].includes(value.shape) &&
    range(value.tiling,.1,32) && range(value.metallic,0,1) && range(value.roughness,0,1) &&
    range(value.occlusion,0,4) && range(value.environment,0,8) && range(value.exposure,0,8) &&
    typeof value.performance==='boolean' && typeof value.background==='string' &&
    ['orbit','fly'].includes(value.cameraMode) && typeof value.horizonLock==='boolean' &&
    /^#[a-fA-F0-9]{6}$/.test(value.background),'settings')
  return Object.freeze(value)
}

function asError(error:unknown):MediaError {
  if (error instanceof Error && error.name==='MediaError' && 'code' in error) return error as MediaError
  return failure('decode')
}

async function prepare(input:MediaInput, options:MediaLoadOptions, edge:number,
    signal:AbortSignal, fullSPZ:boolean, refresh:()=>void, direction?:MediaPoint) {
  const {name,format} = options
  check((name===undefined || typeof name==='string') && (format===undefined || typeof format==='string'),'input')
  const budget = {edge,bytes:192*1024**2}
  if (!isFile(input)) {
    check(!direction,'camera')
    return material(input,name,budget,signal)
  }
  const title = name ?? filename(input)
  const hint = format?.replace(/^\./,'').toLowerCase() ?? (extension(filename(input)) || extension(title))
  if ([...stills,'hdr','exr'].includes(hint)) check(fileSize(input)<=imageLimit,'limit')
  const buffer = await read(input,signal)
  const detected = detect(buffer,hint)
  if (['splat','ksplat','sog','spz','ply'].includes(detected)) {
    const data = await decodeSplats(buffer,detected,edge,signal,fullSPZ)
    signal.throwIfAborted()
    return gaussian(data,title || 'Gaussian splats',buffer.byteLength,detected,signal,refresh,direction)
  }
  check(!direction,'camera')
  return panorama(buffer,title || 'Panorama',budget,signal)
}

export function create(canvas:HTMLCanvasElement, options:MediaOptions):MediaViewer {
  check(canvas instanceof HTMLCanvasElement,'input')
  check((options.pixelRatio===undefined || range(options.pixelRatio,.25,3)) &&
    (options.wheel===undefined || options.wheel==='always' || options.wheel==='focus') &&
    (options.onChange===undefined || typeof options.onChange==='function'),'settings')
  let explicit = {...options.appearance}
  let appearance = validate(explicit)
  let orbit = new MediaView()
  let content:Content | undefined
  let pending:AbortController | undefined
  let error:MediaError | null = null
  let destroyed=false, lost=false, shaderError=false, frame=0
  const camera = new PerspectiveCamera(38,1,.005,500)
  const lifetime = new AbortController()
  const onChange = options.onChange
  const oldWidth = canvas.getAttribute('width'), oldHeight = canvas.getAttribute('height')
  const oldStyle = {touchAction:canvas.style.touchAction, width:canvas.style.width, height:canvas.style.height}
  const hadTabIndex = canvas.hasAttribute('tabindex')
  const context = canvas.getContext('webgl2',{alpha:false,antialias:true})
  check(context,'gpu')
  const gl = context
  let renderer:WebGLRenderer
  try { renderer = createEngine(canvas,gl,false) }
  catch { throw failure('gpu') }
  renderer.toneMapping = ACESFilmicToneMapping
  renderer.debug.onShaderError = () => { shaderError=true }
  const edge = renderer.capabilities.maxTextureSize

  function syncCamera() {
    const aspect = (canvas.clientWidth || 1)/(canvas.clientHeight || 1)
    orbit.place(camera,aspect,content?.info.kind==='panorama',!!content?.space && appearance.cameraMode==='fly')
  }
  function state():MediaState {
    const model = content?.info ?? null
    const visible = model && appearance.performance ? Math.min(model.visible,previewCount) : content?.visible
    if (content?.space) syncCamera()
    return Object.freeze({model:model && visible!==undefined && visible!==model.visible ? Object.freeze({...model,visible}) : model,
      camera:content?.space ? orbit.snapshot(camera,content.space) : null,
      loading:!!pending, appearance, error, destroyed})
  }
  function notify() {
    try { onChange?.(state()) } catch (reason) { queueMicrotask(()=>{throw reason}) }
  }
  function available() { check(!destroyed,'disposed'); check(!lost,'lost') }

  function draw(item:Content, style:MediaAppearance, view:MediaView, verify=false) {
    available()
    const w=canvas.clientWidth, h=canvas.clientHeight
    if (!w || !h) return
    const ratio = Math.min(options.pixelRatio ?? Math.min(devicePixelRatio || 1,2),
      4096/Math.max(w,h),Math.sqrt(4*1024**2/(w*h)))
    const width=Math.max(1,Math.round(w*ratio)), height=Math.max(1,Math.round(h*ratio))
    if (canvas.width!==width || canvas.height!==height) {
      renderer.setSize(width,height,false)
      // An unstyled canvas follows its backing size. Avoid a feedback loop at
      // high device pixel ratios without overriding a host's responsive CSS.
      if (canvas.clientWidth===width && w!==width) canvas.style.width=w+'px'
      if (canvas.clientHeight===height && h!==height) canvas.style.height=h+'px'
    }
    view.place(camera,w/h,item.info.kind==='panorama',!!item.space && style.cameraMode==='fly')
    item.prepare?.(camera,width,height)
    renderer.setClearColor(style.background,1)
    renderer.toneMappingExposure=style.exposure
    shaderError=false
    renderer.render(item.scene,camera)
    if (verify) check(!shaderError && gl.getError()===gl.NO_ERROR,'gpu')
  }
  function refresh() {
    if (destroyed || lost || !content || frame) return
    frame = requestAnimationFrame(now=>{
      frame=0
      if (content && !destroyed && !lost) {
        try {
          const moving=flight.advance(now)
          const visible=content.visible
          draw(content,appearance,orbit)
          if (visible!==content.visible) notify()
          if (moving) refresh()
        } catch { flight.clear(); error=failure('gpu'); notify() }
      }
    })
  }
  const nav:Navigation = {
    get camera() { return content && !destroyed && !lost ? orbit : null },
    rotate(yaw,pitch) {
      orbit.rotate(yaw,pitch)
      refresh()
    },
    zoom(ratio) {
      orbit.dolly(ratio,content?.info.kind==='panorama',!!content?.space)
      refresh()
    },
    reset() {
      if (destroyed) return
      cancel()
      flight.clear()
      orbit=new MediaView(orbit.up)
      appearance=validate({...appearance,cameraMode:explicit.cameraMode ?? defaults.cameraMode})
      refresh()
      notify()
    },
    pan() {},
  }
  const {signal} = lifetime
  if (!hadTabIndex) canvas.tabIndex=0
  canvas.style.touchAction='none'
  const cancel = bindInput(canvas,nav,signal,options.wheel!=='always',()=>false,()=>{})
  canvas.addEventListener('blur',cancel,{signal})
  window.addEventListener('blur',cancel,{signal})
  document.addEventListener('visibilitychange',()=>{ if (document.hidden) cancel() },{signal})
  const flight = bindFlight(canvas,signal,()=>!lost && !destroyed && content?.space
    ? {view:orbit, style:appearance} : undefined,refresh,notify)
  const observer = new ResizeObserver(refresh)
  observer.observe(canvas)
  window.addEventListener('resize',refresh,{signal})
  canvas.addEventListener('webglcontextlost',event=>{
    event.preventDefault()
    lost=true
    pending?.abort()
    pending=undefined
    cancel()
    flight.clear()
    content?.suspend?.()
    error=failure('lost')
    notify()
  },{signal})
  canvas.addEventListener('webglcontextrestored',()=>{
    lost=false
    error=null
    refresh()
    notify()
  },{signal})

  return {
    get state() { return state() },
    async load(input, config={}) {
      available()
      check(config && typeof config==='object' &&
        (config.splatQuality===undefined || config.splatQuality==='auto' || config.splatQuality==='full') &&
        (config.signal===undefined || config.signal instanceof AbortSignal),'input')
      const pose=config.camera===undefined ? undefined : readCamera(config.camera)
      pending?.abort()
      const request=pending=new AbortController()
      const stop=()=>request.abort()
      config.signal?.addEventListener('abort',stop,{once:true})
      if (config.signal?.aborted) stop()
      error=null
      notify()
      let next:Content | undefined
      try {
        const memory=(navigator as Navigator & {deviceMemory?:number}).deviceMemory
        const fullSPZ=config.splatQuality==='full' && !constrainedDevice() && (memory===undefined || memory>=8)
        next=await prepare(input,config,edge,request.signal,fullSPZ,refresh,pose?.direction)
        request.signal.throwIfAborted()
        const maps=next.info.maps
        const automatic:Partial<MediaAppearance> = {
          metallic:maps.includes('orm') || maps.includes('metallic') ? 1 : defaults.metallic,
          roughness:maps.includes('orm') || maps.includes('roughness') ? 1 : defaults.roughness,
        }
        const style = validate({...automatic,...explicit,
          ...(pose ? {cameraMode:'fly'} : {}),
          ...(fullSPZ && next.info.format==='spz' ? {performance:false} : {}),
          ...(next.info.previewOnly ? {performance:true} : {})})
        const view=pose && next.space ? MediaView.fly(pose,next.space) : new MediaView()
        next.update(style)
        draw(next,style,view,true)
        const previous=content
        content=next
        next=undefined
        appearance=style
        orbit=view
        cancel()
        flight.clear()
        previous?.dispose()
        return state().model!
      } catch (reason) {
        next?.dispose()
        if (request.signal.aborted) throw new DOMException('Media loading was canceled.','AbortError')
        error=asError(reason)
        refresh()
        throw error
      } finally {
        config.signal?.removeEventListener('abort',stop)
        if (pending===request) { pending=undefined; notify() }
      }
    },
    setAppearance(patch) {
      available()
      validate(patch)
      const next = validate({...appearance,...patch,...(content?.info.previewOnly ? {performance:true} : {})})
      if (content?.space && next.cameraMode!==appearance.cameraMode) {
        cancel()
        syncCamera()
        orbit.switchMode(camera,next.cameraMode==='fly')
      }
      if (next.horizonLock) orbit.roll=0
      if (next.cameraMode!==appearance.cameraMode || next.horizonLock!==appearance.horizonLock) flight.clear()
      explicit={...explicit,...patch}
      appearance=next
      content?.update(appearance)
      refresh()
      notify()
    },
    setCamera(pose) {
      available()
      check(content?.space,'camera')
      const view=MediaView.fly(readCamera(pose,orbit.up),content.space)
      cancel()
      flight.clear()
      orbit=view
      appearance=validate({...appearance,cameraMode:'fly'})
      refresh()
      notify()
    },
    setCameraUp(up) {
      available()
      check(content?.space,'camera')
      syncCamera()
      orbit.setUp(up,camera)
      cancel()
      flight.clear()
      refresh()
      notify()
    },
    setPivot(point) {
      available()
      check(content?.space,'camera')
      syncCamera()
      orbit.pivot(point,content.space,camera)
      refresh()
      notify()
    },
    pickPivot(x,y) {
      available()
      check(content?.space && range(x,0,1) && range(y,0,1),'camera')
      if (!canvas.clientWidth || !canvas.clientHeight) return false
      syncCamera()
      const point=content.space.pick(camera,canvas.clientWidth,canvas.clientHeight,x,y)
      if (!point) return false
      orbit.pivot(point,content.space,camera)
      refresh()
      notify()
      return true
    },
    setRoll(degrees) {
      available()
      check(content?.space && !appearance.horizonLock && range(degrees,-180,180),'camera')
      orbit.roll=degrees
      refresh()
      notify()
    },
    resize:refresh,
    reset:nav.reset,
    destroy() {
      if (destroyed) return
      destroyed=true
      lifetime.abort()
      observer.disconnect()
      cancelAnimationFrame(frame)
      pending?.abort()
      pending=undefined
      content?.dispose()
      content=undefined
      renderer.dispose()
      if (!hadTabIndex) canvas.removeAttribute('tabindex')
      Object.assign(canvas.style,oldStyle)
      for (const [key,value] of [['width',oldWidth],['height',oldHeight]] as const) {
        if (value===null) canvas.removeAttribute(key)
        else canvas.setAttribute(key,value)
      }
      error=null
      notify()
    },
  }
}
