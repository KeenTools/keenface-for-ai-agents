// SPDX-License-Identifier: Apache-2.0
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { gzipSync, brotliCompressSync } from 'node:zlib'
import { transform } from 'esbuild'
import { bundle } from '../../scripts/bundle.mjs'

const path = file => fileURLToPath(new URL(file, import.meta.url))
const hash = text => "'sha256-" + createHash('sha256').update(text).digest('base64') + "'"

function checkOrigin(value,role) {
  // Only accept a literal origin. Reject paths, credentials, wildcards and
  // spelling changes that would disagree with MessageEvent.origin.
  const url = typeof value === 'string' && URL.canParse(value) && new URL(value)
  if (!url || url.protocol !== 'https:' || url.origin !== value || url.port === '0' ||
      url.hostname.length > 253 || (!url.hostname.startsWith('[') &&
      url.hostname.split('.').some(s=>!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(s)))) {
    throw Error('Expected an exact HTTPS '+role+' origin.')
  }
}

export async function widget({inspector=false,chunks=false,stream=false,hostOrigin='https://host.example',serviceOrigin}={}) {
  if (chunks && stream) throw Error('Choose one preview transport.')
  checkOrigin(hostOrigin,'host')
  if (serviceOrigin!==undefined) {
    if (!stream) throw Error('Only the stream transport connects to a service.')
    checkOrigin(serviceOrigin,'service')
  }
  const service = serviceOrigin ?? '__KF_ORIGIN__'
  const js = (await bundle('mcp',path(stream?'stream.js':'view.js'),'iife',{inspector,chunks,hostOrigin})).replaceAll('\r\n','\n')
  const style = await readFile(path('../../src/viewer.css'),'utf8') +
    (inspector===true ? await readFile(path('../../src/inspector.css'),'utf8') : '') +
    (stream ? await readFile(path('display.css'),'utf8') : '')
  const css = (await transform(style + `
    html,body,main { margin:0; width:100%; height:100%; overflow:hidden }
    body { background:#212121; color:#eee; font:14px/1.5 system-ui }
    main { display:grid; place-items:center; grid-template: minmax(0,1fr) / minmax(0,1fr) }
    main > p { margin:16px; text-align:center }
  `, { loader:'css', minify:true, legalComments:'inline' })).code
  // Hash exactly what the parser sees, including the complete license banner.
  const policy = [
    "default-src 'none'", "base-uri 'none'", "form-action 'none'", stream ? 'connect-src '+service : "connect-src 'none'",
    "object-src 'none'", "frame-src 'none'", 'script-src ' + hash(js), 'style-src ' + hash(css),
  ].join('; ')
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${policy}">
${stream ? '<meta name="viewer-endpoint" content="'+service+'/mcp/viewer">' : ''}
<meta name="referrer" content="no-referrer">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>GLB preview</title><style>${css}</style></head>
<body><main><p role="status">Waiting for a model…</p></main><script>${js}</script></body></html>`
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const {values} = parseArgs({options:{
    inspector:{type:'boolean'}, chunks:{type:'boolean'}, 'host-origin':{type:'string'},
  }})
  const html = await widget({inspector:values.inspector,chunks:values.chunks,hostOrigin:values['host-origin']})
  await mkdir(path('../../dist'), { recursive:true })
  await writeFile(path('../../dist/mcp-view.html'),html)
  console.log('dist/mcp-view.html including viewer, bridge, CSS and notices')
  console.log('bytes',Buffer.byteLength(html),'gzip',gzipSync(html,{level:9}).length,'Brotli',brotliCompressSync(html).length)
}
