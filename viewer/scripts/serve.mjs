// SPDX-License-Identifier: Apache-2.0
// Development only. Serve the built example files on loopback, never the checkout.
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { lightingPresets } from '../model/lighting-presets.mjs'

const port = Number(process.env.PORT || 4173)
const types = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8', json: 'application/json', glb: 'model/gltf-binary' }
const allowed = new Set(['index.html','direct.html','keenface-v2.js','iframe.html','frame.html','app.js','orbit.js','settings.js','settings.css','direct.js',
  'three.js','formats.js','media.js','media-panel.js','inspector.js','inspector.css','parent.js','frame.js','page.css','viewer.css','photo.css','photo.js','core.js','viewer.js','orbit-35.glb','expression-study.glb','KeenFace-Viewer.html','KeenFace-Expressions.html','KeenFace-Match.html','KeenFace-Check.html'])

for (const name of Object.keys(lightingPresets)) allowed.add(name)

const server = createServer(async (req, res) => {
  const path = req.url.split('?')[0]
  const file = path === '/' ? 'index.html' : path.slice(1)
  if (!allowed.has(file) || req.method !== 'GET' ||
      !['127.0.0.1:' + port,'localhost:' + port].includes(req.headers.host)) {
    res.writeHead(404).end()
    return
  }
  try {
    const bytes = await readFile('dist/' + file)
    const connect = file === 'frame.html' ? "'none'" : "'self'"
    const policy = file.startsWith('KeenFace-') ? "frame-ancestors 'none'" :
      "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src data: blob:; base-uri 'none'; " +
      "frame-src 'self'; frame-ancestors 'self'; form-action 'none'; connect-src " + connect
    res.writeHead(200, {
      'Content-Type': types[file.split('.').pop()], 'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': policy,
    })
    res.end(bytes)
  } catch { res.writeHead(404).end() }
})
server.listen(port, '127.0.0.1', () => console.log('Viewer ready at http://127.0.0.1:' + port))
