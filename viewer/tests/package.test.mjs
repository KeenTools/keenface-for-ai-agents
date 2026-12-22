// SPDX-License-Identifier: Apache-2.0
import test from 'node:test'
import assert from 'node:assert/strict'
import { copyFile, mkdir, mkdtemp, readFile, rmdir, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { build } from 'esbuild'
import ts from 'typescript'
import { declarations, entries, styles } from '../scripts/provenance.mjs'

test('the application package resolves offline and a GLB embed excludes optional modules', async () => {
  const pkg = JSON.parse(await readFile('dist/package.json','utf8'))
  assert.equal(pkg.name,'keenface-viewer')
  assert.equal(pkg.private,true)
  assert.equal(pkg.license,'Apache-2.0')
  for (const key of ['dependencies','devDependencies','peerDependencies','optionalDependencies','scripts']) {
    assert.equal(pkg[key],undefined)
  }
  const files = ['LICENSE','THIRD_PARTY_NOTICES','README.md','three.js',...entries.map(n=>n+'.js'),...styles,...declarations]
  assert.deepEqual([...pkg.files].sort(),files.sort())
  assert.deepEqual(pkg.exports['.'],pkg.exports['./viewer'])
  for (const entry of entries) {
    assert.deepEqual(pkg.exports['./'+entry],{types:'./'+entry+'.d.ts',import:'./'+entry+'.js'})
  }
  const dir = await mkdtemp(join(tmpdir(),'viewer-package-'))
  const modules = join(dir,'node_modules')
  const target = join(modules,pkg.name)
  const consumer = join(dir,'consumer.mts')
  const copy = [...files,'package.json']
  try {
    await mkdir(target,{recursive:true})
    for (const file of copy) await copyFile(join('dist',file),join(target,file))
    async function bundle(contents) {
      const result = await build({
        absWorkingDir:dir, stdin:{resolveDir:dir,contents}, platform:'browser',format:'esm',
        outdir:'output', bundle:true, write:false, metafile:true,
      })
      return Object.keys(result.metafile.inputs).filter(file=>file!=='<stdin>').map(file=>{
        assert.ok(file.startsWith('node_modules/keenface-viewer/'))
        return file.split('/').pop()
      }).sort()
    }
    const basic = await bundle("export {createViewer} from 'keenface-viewer';import 'keenface-viewer/viewer.css'")
    assert.deepEqual(basic,['three.js','viewer.css','viewer.js'])
    const imports = [
      ...styles.map(file=>"import 'keenface-viewer/"+file+"'"),
      ...entries.map(entry=>"export * as "+entry+" from 'keenface-viewer/"+entry+"'"),
    ]
    const all = await bundle(imports.join('\n'))
    assert.deepEqual(all,files.filter(file=>/\.(?:css|js)$/.test(file)).sort())

    // Resolve package exports in a clean app without ambient CSS declarations.
    await writeFile(consumer,["export { createViewer } from 'keenface-viewer'",...imports].join('\n'))
    for (const module of [ts.ModuleKind.ESNext,ts.ModuleKind.NodeNext]) {
      const program = ts.createProgram([consumer],{
        module, target:ts.ScriptTarget.ES2022, strict:true, noEmit:true, types:[],
        moduleResolution:module===ts.ModuleKind.ESNext ? ts.ModuleResolutionKind.Bundler : ts.ModuleResolutionKind.NodeNext,
        noUncheckedSideEffectImports:true,
      })
      assert.deepEqual(ts.getPreEmitDiagnostics(program).map(d=>d.messageText),[])
    }
  } finally {
    await Promise.allSettled([unlink(consumer),...copy.map(file=>unlink(join(target,file)))])
    await rmdir(target)
    await rmdir(modules)
    await rmdir(dir)
  }
})
