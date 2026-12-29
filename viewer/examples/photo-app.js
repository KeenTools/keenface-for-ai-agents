// SPDX-License-Identifier: Apache-2.0
import { createPhotoViewer, ViewerError } from './photo.js'
import { mediaPanel } from './media-panel.js'
import { formats } from './formats.js'
import { installInspector } from './inspector.js'
import { mountSettings } from './settings.js'
import { sample, unpack } from './orbit.js'

const host = document.querySelector('main')
async function start() {
  let viewer, local = false
  try {
    viewer = createPhotoViewer(host,{openFile:true,settingsPanel:mountSettings, importers:[formats], inspectorPanel:installInspector,
      handleFiles:mediaPanel(host,()=>viewer),showInfo:false,
      view:'2d',wheel:'always',entrance:true})
    // Never let a slow sample supersede a selection from the local picker.
    const input = host.querySelector('input[type=file]')
    input.addEventListener('change',()=>{ if (input.files.length) local=true },{capture:true})
    host.addEventListener('drop',e=>{ if (e.dataTransfer?.files.length) local=true },{capture:true})
    window.addEventListener('pagehide',e=>{ if (!e.persisted) viewer.destroy() })
    const embedded = document.getElementById('shots')
    const {cameras,photos} = JSON.parse(embedded.textContent)
    embedded.remove()
    const bytes = await sample()
    if (local || viewer.destroyed) return
    const model = await viewer.load(bytes,{name:'Orbit 35.glb',view:{yaw:-27,pitch:17}})
    if (local || model!==viewer.model) return
    // The Scene panel can change viewer.center in 2D. Only the free 3D orbit uses it.
    await viewer.setPhotos(cameras,photos.map(s=>new Blob([unpack(s)],{type:'image/png'})))
  } catch (e) {
    if (e.name==='AbortError' || viewer?.destroyed || local) return
    if (!viewer) {
      host.setAttribute('role','alert')
      host.textContent = e instanceof ViewerError ? e.message : 'This browser cannot start the viewer.'
    } else {
      const status = host.querySelector('.kf-status')
      status.hidden = false
      status.textContent = 'Example unavailable. Open local files to continue.'
    }
  }
}
void start()
