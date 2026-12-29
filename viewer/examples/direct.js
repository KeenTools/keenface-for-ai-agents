// SPDX-License-Identifier: Apache-2.0
import { createViewer } from './viewer.js'

const mount = document.querySelector('main')
let viewer
try {
  viewer = createViewer(mount,{entrance:true})
  // Optional after mounting: viewer.setLighting({ fill: { intensity: 24 } })
  // Restore the opening light rig with viewer.resetLighting().
  // Fetch a fixed, local sample. For an API result, use the bytes already in hand.
  const response = await fetch('./orbit-35.glb', { credentials: 'omit', referrerPolicy: 'no-referrer' })
  if (!response.ok) throw new Error()
  await viewer.load(await response.arrayBuffer(), { center: 'auto', view: { yaw: -27, pitch: 17 } })
  // Change the 3D orbit live with viewer.setCenter('origin') or viewer.setCenter([0, 0.1, 0]).
  // viewer.centerPoint gives the resolved pivot in this GLB's world units.
} catch {
  if (!viewer || !viewer.error) {
    viewer?.destroy()
    mount.setAttribute('role', 'alert')
    mount.textContent = 'The preview is unavailable. Check WebGL 2 and the sample file.'
  }
}
window.addEventListener('pagehide', event => {
  if (!event.persisted) viewer?.destroy()
})
