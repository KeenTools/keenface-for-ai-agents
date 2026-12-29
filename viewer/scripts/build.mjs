// SPDX-License-Identifier: Apache-2.0
import { transform } from 'esbuild'
import { bundle } from './bundle.mjs'
import { audit } from './licenses.mjs'
import { checkSources, checkDirectory, checkDist, embedManifest, entries, styles, declarations, examples, outputs } from './provenance.mjs'
import { widget } from '../examples/mcp-apps/build.mjs'
import { lightingPresets } from '../model/lighting-presets.mjs'
import { createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { mkdir, mkdtemp, readFile, writeFile, copyFile, unlink, rmdir } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { tmpdir } from 'node:os'
import ts from 'typescript'
import { orbit35 } from '../model/orbit.mjs'
import { expressionStudy } from '../model/expression.mjs'
import { sampleShots } from '../model/shots.mjs'

await checkSources()
await audit()
await mkdir('dist',{recursive:true})
await checkDirectory('dist',false)
const output = await mkdtemp(join(tmpdir(),'glb-build-'))
try {
  await build()
  await checkDirectory('dist',false)
  for (const file of outputs) await copyFile(join(output,file),join('dist',file))
} finally {
  for (const file of outputs) await unlink(join(output,file)).catch(e=>{ if (e.code!=='ENOENT') throw e })
  await rmdir(output)
}
if (process.argv.includes('--offline')) {
  await mkdir('demo', { recursive: true })
  for (const file of ['KeenFace-Viewer.html','KeenFace-Match.html']) await copyFile(join('dist',file),join('demo',file))
}
console.log('Built and verified viewer modules, examples, widget and standalone pages in dist/.')

async function build() {
  for (const path of ['LICENSE','THIRD_PARTY_NOTICES']) await copyFile(path,output + '/' + path)
  await writeFile(join(output,'package.json'),JSON.stringify(await embedManifest(),null,2)+'\n')
  await copyFile('docs/package.md',join(output,'README.md'))
  for (const [file,text] of Object.entries(lightingPresets)) await writeFile(join(output,file),text)
  const bindings = new Set()
  for (const entry of entries) {
    const script = await bundle(entry, 'src/' + entry + '.ts', 'esm', {bindings})
    await writeFile(output + '/' + entry + '.js', script)
  }
  await writeFile(output + '/three.js',await bundle('three',null,'esm',{bindings}))
  const style = async path => (await transform(await readFile(path,'utf8'),
    { loader:'css', minify:true, legalComments:'inline' })).code
  for (const file of styles) await writeFile(output+'/'+file,await style('src/'+file))
  const model = orbit35()
  const expression = expressionStudy()
  await writeFile(output + '/orbit-35.glb', model)
  await writeFile(output + '/expression-study.glb', expression)
  // Emit only the declarations reachable by consumers of the public entry points.
  const config = ts.getParsedCommandLineOfConfigFile('tsconfig.json', {
    declaration: true, emitDeclarationOnly: true, noEmit: false, outDir:output,
  }, { ...ts.sys, onUnRecoverableConfigFileDiagnostic: d => { throw Error(d.messageText) } })
  const program = ts.createProgram(config.fileNames,config.options)
  const messages = ts.getPreEmitDiagnostics(program)
  const emitted = program.emit(undefined, (name, contents) => {
    if (declarations.includes(relative(output,name))) ts.sys.writeFile(name, '// SPDX-License-Identifier: Apache-2.0\n' + contents.replace(/^\/\/ SPDX-License-Identifier:[^\n]*\n/,''))
  })
  if (messages.length || emitted.diagnostics.length) {
    throw Error(ts.formatDiagnostics([...messages,...emitted.diagnostics], {
      getCurrentDirectory:process.cwd, getNewLine:()=>'\n', getCanonicalFileName:n=>n,
    }))
  }
  for (const file of examples) {
    await copyFile('examples/' + file, output + '/' + file)
  }

  const css = await style('examples/page.css') + await readFile(output + '/viewer.css','utf8') +
    await readFile(output + '/settings.css','utf8') + await readFile(output + '/inspector.css','utf8')
  const hash = text => "'sha256-" + createHash('sha256').update(text).digest('base64') + "'"
  // Only the embedded samples are differenced. Keep both served GLBs intact.
  function pack(bytes) {
    const delta = Buffer.from(bytes)
    for (let i=delta.length-1;i>=8;i--) delta[i]-=delta[i-8]
    const packed = gzipSync(delta,{level:9})
    // RFC 1952 uses 255 for an unspecified OS. Keep checked-in demos
    // identical when the same sample is built on different platforms.
    packed[9] = 255
    return packed.toString('base64')
  }
  const encoded = pack(model)
  const template = (await readFile('examples/index.html','utf8')).replaceAll('\r\n','\n')
  function standalone(js,style,{extra='',study=false}={}) {
    const policy = [
      "default-src 'none'", "base-uri 'none'", "form-action 'none'", "connect-src 'none'",
      "img-src data: blob:", 'script-src ' + hash(js) + " 'wasm-unsafe-eval'", 'style-src ' + hash(style),
    ].join('; ')
    return template
      .replace('<meta name="referrer"', '<meta http-equiv="Content-Security-Policy" content="' + policy + '">\n  <meta name="referrer"')
      .replace(/(?:  <link rel="stylesheet"[^\n]+\n)+/, () => '  <style>' + style + '</style>\n')
      .replace('  <script type="module" src="./app.js"></script>', () =>
        '  <script type="application/octet-stream" ' + (study?'data-expressions ':'') +
        'data-encoding="delta8-gzip" id="orbit">' + (study ? pack(expression) : encoded) + '</script>\n  ' + extra + '<script>' + js + '</script>')
  }
  const viewer = await bundle('standalone','examples/app.js')
  const html = standalone(viewer,css)
  const portrait = standalone(viewer,css,{study:true})
    .replace('<title>KeenFace Viewer</title>', '<title>KeenFace Viewer · Expression Study</title>')
  const field = standalone(await bundle('viewer','examples/device-check.js'),
    await readFile(output+'/viewer.css','utf8') + await style('examples/device-check.css'),{study:true})
    .replace('<title>KeenFace Viewer</title>', '<title>KeenFace Viewer · Device check</title>')
  const shots = sampleShots(model)
  const data = JSON.stringify({cameras:shots.cameras,photos:shots.photos.map(p=>p.toString('base64'))})
  const match = standalone(await bundle('standalone','examples/photo-app.js'),css + await readFile(output+'/photo.css','utf8'),
    {extra:'<script type="application/json" id="shots">'+data+'</script>\n  '})
    .replace('<title>KeenFace Viewer</title>', '<title>KeenFace Viewer · Photo match</title>')
  await writeFile(output + '/KeenFace-Viewer.html',html)
  await writeFile(output + '/KeenFace-Expressions.html',portrait)
  await writeFile(output + '/KeenFace-Match.html',match)
  await writeFile(output + '/KeenFace-Check.html',field)
  await writeFile(output + '/mcp-view.html',await widget())
  await checkDist(false,shots,output)
}
