// SPDX-License-Identifier: Apache-2.0
import { createViewer } from '../../dist/viewer.js'
import { installInspector } from '../../dist/inspector.js'
import { connectPreview } from './bridge.js'
import { pinned } from './transport.js'

// Pin the actual parent bridge when deploying. Neither a query string nor a
// resource URL supplied in a tool result may select the message destination.
const expectedHost = __KF_MCP_HOST__
const host = document.querySelector('main')
let viewer

function clear(failed) {
  viewer?.destroy()
  viewer = undefined
  host.replaceChildren()
  if (failed) {
    const fallback = document.createElement('p')
    fallback.setAttribute('role', 'alert')
    fallback.textContent = 'Preview unavailable. Open the original GLB locally.'
    host.append(fallback)
  }
}

function progress(received,total) {
  host.firstElementChild.textContent = 'Reading model… ' + Math.floor(100*received/total) + '%'
}

function show(model) {
  host.replaceChildren()
  // Keep the chat preview bounded even on a desktop. The build flag removes
  // the optional inspector from the default widget. Tool data cannot enable it.
  viewer = createViewer(host,{
    entrance:true, fullscreen:false, wheel:'focus',
    imageConcurrency:1, maxTextureSize:2048,
    inspectorPanel:__KF_MCP_INSPECTOR__ ? installInspector : undefined,
  })
  return viewer.load(model,{format:'glb'})
}

if (window.parent === window) clear(true)
else connectPreview(pinned(window.parent, expectedHost), show, clear, __KF_MCP_CHUNKS__ ? progress : undefined)
