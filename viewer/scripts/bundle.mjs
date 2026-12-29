// SPDX-License-Identifier: Apache-2.0
import { build } from 'esbuild'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { basename, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { bundledPackages, notices } from './licenses.mjs'
import { threeInputs } from './three-inputs.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const sources = {
  name: 'viewer-sources',
  setup(builder) {
    const example = /^(?:\.\.\/\.\.\/dist|\.)\/(?:viewer|photo|settings|formats|inspector|media)\.js$/
    builder.onResolve({ filter: example }, ({resolveDir,path}) => {
      if (resolveDir === resolve(root,'examples') || resolveDir === resolve(root,'examples/mcp-apps')) {
        return { path:resolve(root,'src',basename(path,'.js')+'.ts') }
      }
    })
    // Collada checks this optional constructor before using it. The local
    // importer rejects TGA references before parsing the document.
    builder.onResolve({filter:/^\.\.\/loaders\/TGALoader\.js$/}, ({importer}) => {
      if (importer === resolve(root,'node_modules/three/examples/jsm/loaders/ColladaLoader.js')) {
        return {path:'disabled-tga',namespace:'viewer-optional'}
      }
    })
    builder.onLoad({filter:/^disabled-tga$/,namespace:'viewer-optional'}, () => ({
      contents:'export const TGALoader = undefined', loader:'js',
    }))
    builder.onLoad({filter:/zstddec\.module\.js$/}, async ({path}) => {
      if (path !== resolve(root,'node_modules/three/examples/jsm/libs/zstddec.module.js')) return
      // zstddec normally fetches a data: URL, blocked by connect-src 'none'.
      // Use its inline byte path with a module-local base64 adapter. Neither
      // global fetch nor the installed decoder file is modified.
      const local = 'const fetch = undefined, Buffer = {from:s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0))};\n'
      return {contents:local+await readFile(path,'utf8'),loader:'js'}
    })
    builder.onLoad({ filter: /\.glsl$/ }, async ({path}) => {
      const [version, ...source] = (await readFile(path,'utf8')).split(/\r?\n/)
      const body = source.map(line=>line.replace(/\/\/.*/,'').trim()).filter(Boolean)
        .map(line=>line.startsWith('#') ? '\n'+line+'\n'
          : line.replace(/\s+/g,' ').replace(/\s*([,;(){}=])\s*/g,'$1'))
        .join(' ')
      return { contents: version + '\n' + body, loader:'text' }
    })
  },
}

const sha256 = input => createHash('sha256').update(input).digest('hex')

// Make a tiny side-effect-free forwarding module per export. esbuild can
// then shake unused bindings even for "import * as THREE". Its output
// metafile names precisely the forwarders that survived in each entry.
// The final ./three.js contains their union, with no example add-ons.
const forwarder = 'three-symbol'
const shared = {
  name:'shared-three',
  setup(builder) {
    builder.onResolve({filter:/^three$/},()=>({path:'exports',namespace:'three-runtime'}))
    builder.onLoad({filter:/.*/,namespace:'three-runtime'},async()=>({
      contents:Object.keys(await import('three')).map(name=>'export {'+name+'} from "'+name+'"').join('\n'),
    }))
    builder.onResolve({filter:/.*/,namespace:'three-runtime'},({path})=>
      ({path,namespace:forwarder,sideEffects:false}))
    builder.onLoad({filter:/.*/,namespace:forwarder},({path})=>
      ({contents:'export {'+path+'} from "./three.js"'}))
    builder.onResolve({filter:/^\.\/three\.js$/,namespace:forwarder},()=>({path:'./three.js',external:true}))
  },
}

// Several independently licensed libraries are embedded in three/examples.
// The package name and esbuild's legal comments alone cannot identify them.
export function verifyThreeInput(target, file, bytes) {
  const group = ['core','viewer','photo','mcp'].includes(target) ? 'render' : target
  const allowed = group === 'standalone' ? ['base','render','formats','media'] : ['base',group]
  if (!Object.hasOwn(threeInputs,file) || !bundledPackages(target).includes('three')) {
    throw Error('Unreviewed Three.js input in ' + target + ': ' + file)
  }
  const [hash, ...groups] = threeInputs[file]
  if (!groups.some(name => allowed.includes(name))) throw Error('Unexpected Three.js input in ' + target + ': ' + file)
  if (sha256(bytes) !== hash) throw Error('Changed Three.js input: ' + file)
}

const three = 'cc7cc7e2f53d5db0235ab2226e85fc6e91655161573b39813b41bb00e5919674'
const fflate = 'ad5f4ed965662fc569efb33e439da47ce684635fc1094c63bce0d6d6b2b8331c'
// The importer reads archive metadata first. A combined page may resolve
// Three.js first. Both extractions contain exactly the same two legal blocks.
const threeAndFflate = [
  '421b45821ba086f3fd82b038ea7f8b4fcdc87b415e5eaac36cb2c78da4d2f275',
  '794670c46298a43b85ba5ab88320edb9bf64ece12efce59a2e7a12ec5170bb3d',
]
const legalHashes = {
  viewer:three, core:three, photo:three, mcp:three, three,
  formats:threeAndFflate, media:threeAndFflate, standalone:threeAndFflate,
  settings:sha256(''), inspector:sha256(''),
  'test-host':'efca11b759e466cd2cb16c81caf249cacf241f47f17d949e04d7740bdaebd378',
}

// Check what contributes bytes after tree shaking. Also inspect esbuild's
// license extraction independently, including notices inside prebundled SDKs.
export async function bundle(target, entry, format = 'iife', {inspector=false,chunks=false,hostOrigin,bindings}={}) {
  const banner = await notices(target)
  const runtime = target==='three'
  const modular = !runtime && format==='esm' && bindings && bundledPackages(target).includes('three')
  if (runtime && (!bindings?.size || format!=='esm')) throw Error('Expected the used Three.js bindings')
  const input = runtime
    ? {stdin:{contents:'export {'+[...bindings].sort().join(',')+'} from "three"', resolveDir:root}}
    : {entryPoints:[resolve(entry)]}
  const {outputFiles,metafile} = await build({
    absWorkingDir: root, ...input, outdir:'dist', format,
    define:target==='mcp' ? {
      __KF_MCP_INSPECTOR__:JSON.stringify(inspector===true),
      __KF_MCP_CHUNKS__:JSON.stringify(chunks===true),
      __KF_MCP_HOST__:JSON.stringify(hostOrigin ?? 'https://host.example'),
    } : {},
    bundle:true, write:false, minify:true, metafile:true, target:'es2022',
    plugins:modular ? [sources,shared] : [sources], legalComments:'external', charset:'utf8',
  })
  const files = Object.values(metafile.outputs).filter(o => o.entryPoint)
  const code = outputFiles.find(f => f.path.endsWith('.js'))
  if (files.length !== 1 || !code || files[0].imports.some(item=>
      !modular || !item.external || item.kind!=='import-statement' || item.path!=='./three.js') ||
      outputFiles.some(f => f !== code && f.path !== code.path + '.LEGAL.txt')) {
    throw Error('Unexpected dependency or output in ' + target)
  }
  if (runtime && [...bindings].sort().join()!==[...files[0].exports].sort().join()) {
    throw Error('Unexpected Three.js runtime exports')
  }
  const used = new Set()
  const packages = new Set()
  const prefix = target === 'test-host' ? 'examples/mcp-apps/node_modules/' : 'node_modules/'
  for (const [file,{bytesInOutput}] of Object.entries(files[0].inputs)) {
    if (modular && bytesInOutput && file.startsWith(forwarder+':')) used.add(file.slice(forwarder.length+1))
    if (!bytesInOutput || !file.includes('node_modules/')) continue
    if (!file.startsWith(prefix) || file.slice(prefix.length).includes('node_modules/')) {
      throw Error('Unexpected dependency path: ' + file)
    }
    const path = file.slice(prefix.length)
    const name = path.match(/^(?:@[^/]+\/)?[^/]+/)[0]
    packages.add(name)
    if (name === 'three') {
      if (modular && path.startsWith('three/build/')) throw Error('Duplicate Three.js runtime in '+target)
      verifyThreeInput(target, path.slice(name.length+1), await readFile(resolve(root,file)))
    }
  }
  if (modular && (!used.size || used.size!==files[0].imports.length)) throw Error('Review Three.js imports in '+target)
  if ([...packages].sort().join() !== [...bundledPackages(target)].sort().join()) {
    throw Error('Review packages in ' + target + ' bundle: ' + [...packages])
  }
  const legal = outputFiles.find(f => f.path.endsWith('.LEGAL.txt'))?.text.replaceAll('\r\n','\n') ?? ''
  const host = target === 'test-host'
  const expected = modular ? (['media','formats'].includes(target) ? fflate : sha256('')) : legalHashes[target]
  if (![expected].flat().includes(sha256(legal))) {
    throw Error('Review embedded legal comments in ' + target + '\n' + legal)
  }
  // The full MIT text corresponding to the SDK comment is in TEST_HOST_NOTICES.
  const upstream = host ? legal.slice(legal.indexOf('/*!')) : ''
  for (const name of used) bindings.add(name)
  return ('/*!\n' + banner + '*/\n' + upstream + code.text).replaceAll('</script','<\\/script')
}
