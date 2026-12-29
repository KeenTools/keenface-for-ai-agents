// SPDX-License-Identifier: Apache-2.0
import {readFile,writeFile,readdir} from 'node:fs/promises'
import ts from 'typescript'

// Keep exact declarations and JSDoc, including inherited types in adjacent modules.
const pkg = JSON.parse(await readFile('dist/package.json','utf8'))
const declarations = {}
for (const name of (await readdir('dist')).filter(n=>n.endsWith('.d.ts')).sort()) {
  const source = (await readFile('dist/'+name,'utf8')).replaceAll('\r\n','\n')
  const file = ts.createSourceFile(name,source,ts.ScriptTarget.Latest,true)
  declarations[name] = file.statements.map(node=>({
    kind:ts.SyntaxKind[node.kind],
    name:node.name?.getText(file),
    signature:node.getText(file),
    members:node.members?.map(m=>({name:m.name?.getText(file),signature:m.getText(file),
      description:m.jsDoc?.map(d=>d.comment).filter(s=>typeof s==='string').join('\n')}))
  }))
}
const json = JSON.stringify({license:pkg.license,package:pkg.name,exports:pkg.exports,declarations},null,2)+'\n'
const path='docs/reference.json'
if(process.argv.includes('--check')) {
  if((await readFile(path,'utf8')).replaceAll('\r\n','\n')!==json) throw Error('Run node scripts/reference.mjs')
} else await writeFile(path,json)
