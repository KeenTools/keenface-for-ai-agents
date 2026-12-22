// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { lstat, readFile, readdir } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync, inflateSync } from 'node:zlib'
import { sampleShots } from '../model/shots.mjs'
import { lightingPresets } from '../model/lighting-presets.mjs'
import { pngChunk } from '../model/pack.mjs'
import { audit, notices } from './licenses.mjs'

const root = fileURLToPath(new URL('..',import.meta.url))
const read = file => readFile(resolve(root,file),'utf8')
const spdx = 'SPDX-License-Identifier: Apache-2.0'
export const entries = ['core','viewer','photo','settings','formats','inspector','media']
export const styles = ['viewer.css','photo.css','settings.css','inspector.css']
export const declarations = [...entries,'api','calibration','photo-decode','styles'].map(n=>n+'.d.ts')
export const examples = ['app.js','media-panel.js','orbit.js','index.html','page.css','direct.html','direct.js',
  'iframe.html','frame.html','frame.js','parent.js','keenface-v2.js']
export const outputs = ['three.js',...entries.map(n=>n+'.js'),...styles,...declarations,...examples,
  'package.json','README.md',...Object.keys(lightingPresets),
  'LICENSE','THIRD_PARTY_NOTICES','orbit-35.glb','expression-study.glb','KeenFace-Viewer.html','KeenFace-Expressions.html','KeenFace-Match.html','KeenFace-Check.html','mcp-view.html']

// Consumer modules already contain the reviewed runtime. Installing the local
// tarball needs no dependency downloads, install hooks, test host or samples.
export async function embedManifest() {
  const {name,version,license,description} = JSON.parse(await read('package.json'))
  const entry = name => ({types:'./'+name+'.d.ts',import:'./'+name+'.js'})
  return {
    name, version, private:true, license, description, type:'module',
    main:'./viewer.js', types:'./viewer.d.ts',
    exports:{
      '.':entry('viewer'),
      ...Object.fromEntries(entries.map(n=>['./'+n,entry(n)])),
      ...Object.fromEntries(styles.map(n=>['./'+n,{types:'./styles.d.ts',default:'./'+n}])),
    },
    files:['LICENSE','THIRD_PARTY_NOTICES','README.md','three.js',...entries.map(n=>n+'.js'),...styles,...declarations],
  }
}

// Never erase unrelated content or follow a pre-existing link out of dist.
export async function checkDirectory(dir, complete=true) {
  assert.ok((await lstat(dir)).isDirectory(),'Expected an ordinary output directory')
  const found = await readdir(dir,{withFileTypes:true})
  for (const f of found) {
    assert.ok(outputs.includes(f.name) && f.isFile() && (await lstat(join(dir,f.name))).nlink===1,
      'Unexpected build output. Preserve this directory and rebuild in an empty dist: '+f.name)
  }
  if (complete) assert.equal(found.length,outputs.length,'Incomplete distribution')
}

async function source(file) {
  const body = await read(file)
  assert.ok(body.slice(0,160).includes(spdx), 'Missing Apache-2.0 header in '+file)
  if (file.endsWith('.css')) assert.doesNotMatch(body,/@import|@font-face|url\s*\(/i)
  if (file.endsWith('.glsl')) assert.doesNotMatch(body,/#include/)
  return body
}

async function walk(dir) {
  for (const item of await readdir(join(root,dir),{withFileTypes:true})) {
    const file = dir+'/'+item.name
    if (file === 'examples/mcp-apps/node_modules') continue
    if (item.isDirectory()) { await walk(file); continue }
    assert.ok(item.isFile(),'Review symlink in '+file)
    if (file === 'docs/reference.json') {
      assert.equal(JSON.parse(await read(file)).license,'Apache-2.0')
      continue
    }
    if (item.name === '.DS_Store' || item.name === 'Thumbs.db') continue
    if (['examples/mcp-apps/TEST_HOST_NOTICES','examples/mcp-apps/package-lock.json',
      'examples/mcp-apps/package.json','tests/khronos.sha256'].includes(file) || file.endsWith('.md')) continue
    assert.match(file,/\.(?:m?js|ts|css|glsl|html)$/,'Review added input or media file '+file)
    await source(file)
  }
}

async function checkSkill(directory) {
  const skill = 'keenface-viewer'
  const required = new Set([
    'SKILL.md', 'LICENSE.txt', 'agents/openai.yaml', 'references/viewer-api.md',
    'references/keenface-v2.md', 'references/hosts.md',
  ])
  const locate = name => join(root,directory,skill,name)
  assert.ok((await lstat(join(root,directory))).isDirectory(),'Expected a regular skills directory')
  async function checkFiles(prefix='') {
    const dir = locate(prefix)
    assert.ok((await lstat(dir)).isDirectory(),'Expected a regular skill directory')
    for (const entry of await readdir(dir,{withFileTypes:true})) {
      const file = prefix + entry.name
      if (entry.isDirectory() && ['agents','references'].includes(file)) {
        await checkFiles(file+'/')
        continue
      }
      assert.ok(entry.isFile(),'Review skill link or directory '+file)
      if (entry.name==='.DS_Store' || entry.name==='Thumbs.db') continue
      assert.ok(required.delete(file),'Review skill file '+file)
      if (file.startsWith('references/')) await source(locate(file))
    }
  }
  await checkFiles()
  assert.equal(required.size,0,'Incomplete skill')
  const md = (await read(locate('SKILL.md'))).replaceAll('\r\n','\n')
  assert.match(md,/^---\nname: keenface-viewer\ndescription: .+\nlicense: Apache-2\.0\n---\n/)
  assert.match(await read(locate('agents/openai.yaml')),/display_name: "KeenFace Viewer"/)
  const normalize = text => text.replaceAll('\r\n','\n')
  assert.equal(normalize(await read(locate('LICENSE.txt'))),normalize(await read('LICENSE')))
}

export async function checkSources() {
  // The standalone package keeps the skill locally. In the combined tree
  // only our own skill and workflow are part of the viewer audit.
  const combined = basename(resolve(root))==='viewer' && !(await readdir(root)).includes('skills')
  await Promise.all(['src','examples','scripts','tests','model','docs'].map(walk))
  await checkSkill(combined ? '../skills' : 'skills')
  await source('playwright.config.mjs')
  await source(combined ? '../.github/workflows/keenface-viewer.yml' : '.github/workflows/check.yml')
  for (const name of ['AGENTS.md','README.md','docs/api.md','docs/licenses.md','docs/keenface-v2.md']) {
    assert.ok((await read(name)).includes('Apache-2.0'), 'Review licensing in '+name)
  }
}

function selfContained(page, notice) {
  const [js,css] = [/<script>([\s\S]+?)<\/script>/, /<style>([\s\S]+?)<\/style>/]
    .map(expr=>page.match(expr)?.[1])
  assert.ok(js?.startsWith(notice) && css?.includes(spdx),'Missing embedded license')
  assert.doesNotMatch(js,/content-type header is missing from object|@modelcontextprotocol\//)
  assert.doesNotMatch(page,/<script[^>]*\bsrc=|<link[^>]*rel="stylesheet"/i)
  assert.ok(page.includes("connect-src 'none'"))
  for (const [type,body] of [['script',js],['style',css]]) {
    const hash = createHash('sha256').update(body).digest('base64')
    assert.ok(page.includes(type+"-src 'sha256-"+hash+"'"),'Invalid CSP for '+type)
  }
}

// Consumers of the browser modules should need only the declarations in dist.
// Check import types and re-exports too, even if a local dev install resolves them.
export async function checkDeclaration(name, body) {
  const {default:ts} = await import('typescript')
  const refs = ts.preProcessFile(body)
  for (const {fileName} of [...refs.importedFiles, ...refs.referencedFiles, ...refs.typeReferenceDirectives]) {
    const declared = fileName.slice(2).replace(/(?:\.js|\.d\.ts)$/, '') + '.d.ts'
    assert.ok(fileName.startsWith('./') && declarations.includes(declared),
      'Unshipped type dependency in '+name+': '+fileName)
  }
}

// Verify the shipped ESM files, independently of the bundler's metafile.
// The runtime must expose exactly the bindings imported by the public modules.
export async function checkModules(scripts) {
  const {default:ts} = await import('typescript')
  const used = new Set(), exposed = new Set()
  for (const [file,body] of Object.entries(scripts)) {
    const shared = !['settings.js','inspector.js','three.js'].includes(file)
    const ast = ts.createSourceFile(file,body,ts.ScriptTarget.Latest,false,ts.ScriptKind.JS)
    let imports = 0
    for (const node of ast.statements) {
      if (ts.isImportDeclaration(node)) {
        const bindings = node.importClause?.namedBindings
        assert.ok(shared && node.moduleSpecifier.text==='./three.js' && !node.importClause?.name &&
          bindings && ts.isNamedImports(bindings),'Unexpected import in '+file)
        for (const symbol of bindings.elements) used.add((symbol.propertyName ?? symbol.name).text)
        imports++
      } else if (file==='three.js' && ts.isExportDeclaration(node)) {
        assert.ok(!node.moduleSpecifier && node.exportClause && ts.isNamedExports(node.exportClause))
        for (const symbol of node.exportClause.elements) exposed.add(symbol.name.text)
      }
    }
    assert.equal(imports>0,shared,'Check shared Three.js imports in '+file)
  }
  assert.ok(exposed.size>0,'Missing Three.js runtime exports')
  assert.deepEqual(exposed,used,'Three.js runtime exports differ from module imports')
}

// The gzip header records the build OS. Check the page exactly and compare
// the uncompressed GLB so Linux CI can verify an HTML file made on Windows.
export function checkSample(html, sample) {
  const packed = html.match(/data-encoding="delta8-gzip" id="orbit">([A-Za-z0-9+/=]+)<\/script>/)?.[1]
  assert.ok(packed,'Missing sample encoding')
  const bytes = Buffer.from(packed,'base64')
  const {buffer,engine} = gunzipSync(bytes,{maxOutputLength:sample.length,info:true})
  for (let i=8;i<buffer.length;i++) buffer[i]+=buffer[i-8]
  assert.ok(bytes.toString('base64')===packed && engine.bytesWritten===bytes.length &&
    sample.equals(buffer),'Embedded model differs from its generated source')
  return html.replace(packed,'')
}

// The generated fixture has one RGB IDAT and no metadata. Compare pixels
// even when the platform zlib produces a different valid deflate stream.
export function checkShots(html,shots) {
  const json = html.match(/id="shots">([^<]+)<\/script>/)?.[1]
  assert.ok(json,'Missing synthetic camera set')
  const set = JSON.parse(json)
  assert.ok(JSON.stringify(set.cameras) === JSON.stringify(shots.cameras),'Unexpected camera data')
  assert.ok(Array.isArray(set.photos) && set.photos.length === shots.photos.length &&
    JSON.stringify({cameras:set.cameras,photos:set.photos}) === json,'Unexpected sample content')
  for (const [index,original] of shots.photos.entries()) {
    const bytes = Buffer.from(set.photos[index],'base64')
    const body = bytes.subarray(41,-16)
    assert.ok(bytes.toString('base64') === set.photos[index] &&
      bytes.subarray(0,33).equals(original.subarray(0,33)) &&
      bytes.subarray(33,-12).equals(pngChunk('IDAT',body)) &&
      bytes.subarray(-12).equals(original.subarray(-12)),'Unexpected photo container')
    const expected = inflateSync(original.subarray(41,-16))
    const {buffer,engine} = inflateSync(body,{maxOutputLength:expected.length,info:true})
    assert.ok(buffer.equals(expected) && engine.bytesWritten === body.length,'Unexpected photo pixels')
  }
  return html.replace(json,'')
}

export async function checkDist(committed=false,shots,dir=join(root,'dist')) {
  await checkDirectory(dir)
  const artifact = name => read(join(dir,name))
  assert.deepEqual(JSON.parse(await artifact('package.json')),await embedManifest())
  assert.equal(await artifact('README.md'),await source('docs/package.md'))
  for (const [file,expected] of Object.entries(lightingPresets)) {
    assert.equal(await artifact(file),expected,'Unexpected lighting preset in '+file)
  }
  const reviewed = await audit()
  const {license,thirdParty} = reviewed
  const banner = async target => '/*!\n'+await notices(target,reviewed)+'*/\n'
  for (const [file,expected] of [['LICENSE',license],['THIRD_PARTY_NOTICES',thirdParty]]) {
    assert.equal((await artifact(file)).replaceAll('\r\n','\n'),expected)
  }
  const scripts = {}
  for (const entry of [...entries,'three']) {
    const file = entry+'.js'
    const text = scripts[file] = await artifact(file)
    assert.ok(text.startsWith(await banner(entry)),file+' license banner')
    assert.doesNotMatch(text,/content-type header is missing from object|@modelcontextprotocol\//)
  }
  await checkModules(scripts)
  for (const file of [...styles,...examples]) await source(join(dir,file))
  for (const file of declarations) await checkDeclaration(file,await source(join(dir,file)))
  const notice = await banner('standalone')
  const offline = await artifact('KeenFace-Viewer.html')
  selfContained(offline,notice)
  selfContained(await artifact('mcp-view.html'),await banner('mcp'))
  const sample = await readFile(join(dir,'orbit-35.glb'))
  const doc = JSON.parse(sample.toString('utf8',20,20+sample.readUInt32LE(12)))
  assert.equal(doc.asset.extras.license,'Apache-2.0')
  assert.equal(doc.asset.extras.licenseText,license)
  assert.equal(doc.nodes[0].name,'Orbit 35')
  const expression = await readFile(join(dir,'expression-study.glb'))
  const study = JSON.parse(expression.toString('utf8',20,20+expression.readUInt32LE(12)))
  assert.equal(study.asset.extras.license,'Apache-2.0')
  assert.equal(study.asset.extras.licenseText,license)
  assert.equal(study.nodes[0].name,'Expression study')
  assert.ok(study.animations.length > 0 && expression.length <= 3*1024*1024)
  assert.ok([...study.images,...study.buffers].every(entry=>entry.uri===undefined))
  const portrait = await artifact('KeenFace-Expressions.html')
  selfContained(portrait,notice)
  assert.ok(portrait.includes('data-expressions data-encoding='))
  checkSample(portrait,expression)
  const field = await artifact('KeenFace-Check.html')
  selfContained(field,await banner('viewer'))
  checkSample(field,expression)
  const template = checkSample(offline,sample)
  shots ??= sampleShots(sample)
  const match = await artifact('KeenFace-Match.html')
  selfContained(match,notice)
  const photoTemplate = checkShots(checkSample(match,sample),shots)
  if (committed) {
    const local = await read('demo/KeenFace-Match.html')
    selfContained(local,notice)
    assert.ok(checkShots(checkSample(local,sample),shots) === photoTemplate,'Refresh the photo demo with npm run offline')
    const demo = await read('demo/KeenFace-Viewer.html')
    selfContained(demo,notice)
    assert.ok(template===checkSample(demo,sample),'Refresh the checked-in HTML with npm run offline')
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await checkSources()
  if (process.argv.includes('--dist')) await checkDist(true)
  console.log('Verified project headers and reviewed inputs' + (process.argv.includes('--dist')
    ? ', license texts, CSP hashes, embedded GLB and offline demo.' : '.'))
}
