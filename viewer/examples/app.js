// SPDX-License-Identifier: Apache-2.0
import { createViewer, ViewerError } from './viewer.js'
import { sample } from './orbit.js'
import { mediaPanel } from './media-panel.js'
import { formats } from './formats.js'
import { installInspector } from './inspector.js'
import { mountSettings } from './settings.js'

const host = document.querySelector('main')

async function start() {
  let viewer, demo
  try {
    viewer = createViewer(host, {
      openFile: true, settingsPanel:mountSettings, importers:[formats], inspectorPanel:installInspector,
      handleFiles:mediaPanel(host,()=>viewer), entrance:true, wheel: 'always',
      onChange({ model }) {
        if (model && model !== demo) host.querySelector('.kfv').removeAttribute('data-example')
      },
    })
    window.addEventListener('pagehide', event => {
      if (event.persisted) return
      viewer.destroy()
    })
    const packed = document.querySelector('#orbit')
    const study = packed ? packed.hasAttribute('data-expressions') :
      location.protocol !== 'file:' && new URLSearchParams(location.search).get('demo') === 'expressions'
    const bytes = await sample(study)
    if (viewer.model || viewer.loading || viewer.error || viewer.destroyed) return
    demo = await viewer.load(bytes, study ? {name:'Expression study.glb'} :
      { name: 'Orbit 35.glb', view: { yaw: -27, pitch: 17 } })
    if (viewer.model === demo) host.querySelector('.kfv').setAttribute('data-example', '')
  } catch (error) {
    if (!viewer) {
      host.setAttribute('role', 'alert')
      host.textContent = error instanceof ViewerError ? error.message : 'This browser cannot start the viewer.'
    } else if (!viewer.destroyed && !viewer.model && !viewer.loading && !viewer.error && error.name !== 'AbortError') {
      host.querySelector('[role=status]').textContent = 'Demo unavailable. Open a local model to continue.'
    }
  }
}
void start()
