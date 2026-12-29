// SPDX-License-Identifier: Apache-2.0
import { createViewer } from './viewer.js'
import { sample } from './orbit.js'

const host = document.querySelector('main')
host.innerHTML = `
  <header class="dc-brand"><b>KeenFace Viewer</b><span>Offline · No uploads</span></header>
  <h1>Device check</h1>
  <div class="dc-layout">
    <section class="dc-preview" aria-label="Model preview">
      <div id="stage"></div>
      <div class="dc-row dc-view">
        <label>Shading<select id="shading" disabled></select></label>
        <label>Pose<select id="pose" disabled></select></label>
      </div>
      <div class="dc-source">
        <div><h2 id="asset">Expression Study</h2><p id="details"></p></div>
        <div class="dc-actions">
          <input type="file" accept=".glb,model/gltf-binary" hidden>
          <button id="open" disabled>Open GLB</button>
          <button id="sample" hidden>Restore sample</button>
        </div>
      </div>
    </section>
    <section class="dc-panel" aria-label="Measurements">
      <div class="dc-row">
        <label>Motion<select id="clip" disabled></select></label>
        <label>Per view<select id="duration" disabled>
          <option value="4000">4 seconds</option><option value="15000">15 seconds</option><option value="30000">30 seconds</option>
        </select></label>
      </div>
      <button id="run" disabled>Run check</button>
      <p role="status" id="status">Preparing the offline sample…</p>
      <table>
        <caption>Rendering by view</caption>
        <thead><tr><th>View</th><th>Motion</th><th>Idle</th><th>Image</th></tr></thead>
        <tbody></tbody>
      </table>
      <p id="health"></p>
      <p class="dc-note">Motion counts rendered frames with a new clip time or camera angle. Idle counts extra draws over 0.5 s. Image checks flag empty or very dark surfaces. Inspect the eyes and mouth visually.</p>
      <button id="save" disabled>Save JSON</button>
      <p class="dc-note">Measurements only. No names, images, browser IDs or model data are attached.</p>
    </section>
  </div>`
const get = id => document.getElementById(id)
const stage = get('stage'), status = get('status'), health = get('health')
const clip = get('clip'), duration = get('duration'), shading = get('shading'), pose = get('pose')
const file = host.querySelector('input'), table = host.querySelector('tbody')
const runButton = get('run'), save = get('save')
const modes = { textured:'Material', solid:'Clay', wireframe:'Wire' }
const poses = { neutral:'Neutral', blink:'Blink', jaw:'Open jaw' }
const failures = {
  hidden:'Stopped when this page left the foreground.',
  resized:'The view changed size. Run again at a steady orientation.',
  canceled:'Check canceled.',
  timeout:'Rendering stalled. Try a smaller model.',
  context:'The graphics context was lost. Reload the model before retrying.',
  graphics:'The renderer reported a graphics error. Try a smaller model.',
  interrupted:'The check was interrupted. Run it again.',
}
let viewer, gl, generated, current, running, report, onDraw
const format = n => n.toLocaleString('en-US')
const round = value => Math.round(value*10)/10
const message = (value,warning=false) => {
  status.textContent = value
  status.classList.toggle('dc-warn',warning)
}

function controls(loading=false) {
  const locked = !current || !!running
  for (const control of [shading,pose,clip,duration]) control.disabled = locked
  for (const button of [file,get('open'),get('sample')]) button.disabled = !!running || loading
  if (!current && !loading && generated) get('sample').hidden = false
  runButton.disabled = !current
  runButton.textContent = running ? 'Stop check' : 'Run check'
  stage.inert = locked
  save.disabled = !report || !!running
}

function clearResults() {
  report = null
  save.disabled = true
  health.textContent = ''
  table.replaceChildren()
  for (const [mode,title] of Object.entries(modes)) {
    const row = table.insertRow()
    row.id = 'dc-'+mode
    row.insertCell().textContent = title
    const available = !current || current.model.modes.includes(mode)
    for (let i=0;i<3;i++) row.insertCell().textContent = available ? '—' : 'N/A'
  }
}

function poseTargets(morphs) {
  const targets = {neutral:[],blink:[],jaw:[]}
  morphs.forEach(({name},index) => {
    const key = name.toLowerCase().replace(/[^a-z]/g,'')
    if (/(?:eye)?blink(?:left|right|l|r)?$/.test(key)) targets.blink.push(index)
    if (/(?:jawopen|openjaw|mouthopen)$/.test(key)) targets.jaw.push(index)
  })
  for (const key of ['blink','jaw']) if (!targets[key].length) delete targets[key]
  return targets
}

function preview(mode, key, front=false) {
  const targets = current.targets[key]
  if (front) { viewer.reset(); viewer.setDirection('front') }
  viewer.restPose()
  viewer.setMode(mode)
  for (const index of targets) viewer.setMorph(index,1)
  shading.value = mode
  pose.value = key
}

async function load(input) {
  if (running) return
  current = null
  clearResults()
  controls(true)
  get('details').textContent = ''
  get('asset').textContent = input ? 'Local GLB' : 'Expression Study'
  get('sample').hidden = !input
  for (const select of [clip,shading,pose]) select.replaceChildren()
  message('Loading model…')
  try {
    if (!input && !generated) {
      // The shared sample helper also supports a development server. Only
      // invoke it with an embedded payload on this offline page.
      if (!document.getElementById('orbit')) throw new Error()
      generated = await sample(true)
    }
    const start = performance.now()
    const model = await viewer.load(input || generated,{format:'glb',name:'Preview.glb'})
    const loadToReadyMs = round(performance.now()-start)
    const targets = poseTargets(viewer.morphs)
    current = {model,targets,local:!!input,loadToReadyMs}
    for (const [id,label] of Object.entries(modes)) if (model.modes.includes(id)) shading.add(new Option(label,id))
    for (const key of Object.keys(targets)) pose.add(new Option(poses[key],key))
    viewer.clips.forEach(({name,duration},i) => {
      if (duration>0) clip.add(new Option((i+1)+' · '+name,i))
    })
    clip.add(new Option('Manual orbit',-1))
    get('details').textContent = [
      model.quality==='full' ? 'Full quality' : 'Compatibility quality',
      format(model.triangles)+' triangles',format(model.textures)+' textures',format(loadToReadyMs)+' ms to load',
      Object.keys(targets).map(key=>poses[key]).join(' / '),
    ].join(' · ')
    message('Keep this page visible and the device steady during the check.')
  } catch {
    message('Could not open this model. Choose a self-contained GLB or restore the sample.',true)
  } finally { controls() }
}

// Only count frames the viewer actually rendered. Read pixels inside its
// callback before the browser discards the drawing buffer, outside timing.
function observe(signal, step, timeout=15000) {
  return new Promise((resolve,reject) => {
    signal.throwIfAborted()
    const finish = (error,result) => {
      clearTimeout(timer)
      signal.removeEventListener('abort',stop)
      onDraw = null
      if (error) reject(error)
      else resolve(result)
    }
    const stop = () => finish(signal.reason)
    const timer = setTimeout(()=>finish(step ? 'timeout' : null),timeout)
    signal.addEventListener('abort',stop,{once:true})
    if (step) onDraw = () => {
      try {
        const value = step()
        if (value!==undefined) finish(null,value)
      } catch { finish('graphics') }
    }
  })
}

function checkGL() {
  if (gl.isContextLost()) throw 'context'
  if (gl.getError()!==gl.NO_ERROR) throw 'graphics'
}

function readImage(probe, wire=false) {
  const {drawingBufferWidth:w,drawingBufferHeight:h} = gl
  if (!w || !h) throw 'graphics'
  if (!probe.bytes || probe.bytes.length<w*h*4) probe.bytes = new Uint8Array(w*h*4)
  const data = probe.bytes
  gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,data)
  checkGL()
  let covered=0, dark=0, sum=0
  for (let p=0;p<w*h*4;p+=4) {
    // The viewer clears to transparent black. Exclude the CSS background
    // and subpixel fringes from the dark-surface estimate.
    if (data[p+3]<32) continue
    const luma = (54*data[p]+183*data[p+1]+19*data[p+2])/256
    covered++
    sum+=luma
    if (luma<16) dark++
  }
  const mean = sum/Math.max(1,covered)
  const result = covered<8 ? 'empty' : !wire && (dark>covered*.85 || mean<16) ? 'dark' : 'visible'
  return {result,coveragePercent:round(100*covered/(w*h)),meanLuma:round(mean)}
}

async function measure(signal,index,ms) {
  const intervals = []
  let start, previous, lastChange, draws=0
  let minWidth=Infinity, minHeight=Infinity, maxWidth=0, maxHeight=0
  if (index>=0) { viewer.setLoop(true); viewer.play(index) }
  else viewer.rotate(-12,0)
  const result = await observe(signal,()=>{
    const now = performance.now()
    const position = index>=0 ? viewer.playback.time : viewer.camera.yaw
    if (start===undefined) start=lastChange=now
    else {
      draws++
      if (position!==previous) {
        intervals.push(now-lastChange)
        lastChange=now
      }
      const {drawingBufferWidth:width,drawingBufferHeight:height} = gl
      minWidth = Math.min(minWidth,width)
      minHeight = Math.min(minHeight,height)
      maxWidth = Math.max(maxWidth,width)
      maxHeight = Math.max(maxHeight,height)
    }
    previous=position
    const elapsed = now-start
    if (elapsed>=ms) {
      intervals.sort((a,b)=>a-b)
      const frames=intervals.length
      return {frames,draws,elapsedMs:round(elapsed),fps:round(1000*frames/elapsed),
        p95FrameMs:frames ? round(intervals[Math.ceil(frames*.95)-1]) : null,
        minWidth,minHeight,maxWidth,maxHeight}
    }
    if (index<0) viewer.rotate(23*Math.sin(elapsed*.0016)-position,0)
  },ms+15000)
  viewer.pause()
  checkGL()
  return result
}

async function idle(signal) {
  await observe(signal,()=>true)
  // Allow the viewer to restore full resolution after adaptive movement.
  await observe(signal,null,350)
  const frames = viewer.frames, start = performance.now()
  await observe(signal,null,500)
  checkGL()
  const {drawingBufferWidth:width,drawingBufferHeight:height} = gl
  return {frames:viewer.frames-frames,elapsedMs:round(performance.now()-start),width,height}
}

function showRow({mode,motion,idle,images}) {
  const cells = get('dc-'+mode).cells
  const flag = Object.entries(images).find(([,image])=>image.result!=='visible')
  cells[1].textContent = motion.fps+' fps'
  const detail = document.createElement('small')
  detail.textContent = motion.frames+' in '+(motion.elapsedMs/1000).toFixed(1)+' s'
  cells[1].append(detail)
  cells[2].textContent = idle.frames
  cells[3].textContent = flag ? poses[flag[0]]+' · '+flag[1].result : 'Visible'
  cells[1].classList.toggle('dc-warn',!motion.frames)
  cells[2].classList.toggle('dc-warn',idle.frames!==0)
  cells[3].classList.toggle('dc-warn',!!flag)
}

function stop(reason) { running?.abort(reason) }
async function run() {
  if (running) { stop('canceled'); return }
  if (!current || document.hidden) return
  clearResults()
  const controller = running = new AbortController()
  const {signal} = controller
  const {model,targets,local} = current
  const index = Number(clip.value), ms = Number(duration.value)
  const probe = {}
  // Construct the report from an allowlist. Never serialize a viewer,
  // user-provided strings, errors, a file, or the readback buffer.
  const data = {
    version:1, source:local ? 'local' : 'generated', quality:model.quality, loadToReadyMs:current.loadToReadyMs,
    triangles:model.triangles, textures:model.textures, uploadedTextures:model.uploadedTextures,
    textureBytes:model.textureBytes, poses:Object.keys(targets), motion:index>=0 ? 'clip' : 'orbit',
    requestedMs:ms, clipIndex:index>=0 ? index : null, clipDurationSeconds:viewer.clips[index]?.duration ?? null,
    webglFault:false, views:[],
  }
  controls()
  try {
    checkGL()
    if (model.modes.includes('baseColor')) {
      message('Checking the base color map…')
      preview('baseColor','neutral',true)
      data.baseColor = await observe(signal,()=>readImage(probe))
    }
    for (const [mode,title] of Object.entries(modes)) {
      if (!model.modes.includes(mode)) continue
      const images = {}
      message(title+' · Checking the front view and supported poses…')
      for (const key of Object.keys(targets)) {
        preview(mode,key,true)
        images[key] = await observe(signal,()=>readImage(probe,mode==='wireframe'))
      }
      preview(mode,'neutral',true)
      await observe(signal,()=>true)
      checkGL()
      message(title+' · Measuring motion…')
      const motion = await measure(signal,index,ms)
      message(title+' · Checking idle frames…')
      preview(mode,'neutral',true)
      const row = {mode,motion,images,idle:await idle(signal)}
      data.views.push(row)
      showRow(row)
    }
    signal.throwIfAborted()
    const review = data.baseColor && data.baseColor.result!=='visible' || table.querySelector('.dc-warn')
    data.complete = true
    report = data
    health.textContent = 'No WebGL faults observed.'+(data.baseColor ? ' Base color map · '+data.baseColor.result+'.' : '')
    message(review ? 'Review the flagged measurements. The front view has been restored.' :
      'Check complete. The model is back in its front view.',!!review)
  } catch (reason) {
    const cause = signal.aborted ? signal.reason : reason
    if (cause==='graphics' || cause==='context' || cause==='timeout') {
      data.complete = false
      data.webglFault = cause!=='timeout'
      data.stopped = cause
      report = data
      health.textContent = 'Incomplete results. Only finished views are listed.'
    } else clearResults()
    message(failures[cause] || failures.interrupted,true)
  } finally {
    probe.bytes = null
    if (!viewer.destroyed && !gl.isContextLost()) {
      try { preview('textured','neutral',true) } catch { current=null }
    }
    if (gl.isContextLost() || viewer.error) current=null
    running = null
    controls()
  }
}

async function start() {
  clearResults()
  try {
    viewer = createViewer(stage,{
      controls:false, fullscreen:false, inertia:false, wheel:'focus',
      onFrame:()=>onDraw?.(),
      onChange:({error,model,destroyed})=>{
        if (destroyed || !current || (!error && model===current.model)) return
        const cause = !error ? 'interrupted' : error.code==='lost' ? 'context' : 'graphics'
        if (running) { stop(cause); return }
        // A restored context can remount the source behind this page's
        // controls. Require a fresh selection and a fresh load measurement.
        current = null
        clearResults()
        controls()
        message(failures[cause],true)
      },
    })
    gl = viewer.canvas.getContext('webgl2')
  } catch {
    message('WebGL 2 is unavailable. Try a browser with hardware acceleration.',true)
    return
  }
  file.onchange = () => {
    const input = file.files[0]
    file.value = ''
    if (input) void load(input)
  }
  get('open').onclick = () => file.click()
  get('sample').onclick = () => load()
  for (const control of [shading,pose]) control.onchange = () => {
    if (current && !running) preview(shading.value,pose.value)
  }
  for (const control of [duration,clip]) control.onchange = () => {
    clearResults()
    message('Motion settings changed. Run again to update the results.')
  }
  runButton.onclick = run
  save.onclick = () => {
    if (!report || running) return
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:'application/json'}))
    link.download = 'keenface-device-check.json'
    link.click()
    setTimeout(()=>URL.revokeObjectURL(link.href),30000)
  }
  document.addEventListener('visibilitychange',()=>{ if (document.hidden) stop('hidden') })
  window.addEventListener('orientationchange',()=>stop('resized'))
  let w=stage.clientWidth, h=stage.clientHeight
  const bounds = new ResizeObserver(()=>{
    if (w!==stage.clientWidth || h!==stage.clientHeight) stop('resized')
    w=stage.clientWidth
    h=stage.clientHeight
  })
  bounds.observe(stage)
  window.addEventListener('pagehide',event=>{
    stop('hidden')
    if (!event.persisted) { bounds.disconnect(); viewer.destroy() }
  })
  await load()
}
void start()
