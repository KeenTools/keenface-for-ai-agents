# Licenses and provenance

SPDX-License-Identifier: Apache-2.0

KeenTools licenses its original viewer code and shaders, including the implementation adapted here, under [Apache-2.0](../LICENSE). The same license covers this project's original examples, documentation, [lighting presets](../model/lighting-presets.mjs), Orbit 35 artwork and Expression Study model. Third-party components retain their own licenses. User-supplied models, customer content, service integrations and private assets are outside this grant.

[Three.js 0.188.0](https://github.com/mrdoob/three.js/tree/r188) and [gl-matrix 3.4.4](https://github.com/toji/gl-matrix/tree/v3.4.4) are MIT-licensed. The [Three.js license](https://github.com/mrdoob/three.js/blob/r188/LICENSE) permits redistribution with its copyright and permission notice. The Apache Software Foundation [lists MIT/X11, ISC and BSD-3-Clause as Category A licenses](https://www.apache.org/legal/resolved.html#category-a). These terms let us ship the reviewed modules alongside this project's Apache-2.0 code. Other add-ons, decoders and example assets need their own review.

The [portrait rendering sources](../src/pbr/) adapt KeenTools' Three.js skin, eye, cornea, mouth and Clay materials, light falloff and [eye motion fitting](../src/pbr/eyeMotion.ts) for this standalone viewer. They retain KeenTools attribution. The standalone code works without the original application, service client, storage or account. No third-party website code or production assets are included.

## Redistributing the viewer

- Supply [LICENSE](../LICENSE), the [official January 2004 text](https://www.apache.org/licenses/LICENSE-2.0.txt) with its example appendix. Retain applicable attribution, copyright, patent and trademark notices in source. Mark files you modify prominently. See [Apache 2.0, sections 4 and 6](https://www.apache.org/licenses/LICENSE-2.0) for distribution and use of names and marks.
- The [local npm package](package.md) includes only the approved ES modules, declarations, styles, package metadata, instructions and both license files. It contains no models, HTML pages, installation scripts or dependency declarations.
- Keep [THIRD_PARTY_NOTICES](../THIRD_PARTY_NOTICES) with a distribution. It includes the complete upstream notices for the renderer, importer and media modules. This project has no separate Apache `NOTICE` file.
- Each bundled module, offline HTML demo and MCP widget carries the Apache license and its applicable third-party notices. Modules that include the portrait materials also retain their KeenTools attribution. If your bundler strips comments, deliver the texts alongside the result. Include the Apache license when distributing original source, example pages, CSS, declarations or generated samples separately.
- Imported models, images, color tables and calibration data remain subject to their own rights and permissions. This project grants no rights to third-party marks or personal likenesses. Check those separately before sharing a model or publishing a branded integration.

## What reaches the browser

| Entry | Source and handling |
| --- | --- |
| `three.js` | A shared, tree-shaken build of [Three.js](https://github.com/mrdoob/three.js/tree/r188). Keep this sibling file next to the rendering, format and media entries. It excludes add-ons. The bundled shader chunks reference [LTC area lights](https://github.com/mrdoob/three.js/blob/r188/src/renderers/shaders/ShaderChunk/lights_physical_pars_fragment.glsl.js) and [ACES tone mapping](https://github.com/mrdoob/three.js/blob/r188/src/renderers/shaders/ShaderChunk/tonemapping_pars_fragment.glsl.js). The ray-to-segment calculation carries the [Geometric Tools Boost terms](https://www.boost.org/LICENSE_1_0.txt). The shared runtime also credits gl-matrix for the matrix inverse. The Three.js notices retain the [upstream terms and paper reference](https://github.com/selfshadow/ltc_code/blob/master/LICENSE). The standalone pages and the MCP widget each include their own required subset inline. |
| `core.js`, `viewer.js`, `photo.js` | The shared runtime supplies WebGL rendering, shader chunks and selected helpers. [gl-matrix](https://github.com/toji/gl-matrix/blob/v3.4.4/LICENSE.md) supplies camera and pose math. No optional format or media decoders are required. The emitted public declarations are self-contained. |
| `formats.js` | [Three.js loaders](https://github.com/mrdoob/three.js/tree/r188/examples/jsm/loaders) and [GLTFExporter](https://github.com/mrdoob/three.js/blob/r188/examples/jsm/exporters/GLTFExporter.js) convert local files. The reviewed graph includes FBX, OBJ/MTL, STL, PLY, BVH, VOX, USD, Collada and 3MF readers, with NURBS, geometry, archive and Meshopt helpers. The local Collada importer rejects TGA sources and the build omits its optional TGA decoder. |
| `media.js` | [Three.js add-ons](https://github.com/mrdoob/three.js/tree/r188/examples/jsm) read RGBE HDR, OpenEXR, SPLAT, [KSPLAT](https://threejs.org/docs/pages/KSPLATLoader.html), [SPZ](https://github.com/nianticlabs/spz) and Gaussian PLY. The SOG reader, WebGL splat projection, depth ordering, controls and material preview are original. |
| `settings.js`, `inspector.js` | Original independent panels. These entries carry only the Apache license. The controls use local artwork and system fonts. No icon library, font files, imported presets or LUT assets ship. |
| Standalone pages and MCP widget | The pages embed modules, CSS and a generated sample compressed with a reversible eight-byte delta filter and gzip. Viewer and Match use Orbit 35. Match adds synthetic photographs. Expressions uses the generated portrait. The compact, chunked and ticket-based MCP widgets include the base viewer and an original protocol client. The stream variant adds [host display controls](../examples/mcp-apps/display.js) and [touch styles](../examples/mcp-apps/display.css). All exclude the MCP SDK and Zod. |
| Orbit 35 | [Local generators](../model/) create geometry, lettering, surface maps and vertex shading. The writer uses Node's zlib support for PNG encoding. The GLB embeds the complete Apache-2.0 text in asset extras. |
| Expression Study | [Local geometry generator](../model/expression.mjs) creates a fictional portrait, materials, expression targets and animation with the same GLB writer as Orbit 35. The Apache-2.0 text is embedded in the GLB. No scan or reference image is used. |
| AVIF test input | A [4 × 4 solid gray raster](../tests/fixture.mjs) was encoded losslessly with sharp 0.35.6 for the [model](../tests/viewer-features.spec.mjs) and [media](../tests/media.spec.mjs) browser tests. No encoder code or dependency ships with the viewer. |
| Calibrated demo | [Camera generator](../model/shots.mjs) and [CPU rasterizer](../model/raster.mjs) produce three views of Orbit 35. Camera poses, image patterns and the local [orientation parser](../src/photo-decode.ts) are original work. Image decoding uses browser APIs. |
| Optional validation samples | [Sample identifiers and digests](../tests/khronos.sha256) are kept separately from downloaded models. Check each asset's credits in [Khronos glTF Sample Assets](https://github.com/KhronosGroup/glTF-Sample-Assets) before using or redistributing it. |

### Components inside Three.js

The npm package also contains libraries that have no separate entry in the viewer lock. We checked the following components in the pinned archive. The [reviewed file list](../scripts/three-inputs.mjs) identifies exactly which files may reach each bundle.

| Component | Origin, terms and attribution |
| --- | --- |
| [Earcut 3.0.2](https://github.com/mapbox/earcut/tree/v3.0.2) | The Three.js core build incorporates polygon triangulation code. The notice retains Mapbox's ISC license even when an entry drops triangulation. |
| [fflate 0.8.4](https://github.com/101arrowz/fflate) | The format and media readers include the MIT browser implementation by Arjun Barrett. The notice also retains Photopea's MIT terms for [UZIP.js](https://github.com/photopea/UZIP.js), credited in the source. |
| [Meshopt decoder](https://github.com/mrdoob/three.js/blob/r188/examples/jsm/libs/meshopt_decoder.module.js) | The format module contains JavaScript and inline WebAssembly built from [meshoptimizer](https://github.com/zeux/meshoptimizer) 1.3, MIT, Arseny Kapoulkine. |
| [zstddec 0.3.4](https://www.npmjs.com/package/zstddec/v/0.3.4) | SPZ v4 uses the streaming build in Three.js. It includes Don McCurdy's MIT wrapper and [Zstandard](https://github.com/facebook/zstd) WebAssembly under the three-clause BSD license, credited to Yann Collet and Facebook. The build supplies a module-local base64 adapter so the decoder reads its embedded bytes directly under `connect-src 'none'`. |
| [EXRLoader](https://github.com/mrdoob/three.js/blob/r188/examples/jsm/loaders/EXRLoader.js) | The media notice includes both three-clause BSD texts kept by the loader, for Syoyo Fujita's TinyEXR and Industrial Light & Magic's OpenEXR. These are plain source comments that esbuild omits from legal extraction. |
| [HDRLoader](https://github.com/mrdoob/three.js/blob/r188/examples/jsm/loaders/HDRLoader.js) | The reader credits Bruce Walter's RGBE code at Cornell. The [original release declaration](https://sources.debian.org/src/libpano13/2.9.23%2Bdfsg-1/rgbe.c/) places that code in the public domain. |

The supported distributions use the reviewed subset of Three.js. They exclude the package's example artwork, unrelated decoders and the SculptGL tools. The installed SculptGL license still participates in the package audit. The build downloads no shaders, textures, models or decoders.

The [Three.js core build](https://github.com/mrdoob/three.js/blob/r188/build/three.core.js) also credits [Jeff Ward's UUID generator](https://stackoverflow.com/a/21963136), which [the author publishes under MIT](https://jcward.com/UUID.js). Its triangle distance routine credits section 5.1.5 of [Real-Time Collision Detection](https://realtimecollisiondetection.net/books/rtcd/) by Christer Ericson, Morgan Kaufmann Publishers, copyright 2005 Elsevier Inc. These are upstream acknowledgments. No separate book, example archive or third-party viewer application is distributed.

## Development and test inventory

The [zoom probe](../scripts/zoom.mjs), [transition tests](../tests/transition.spec.mjs), [chat cancellation tests](../examples/mcp-apps/test.mjs) and [stream tests](../examples/mcp-apps/stream-test.mjs) generate test geometry and image patterns from local source using the [fixture writer](../model/pack.mjs). These fixtures are original Apache-2.0 work.

The [root lock](../package-lock.json) contains 41 entries, two runtime packages and 39 development or platform packages. The [MCP Apps lock](../examples/mcp-apps/package-lock.json) contains 16 entries. The initial 49 entries were checked against the public npm registry on 2026-12-17. On 2026-12-21 we checked the eight additions against the registry, verified the archive SHA-512 digests and compared unpacked contents with the Windows x64 installation.

| Root development packages | License and scope |
| --- | --- |
| [@types/three 0.187.0](https://www.npmjs.com/package/@types/three/v/0.187.0), @types/stats.js 0.17.4 and @types/webxr 0.5.24 | MIT, Microsoft. DefinitelyTyped declarations are used during compilation. They stay out of distributed types and JavaScript. |
| @tweenjs/tween.js 23.1.3, fflate 0.8.4 and meshoptimizer 1.1.1 | MIT. Development dependencies of Three.js types. A local test can use the Meshopt encoder to generate input. Runtime fflate and Meshopt come from the Three.js archive described above. |
| @dimforge/rapier3d-compat 0.12.0 | Apache-2.0. The type package references this physics engine. Its prebuilt files and source maps also contain base64-js and tslib helpers. No physics engine, helper or Rapier WebAssembly ships. |
| `esbuild` 0.28.2 and 26 optional `@esbuild/*` packages at the same version | [MIT](https://github.com/evanw/esbuild/blob/v0.28.2/LICENSE.md). We installed `win32-x64` and checked the 25 other archives without installing them. The formats module and all standalone pages include the MIT notice for the small helpers generated to initialize the Meshopt decoder on demand. No tool binary ships. |
| `@playwright/test`, `playwright`, `playwright-core` 1.65.2 | Apache-2.0 with [NOTICE](https://github.com/microsoft/playwright/blob/v1.65.2/NOTICE), [third-party notices](https://github.com/microsoft/playwright/blob/v1.65.2/packages/playwright/ThirdPartyNotices.txt) and six installed license files for bundled matchers, transforms, loaders, registry, utilities and WebP. Browsers and their separate components stay outside the viewer. |
| `typescript` 5.9.3 | Apache-2.0. The [additional notices](https://github.com/microsoft/TypeScript/blob/v5.9.3/ThirdPartyNoticeText.txt) cover material including DefinitelyTyped, Unicode and web platform definitions. |
| `gltf-validator` 2.0.0-dev.3.10 | [Apache-2.0](https://github.com/KhronosGroup/glTF-Validator/blob/2.0.0-dev.3.10/LICENSE). The npm package's `NOTICES` covers the Dart SDK, args, collection, isolate, meta, path, source_span, string_scanner, term_glyph, vector_math, yaml, node_preamble and PrismJS. |

The build tool uses [Go](https://github.com/golang/go/blob/master/LICENSE) and lists [golang.org/x/sys](https://github.com/evanw/esbuild/blob/v0.28.2/go.mod), also under [BSD terms](https://github.com/golang/sys/blob/c0bba94af5f8/LICENSE). Of the 26 platform archives, 23 contain native executables. The other three (`android-arm`, `android-x64` and `openharmony-arm64`) contain WebAssembly plus [Go's runtime scripts](https://github.com/golang/go/blob/master/lib/wasm/wasm_exec.js). Their copyright headers are included in the audit.

The [MCP Apps lock](../examples/mcp-apps/package-lock.json) contains 16 development entries. Only four contribute executable modules to the in-memory [AppBridge test host](../examples/mcp-apps/host.js). Keep [TEST_HOST_NOTICES](../examples/mcp-apps/TEST_HOST_NOTICES) with that fixture. The installed tools and the test host are excluded from the distributable viewer. The tests use the SDK's `app-bridge` entry point. Its optional server and React peers and prebundled `*-with-deps` entry points are unused.

| MCP test packages | Terms and use |
| --- | --- |
| `@modelcontextprotocol/client` and `@modelcontextprotocol/core` 2.5.0, `@modelcontextprotocol/ext-apps` 2.2.0 | Included in the host. The first two declare Apache-2.0 in npm, the third declares MIT. The [SDK](https://github.com/modelcontextprotocol/typescript-sdk/blob/v2.5.0/LICENSE) and [Apps](https://github.com/modelcontextprotocol/ext-apps/blob/v2.2.0/LICENSE) packages carry identical composite terms. They retain MIT for earlier contributions without relicensing consent and use Apache-2.0 for new code. Their separate documentation terms are CC BY 4.0 except for specifications. The fixture preserves the entire upstream text once. |
| `zod` 4.6.7 | Included in the host under [MIT](https://github.com/colinhacks/zod/blob/v4.6.7/LICENSE). See the additional source credits below. |
| `@opentelemetry/api` 1.9.1, `@standard-schema/spec` 1.1.0 | Apache-2.0 and MIT respectively. No JavaScript from either package reaches the host. The fixture credits [Standard Schema](https://standardschema.dev/) for interfaces referenced in the SDK source. |
| `cross-spawn` 7.1.2, `eventsource` 3.0.7, `eventsource-parser` 3.1.1, `jose` 6.3.1, `path-key` 3.1.1, `pkce-challenge` 5.0.2, `shebang-command` 2.0.0, `shebang-regex` 3.0.0 | MIT. No emitted host code. |
| `isexe` 2.0.0 and `which` 2.0.2 | ISC. No emitted host code. |

**Embedded sources need a separate check.** The host's source map identifies SDK internal code and [content-type 1.0.5](https://github.com/jshttp/content-type/blob/v1.0.5/LICENSE) inside the MCP client. The client also contains [Rolldown runtime helpers](https://github.com/rolldown/rolldown/blob/v1.0.0-beta.57/LICENSE) from the [SDK build chain](https://github.com/modelcontextprotocol/typescript-sdk/blob/v2.5.0/pnpm-lock.yaml). The host notices include the full MIT texts, [Rolldown's Rollup and esbuild credits](https://github.com/rolldown/rolldown/blob/v1.0.0-beta.57/THIRD-PARTY-LICENSE) and coverage for the helper emitted by esbuild itself.

[Zod's format checks](https://github.com/colinhacks/zod/blob/v4.6.7/packages/zod/src/v4/core/regexes.ts) cite several external sources. The fixture records the authors, links and applicable [Stack Overflow license versions](https://stackoverflow.com/help/licensing) for referenced answers, plus credits for emoji and phone-number checks. A citation alone does not establish the license of a particular expression. Revisit these sources and any adaptation obligations before repurposing the test host for distribution.

## Rechecking a change

Run these commands from the package directory (`viewer/` in the combined repository). The audit itself is offline.

```sh
npm ci --ignore-scripts
npm run licenses
npm ci --ignore-scripts --prefix examples/mcp-apps
npm run licenses
npm run build
npm run verify:dist
node --test tests/license.test.mjs
```

With a Playwright browser installed, run `npm test --prefix examples/mcp-apps` to build the in-memory host and exercise it against the widget. Run `node examples/mcp-apps/stream-test.mjs` for the separate ticket-based widget. Both tests use local responses.

The build stages files in an empty directory. The [asset checks](../scripts/provenance.mjs) reject unexpected files, directories or links in the distribution and compare the unpacked sample byte for byte with the generated GLB. They check camera JSON, PNG structure and decoded scanlines with both standalone builds. They also verify inline CSP hashes, license notices and the absence of external scripts and stylesheets.

The [audit](../scripts/licenses.mjs) checks both locks even when the optional test dependencies are absent. It pins SHA-256 digests for sorted lock entries, including dependency edges, integrity values and development flags. For installed packages it checks names, versions, license metadata and the relative paths and LF-normalized contents of recognized legal files. It rejects extra packages, changed notices and unreviewed dependencies. The [bundler](../scripts/bundle.mjs) checks which packages contribute bytes, verifies the original bytes of retained Three.js files against the reviewed archive and checks esbuild's extracted legal comments separately.

The build tracks each Three.js export used after tree shaking. The distribution check compares the shared runtime exports with the exact union of named imports and verifies that the emitted declarations refer only to other distributed declarations. It also checks that the standalone pages and MCP widget contain their applicable notices and have no external script or stylesheet dependencies.

When a dependency changes, inspect the npm archive, upstream terms, bundled code, source maps and generated output before updating any digest or package list. Keep original notices with any tools you redistribute. Automated checks cannot determine ownership, discover every embedded source or evaluate the permissions for a new use. This inventory records the reviewed versions and build outputs.

The API index in docs/reference.json is generated from the project's own declarations and distributed under Apache-2.0.
