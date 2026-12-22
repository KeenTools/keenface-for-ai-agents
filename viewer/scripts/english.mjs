// SPDX-License-Identifier: Apache-2.0
import {readdir,readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {TextDecoder} from 'node:util'
const forbidden = /\p{Script_Extensions=Cyrillic}/u
const decode = new TextDecoder('utf-8',{fatal:true})
let count = 0
async function scan(root) {
  for (const item of await readdir(root,{withFileTypes:true})) {
    if (['.git','node_modules','test-results','playwright-report'].includes(item.name)) continue
    const file = join(root,item.name)
    if (forbidden.test(item.name)) throw Error('Cyrillic filename in '+root)
    if (item.isDirectory()) { await scan(file); continue }
    if (!item.isFile()) throw Error('Unexpected link: '+file)
    if (/\.(png|webp|jpg|tgz|glb|gif)$/i.test(file)) continue
    const data = decode.decode(await readFile(file))
    const match = forbidden.exec(data)
    if (match) throw Error(file+':'+data.slice(0,match.index).split('\n').length+' contains Cyrillic')
    count++
  }
}
for (const path of process.argv.slice(2)) await scan(path)
console.log('No Cyrillic in '+count+' UTF-8 text files or their names.')
