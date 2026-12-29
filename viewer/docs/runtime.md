<!-- SPDX-License-Identifier: Apache-2.0 -->
# Runtime behavior and measurement

## Choose what to ship

KeenFace Viewer uses the Three.js WebGL 2 renderer. The GLB parser validates local bytes, selects the requested scene and prepares Three.js objects. The viewer controls scheduling, the camera, portrait materials, display transforms and inspection. The host owns network requests, credentials and model selection.

| Integration | Files from `dist/` |
| --- | --- |
| Bundled web application | Install the [local npm package](package.md) and import only the modules in use |
| Host canvas, custom controls | `core.js`, `three.js` |
| Viewer widget | `viewer.js`, `three.js`, `viewer.css` |
| Photo Match | `photo.js`, `three.js`, `viewer.css`, `photo.css` |
| Settings or inspector | Add the corresponding `.js` and `.css` pair |
| More model formats | Add `formats.js` and register its importer |
| Material set, panorama or splat | `media.js`, `three.js` and a separate canvas |
| Iframe | Serve the [frame example](iframe.md) with its enabled modules |
| MCP Apps | Register the contents of `mcp-view.html` as a UI resource in a compatible host. See the [local example](../examples/mcp-apps/README.md) |
| Local field test | Open `KeenFace-Check.html` on the device |
| Offline, no host | Open `KeenFace-Viewer.html`, `KeenFace-Expressions.html` or `KeenFace-Match.html` directly |

Include [LICENSE](../LICENSE) and [THIRD_PARTY_NOTICES](../THIRD_PARTY_NOTICES). All ES modules in an installation must come from the same build. The shared Three.js module exports the subset required by these entry points. Treat it as a build artifact. Applications should use the [public API](api.md) instead of replacing that file with another release.

The loader and media entries add their own dependencies. A basic GLB widget does not import the format converters, Gaussian renderer, settings editor or inspector. Use a single widget entry per embed. A module loader can cache the shared renderer for several widgets on the same origin. Each canvas still has its own WebGL context, resources and limits.

## Rendering and lifetime

- Plain scenes render on load, input and resize. Several changes in one event loop turn normally produce one frame. Entrance, inertia, animated clips, turntables and photo transitions request frames while active. A static view needs no animation loop.
- The initial pose is the one stored in the model. The host or user starts playback. Page visibility pauses continuous motion. The renderer avoids drawing into zero-size canvases.
- A new load cancels pending work, including a replacement started inside an importer's abort handler. The most recent call wins. A superseded load rejects with `AbortError`. Each widget sends at most one final `destroyed` state. During replacement, old and staged GPU resources can coexist. For a visible canvas the viewer checks the first draw before releasing the previous scene. A hidden canvas cannot test its first draw until shown.
- The widget keeps the last successful source for WebGL restoration, including any companion files. On component removal call `destroy()`, drop references to the widget and release host-owned object URLs or thumbnails. To reuse a dedicated core canvas, keep `releaseContextOnDestroy:false`.
- The viewer reports shader, memory and context-loss errors separately. The depth test checks filtered comparison first. The renderer falls back to basic shadow sampling if it works and disables shadows if both tests fail. Skin diffusion and studio reflections require floating-point render targets. Inspect `model.warnings` before relying on optional effects.

Trilinear texture samplers use up to 8× anisotropic filtering, bounded by the device limit. A shared image can have several samplers. Nearest-filtered and single-level samplers keep their own filtering even when an image also supplies a one-channel map.

Rigid instances of one opaque or cutout primitive share draw calls in Material mode. A separate path handles mirrored or sheared transforms, skinned and morphed parts, diagnostics and line overlays. The inspector still exposes individual part visibility. See [pose and shadow behavior](api.md) for normal and tangent updates.

With `WEBGL_multi_draw`, the object profile can draw eight or more distinct opaque triangle primitives that share a material in one command per pass. Each primitive must have only positions, normals and one UV set, with the same indexing layout across the group. Combined buffers and lookup textures are capped at 8 MiB on constrained devices and 16 MiB elsewhere. Ineligible parts keep their ordinary draws.

## Mobile limits

`renderQuality:'auto'` keeps the physical portrait materials on ordinary mobile GPUs. On recognized Android software renderers it uses the compatibility path. The detection looks for SwiftShader, llvmpipe or Software Rasterizer when renderer information is available. If Android hides that information, the first load runs a 256 × 256 offscreen shader. After a warm-up, two of three draw and readback times of 8 ms or more select compatibility for that context. This timing includes synchronization and can vary with device load. The viewer stores no renderer identifier or timing samples. Embedders can explicitly select `'compatibility'` or `'full'`.

On Android, iPhone, iPad, coarse pointers and devices reporting at most 4 GB of memory, the normal texture cap is 2048 pixels per side. The viewer also uses smaller shadow maps and a half-resolution refraction pass. Under sustained slow motion, `adaptiveQuality` can reduce the backing buffer and temporarily skip diffusion. A settled frame restores the configured resolution. For software rendering, try `antialias:false` when creating a viewer on a new canvas. It can speed up motion but leaves more visible edges, particularly on wireframes. The default requests antialiasing. The compatibility path uses Lambert lighting, simple Clay, one-pixel native wire lines, at most 640,000 backing pixels and a device ratio of at most 1. It omits shadows, refraction, diffusion and environment reflections. Morphs, clips, maps and inspection remain available.

```js
const viewer = createViewer(host, {
  maxTextureSize: 2048,
  imageConcurrency: 1,
  pixelRatio: 1.5,
  renderQuality: 'auto',
  adaptiveQuality: true
})
const model = await viewer.load(file)
console.log(model.quality, model.warnings)
console.log(model.uploadedTextures, model.textureBytes / 1024 ** 2)
```

`textures` and `pixels` describe source usage. The viewer shares byte-identical image data where filtering and color-space requirements match. It can store a single scalar channel as R8 when the other channels are unused. Packed metallic/roughness maps retain both channels when the material needs them. A failed scalar conversion falls back to RGBA.

`textureBytes` is an estimated allocation for uploaded **model textures**, including each mip level. It excludes geometry, animation data, source files, decoders, staging copies, color tables, shadow maps, environment lighting, multisampling, driver alignment and browser memory. A smaller uploaded texture cannot guarantee that a large source image can be decoded on a phone. Prefer a smaller source asset for low-memory hosts.

## Check a device

Build once. Open `dist/KeenFace-Check.html` in the browser you are testing. If the file manager shows a static preview, serve the unmodified HTML from a trusted host and open it directly in the browser. The page embeds Expression Study, the GLB renderer and styles. Its content security policy blocks network requests from the page. Select a self-contained GLB to test a different asset. No importer or server is needed for the sample.

1. Record the device, operating system, browser version and power mode separately. Keep the tab visible and the orientation and window size fixed. Allow the device to cool before comparing builds.
2. Run the same clip and appearance on each build. Compare the selected quality, drawing buffer and texture limit before comparing rates. Repeat after a warm-up. Exclude runs interrupted by a tab switch or resize.
3. Inspect the skin and eyes in Material. Check both eyelids on a texture-free head in Clay. Watch whether the mouth shadow follows the jaw and whether edges stay attached in Wireframe. A dark frame can be a valid artistic choice. A pixel check cannot diagnose a driver defect or verify an entire animation.
4. Save the JSON on the device. It contains measurements without the GLB or file name. Review it before sharing. Repeat on physical hardware even if a simulator succeeds. For Android, test both Chrome and Firefox on the affected GPU family.

## Measurements for the Three.js migration

The download sizes reflect the current build. The timing tables below record the original migration benchmark. Those measurements used Windows, an NVIDIA GeForce RTX 2080 SUPER, ANGLE D3D11, Chromium 159.0.8154.6, Node 26.13.1 and device pixel ratio 1. Browser caches, graphics drivers, background activity and power management can change the results.

### Download size

Gzip level 9, summed across the listed files. The first three entries each include the shared Three.js module. Optional entries add to the selected base. Model downloads are separate.

| Files | Gzip |
| --- | ---: |
| Core with renderer | 226.7 KiB |
| Viewer with renderer and CSS | 247.6 KiB |
| Photo Match with renderer and CSS | 259.0 KiB |
| Settings and CSS | 10.7 KiB |
| Inspector and CSS | 17.4 KiB |
| Format importers | 104.9 KiB |
| Media module | 85.2 KiB |
| Viewer with renderer, CSS, settings, inspector and format importers | 380.5 KiB |
| Self-contained MCP widget, default configuration | 233.2 KiB |

The shared renderer accounts for 160.4 KiB. A host that needs only the basic widget can keep the importers and editors out of the initial page.

### First draw, replacement and movement

The built-in Orbit 35 GLB has 66,542 triangles. First draw includes parsing local HTML, executing scripts, decoding the sample and issuing a GPU batch. Core replacement loads the same GLB again on an existing canvas. The completion column adds the wait for a WebGL fence.

| Median of seven loads at 800 × 640 | Submission | Completion |
| --- | ---: | ---: |
| Viewer page to first draw | 244.6 ms | 309.6 ms |
| Match page to aligned draw | 325.3 ms | 335.2 ms |
| Reload Orbit 35 in Core | 44.1 ms | 54.8 ms |

Movement used a fixed pose, a moving camera and 80 GPU timer samples per cell after warm-up. Each pair is the median and 95th percentile GPU time per frame in milliseconds. These measurements exclude CPU work, display latency and animation playback. Both models stopped drawing at rest. Expression Study has 84,016 triangles.

| Mode and backing resolution | Orbit 35 median / p95 | Expression Study median / p95 |
| --- | ---: | ---: |
| Material, 800 × 640 | 0.891 / 0.926 | 1.225 / 1.540 |
| Material, 1920 × 1080 | 1.558 / 3.654 | 1.433 / 3.402 |
| Clay, 800 × 640 | 1.090 / 1.128 | 0.527 / 0.963 |
| Clay, 1920 × 1080 | 2.205 / 2.229 | 1.492 / 2.068 |
| Wireframe, 800 × 640 | 0.462 / 0.474 | 0.352 / 0.355 |
| Wireframe, 1920 × 1080 | 0.842 / 0.895 | 0.494 / 1.096 |

### Model texture storage

The synthetic stress scene uploaded 9 textures for 11 logical slots after sharing identical data. At the original resolutions (up to 4096) the estimated texture storage was 252 MiB. A 2048-pixel edge limit reduced the estimate to 92 MiB. First-load fence completion took 1.24 s at the original size and 1.81 s with downsampling in one run each. Both runs drew 61 requested movement frames, returned no WebGL errors and drew zero idle frames. This workload checks large maps and allocation behavior. It has only six triangles.

## Reproduce the checks

Build first with `npm run build`. These commands exercise generated data without a model service.

```sh
npm run measure -- --sizes
npm run measure
npm run stress
npm run stress -- --edge=2048
npm run samples -- --generated
node scripts/zoom.mjs
node scripts/motion.mjs
```

The size report includes raw, gzip and Brotli bytes for separate assets and common combinations. A basic widget is the sum of the viewer, shared renderer and CSS. The standalone downloads include their own models, importer code, notices and controls.

The load benchmark uses a local offline page, a warm-up and seven measured loads. Submission measures CPU time to issue work. A WebGL fence bounds GPU completion. Neither number measures network latency or the display refresh. Motion samples use animation frame intervals. The stress fixture has 11 logical textures, 77,594,624 source pixels and six triangles. It exercises texture allocations and the 51-slot morph structure without attempting to model portrait shading cost.

The zoom check looks for unstable pixels and render-target reallocations. The GPU timer check requires `EXT_disjoint_timer_query_webgl2`. Set `KFV_MODEL` to `dist/expression-study.glb` for the animated portrait. The script reports GPU time for a moving camera with a stationary pose. Attribute results to a specific browser, GPU, resolution, model and quality. Validate visible pixels and controls on the target device before drawing conclusions from timing.
