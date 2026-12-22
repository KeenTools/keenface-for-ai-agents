// SPDX-License-Identifier: Apache-2.0
// Offline review of the two npm dependency trees. See docs/licenses.md.
import { createHash } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'

const root = fileURLToPath(new URL('../', import.meta.url))
const sha256 = text => createHash('sha256').update(text).digest('hex')
const read = async path => (await readFile(path, 'utf8')).replaceAll('\r\n', '\n')
const json = async path => JSON.parse(await read(path))

// Hash the direct development dependencies and every non-root lock entry,
// including dependency edges, dev flags, registry URLs and integrity values.
// Ignore JSON formatting and key order.
const trees = {
  viewer: { dir: '.', hash: 'eb93102f5d7f0fc5a1775307d1ae855092103f53f063212a16a7b663f5624772' },
  mcp: { dir: 'examples/mcp-apps', hash: '5b7e598c31a21ef838645083ed76d8fb4cbff1acbcabb1f332b4af053c23fdf3' },
}

// SHA-256 of sorted [relative path, LF-normalized text] pairs per package.
// Include composite licenses, NOTICE files, nested Playwright sidecars and the
// Go attribution in the three WASM variants of the optional build tool.
const sdk = '6666762219c881958c32248df71493d84a9d897d41b4110858fca4d5a2caf862'
const goWasm = 'd7b71d96505800bfd9b48c88a0903f25a6115afdd3ecc56eb7e71d5d74f002af'
const definitelyTyped = '4e7ac023a088042c6d9884d97ef72d5aba2cb1440f1c429b239b692761201acc'
const files = {
  'gl-matrix': '92c9244e716f65143fb6888a1c92f3369cbb3e294bcb3d6dba5705c0529a0b83',
  three: 'a8a4212f06baf4aa01db2f9a78c2eb2daee261641795d2d665d19d7059d03f12',
  '@types/three': definitelyTyped,
  '@types/stats.js': definitelyTyped,
  '@types/webxr': definitelyTyped,
  '@tweenjs/tween.js': 'af2fd5c2d477ab6cbb438096500ca55119cf1e088c6b1fec2d3d3d5a85c40fae',
  '@dimforge/rapier3d-compat': '01c0968c027228aab255ff0c8f7d66fa6f8c944efa1bf16bb80217dfbdafb5cc',
  fflate: 'a56cc3a29975bb38adff7bdb9e99e966d50f4f249480ca0870ee652877622f5e',
  meshoptimizer: '1356700ecae6c6bd29a55f12737a5369d9e1ecc1bddb58d5c92c682f86443ac1',
  '@esbuild/android-arm': goWasm,
  '@esbuild/android-x64': goWasm,
  '@esbuild/openharmony-arm64': goWasm,
  '@playwright/test': '9dc629556db1a80399fb1cd3235eadf759c1d8310cc946cc715faa9d3114b972',
  playwright: 'fefbf27045d0a4e4e40cd9e8cb30174c8c91f4c8bfc9ca5c1432648aa55647e4',
  'playwright-core': 'b58e33b1e7029317759c28d2e2558d8c300db382f7d176aa1226cf4e0cf981aa',
  esbuild: 'f664f3d83801f8a03e0068d108059fc223491f8dc234d00b7908694c41d52ad7',
  'gltf-validator': '3847e9e15c71d83612fc3762f30f59483c3d090820ec977824fcec08247b098b',
  typescript: '6d635923d86b12a05a7e77da8c5a3f014f6660668433c90c0eecb022816b8b28',
  '@modelcontextprotocol/client': sdk,
  '@modelcontextprotocol/core': sdk,
  '@modelcontextprotocol/ext-apps': sdk,
  '@opentelemetry/api': '6ff6b4f8e9094d1ddf5e7c88890b48c8c3d75f7ac4fbd01aa0c57df104be6414',
  '@standard-schema/spec': '83d9bec4411de48fb3290ccfde1dc93af1c5060a09149ad73c3b4522c92963a1',
  'cross-spawn': '3287793f0c3b474c099f97572e3b8e0b1662067e1e1dd2c559d43466177a98f1',
  eventsource: 'ca9410fd26bd6672601ae8321535dd26e62f9da381bbe3e2831ed5fdd4d009c8',
  'eventsource-parser': '17fac2af7c068373137ec4cd1bf1796f7ce6389cfb1af8b0aa03ddab5d7c9310',
  isexe: 'ea27e690aad6d5eeb05252d7d4607012c9be68cfb66ca8c32bcde9a41c572ec2',
  jose: '3a1e8267059f6591a819408454eb167ee78294ec85368ae81cb9bfaa8fdc7f7b',
  'path-key': '8a31e815adf8000e1516b8851bd4ac7623b9ff5f87398fceabf1238f8fd420da',
  'pkce-challenge': '0635cf8dfd3da3464854a5dba47b63447bd61aaad34a8ce78f9a0c41f5e3b2fe',
  'shebang-command': '9844658da410423f7166bd16f950cbf01f01324e6b50f0bae1641b591412c8a6',
  'shebang-regex': '8a31e815adf8000e1516b8851bd4ac7623b9ff5f87398fceabf1238f8fd420da',
  which: 'ea27e690aad6d5eeb05252d7d4607012c9be68cfb66ca8c32bcde9a41c572ec2',
  zod: '3624b91c771e902be9f95cfee8681b0e9fd1891f5624de5a4819cd8b634417f3',
}

function ordered(value) {
  if (Array.isArray(value)) return value.map(ordered)
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, ordered(value[key])]))
}

function verify(name, actual, expected) {
  if (actual !== expected) throw Error('Review ' + name + ' (observed ' + actual + ')')
}

// The optional readers contain their own copies of third-party code inside
// the Three.js package. Select notices by the feature set of each entry.
const render = ['gl-matrix', 'Three.js']
const formats = ['Three.js', 'fflate', 'Meshopt', 'esbuild']
const media = ['Three.js', 'fflate', 'Zstandard', 'HDR']
const sections = {
  core: render, viewer: render, photo: render, mcp: render,
  settings: [], inspector: [], formats, media, three:['Three.js'],
  standalone: [...new Set([...render, ...formats, ...media])],
}

export function bundledPackages(target) {
  if (target === 'test-host') {
    return ['@modelcontextprotocol/client', '@modelcontextprotocol/core', '@modelcontextprotocol/ext-apps', 'zod']
  }
  if (!Object.hasOwn(sections, target)) throw Error('Unknown build target')
  return ['gl-matrix', 'Three.js'].filter(name => sections[target].includes(name))
    .map(name => name === 'Three.js' ? 'three' : name)
}

function checkLock(target, pkg, lock) {
  const { '': entry, ...packages } = lock.packages
  verify(target + ' lock format', lock.lockfileVersion, 3)
  verify(target + ' private package', pkg.private, true)
  verify(target + ' license', pkg.license, 'Apache-2.0')
  for (const key of ['name', 'version', 'license', 'dependencies', 'devDependencies',
    'optionalDependencies', 'peerDependencies', 'bundleDependencies', 'bundledDependencies']) {
    if (!isDeepStrictEqual(pkg[key], entry[key])) throw Error(target + ' lock differs from package.json for ' + key)
  }
  const runtime = target === 'viewer' ? { 'gl-matrix': '3.4.4', three: '0.188.0' } : {}
  if (!isDeepStrictEqual(pkg.dependencies ?? {}, runtime) || pkg.optionalDependencies ||
      pkg.peerDependencies || pkg.bundleDependencies || pkg.bundledDependencies) {
    throw Error('Review runtime dependencies in ' + target)
  }
  for (const [name, version] of Object.entries(pkg.devDependencies ?? {})) {
    const dep = packages['node_modules/' + name]
    if (!dep?.dev || dep.version !== version) throw Error('Review development dependency ' + name)
  }
  for (const [path, dep] of Object.entries(packages)) {
    const name = path.replace(/^node_modules\//, '')
    const platform = target === 'viewer' && name.startsWith('@esbuild/') && dep.dev && dep.optional
    if (!Object.hasOwn(files, name) && !platform) throw Error('Unreviewed dependency ' + path)
    if (!dep.dev && !Object.hasOwn(runtime, name)) throw Error('Unreviewed runtime dependency ' + name)
  }
  const reviewed = ordered({ packages, devDependencies: pkg.devDependencies })
  verify(target + ' lock entries', sha256(JSON.stringify(reviewed)), trees[target].hash)
  return packages
}

// Both reviewed trees are flat. Reject new nested installs or aliases until reviewed.
async function installed(dir) {
  let entries
  try { entries = await readdir(dir, { withFileTypes: true }) }
  catch (e) { if (e.code === 'ENOENT') return []; throw e }
  const names = []
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue
    if (!entry.isDirectory()) throw Error('Unexpected module entry ' + entry.name)
    if (entry.name.startsWith('@')) {
      for (const pkg of await readdir(join(dir, entry.name), { withFileTypes: true })) {
        if (!pkg.isDirectory()) throw Error('Unexpected scoped entry ' + pkg.name)
        names.push(entry.name + '/' + pkg.name)
      }
    } else names.push(entry.name)
  }
  return names
}

const legalFile = /licen[cs]e|notice|copying|copyright|patent|third[-_. ]?party|^wasm_exec(?:_node)?\.js$/i

async function checkPackage(dir, name, dep) {
  const pkg = await json(join(dir, 'package.json'))
  for (const [key, value] of Object.entries({name, version:dep.version, license:dep.license})) {
    verify(name + ' ' + key, pkg[key], value)
  }
  const paths = (await readdir(dir, { recursive: true })).map(p => p.replaceAll('\\', '/'))
  if (paths.some(p => p.split('/').includes('node_modules'))) throw Error('Unreviewed nested modules in ' + name)
  const records = await Promise.all(paths.filter(p => legalFile.test(p)).sort().map(async path =>
    [path, await read(join(dir, path))]))
  // Native @esbuild packages have MIT metadata and no separate notice file.
  const expected = files[name] ?? (name.startsWith('@esbuild/') ? sha256('[]') : undefined)
  verify(name + ' notices', sha256(JSON.stringify(records)), expected)
}

async function checkTree(base, target) {
  const dir = join(base, trees[target].dir)
  const packages = checkLock(target, await json(join(dir, 'package.json')), await json(join(dir, 'package-lock.json')))
  const names = await installed(join(dir, 'node_modules'))
  const present = new Set(names.map(name => 'node_modules/' + name))
  for (const path of present) if (!Object.hasOwn(packages, path)) throw Error('Undeclared install ' + path)
  const withDev = names.some(name => packages['node_modules/' + name].dev)
  for (const [path, dep] of Object.entries(packages)) {
    if (!present.has(path) && !dep.optional && (!dep.dev || withDev)) throw Error('Missing ' + path)
  }
  await Promise.all(names.map(name => {
    const path = 'node_modules/' + name
    return checkPackage(join(dir, path), name, packages[path])
  }))
  return { target, locked: Object.keys(packages).length, installed: names.length }
}

export async function audit(base = root) {
  const projects = await Promise.all(Object.keys(trees).map(target => checkTree(base, target)))
  const license = await read(join(base, 'LICENSE'))
  const thirdParty = await read(join(base, 'THIRD_PARTY_NOTICES'))
  const host = await read(join(base, trees.mcp.dir, 'TEST_HOST_NOTICES'))
  verify('Apache-2.0 text', sha256(license), 'cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30')
  verify('THIRD_PARTY_NOTICES', sha256(thirdParty), '2050350af4fcaa6b20c9c7905efa13504327a3755fa3adbd1b2df8ab4a78acc2')
  verify('TEST_HOST_NOTICES', sha256(host), '726cf67e4910d5b5bb6331291509e6f94e2c8ada59b49892b66dbc006d2ccb7a')
  for (const name of ['gl-matrix/LICENSE.md', 'three/LICENSE']) {
    const mit = await read(join(base, 'node_modules', name))
    if (!thirdParty.includes(mit)) throw Error('Missing license text for ' + name)
  }
  if (projects.find(p => p.target === 'mcp').installed) {
    for (const name of [...bundledPackages('test-host'), '@standard-schema/spec']) {
      const upstream = await read(join(base, trees.mcp.dir, 'node_modules', name, 'LICENSE'))
      if (!host.includes(upstream)) throw Error('Missing license text for ' + name)
    }
  }
  if (/\*\/|<\/script/i.test(license + thirdParty + host)) throw Error('Unsafe JavaScript comment')
  return { license, thirdParty, host, projects }
}

export async function notices(target, reviewed) {
  const packages = bundledPackages(target)
  const { license, thirdParty, host } = reviewed ?? await audit()
  const credit = ['core','viewer','photo','standalone','mcp'].includes(target)
    ? 'Adapted portrait materials and shaders. Copyright 2026 KeenTools.\n' : ''
  const original = 'KeenFace Viewer (Apache-2.0)\n' + credit + license + '\n'
  if (target === 'test-host') return original + host
  if (!packages.length) return original
  const [title, ...blocks] = thirdParty.trimEnd().split(/\n\n(?=\[)/)
  // Matrix4.invert in Three.js also credits gl-matrix. Carry its notice
  // with the shared runtime without claiming an additional package input.
  const selected = (target === 'three' ? render : sections[target]).map(name => {
    const block = blocks.find(text => text.startsWith('[' + name + ']\n'))
    if (!block) throw Error('Missing notice section ' + name)
    return block
  })
  return original + [title, ...selected].join('\n\n') + '\n'
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { projects } = await audit()
  for (const { target, locked, installed } of projects) {
    console.log(target, locked, 'locked,', installed, 'installed packages checked')
  }
}
