# Viewer API and inputs

SPDX-License-Identifier: Apache-2.0

## Choose an entry point

Use ES modules from `dist/`. Choose one of the model APIs below for each embed. Each row includes the preceding JavaScript API. Keep `three.js` beside the entry module, and keep the `.d.ts` files together for TypeScript. The build supplies its own shared Three.js runtime. No global, import map or additional npm installation is needed on the host.

Add the [inspector](inspector.md), [local format importers](formats.md) and settings editor independently. The [media module](media.md) has its own canvas API for material previews, panoramas and Gaussian splats.

| Import | Mount | Styles |
| --- | --- | --- |
| `createCore` from `core.js` | A dedicated canvas with a CSS size and your own controls. Add `tabindex="0"` for keyboard navigation. | None |
| `createViewer` from `viewer.js` | A sized HTML container, controls and programmable appearance | `viewer.css` |
| `createPhotoViewer` from `photo.js` | Same widget plus calibrated photo comparison | `viewer.css` and `photo.css` |

```js
import { createViewer } from './dist/viewer.js'
import { mountSettings } from './dist/settings.js'

const v = createViewer(container, {
  openFile: true,                 // Optional local picker and drop target
  settingsPanel: mountSettings,   // Optional gear, also link settings.css
  positions: { reset: 'top-right', shading: 'left' },
  appearance: { background: '#212121' }
})
const model = await v.load(glbBytes)
if (model.modes.includes('roughness')) v.setMode('roughness')
```

Omit the settings import and option to leave the editor out of the bundle. Both widgets default to 3D without a file picker, drop target or settings panel. Set `controls:false` to hide navigation and shading controls, `fullscreen:false` to skip probing fullscreen permission, or `showInfo` to override the file caption (defaults to `openFile`). The deprecated `branded` flag is ignored. The widget appends its own root and removes it on `destroy()`.

Control size follows the shorter side of the host content box in CSS pixels. At 0, 260, 700, 1200 and 1800 px the initial button sizes are 32, 40, 48, 56 and 68 px. Coarse pointers get 36 and 44 px on the first two steps. A margin around each threshold prevents flicker on resize. In a compact portrait embed, view controls can move to the free lower-left corner to keep the texture maps visible. The rail folds maps into a menu if they still do not fit. Aim for at least 240 × 180 px and set an explicit container height. Override `--kf-background` on the host for a custom default.

### Place controls

Both widgets accept `positions` at mount. `v.setPositions({ ...v.positions, reset: 'left' })` replaces the overrides while preserving the other choices. Pass `null` or `{}` to restore the standard layout. The read-only `v.positions` snapshot contains only overrides. No model reload or draw is needed.

- Anchors are `top-left`, `top`, `top-right`, `right`, `bottom-right`, `bottom`, `bottom-left` and `left`. A single edge name means its midpoint.
- Place `open`, `settings`, `inspect`, `reset` (four corners), `help`, `fullscreen` (arrows) and `info` independently. Use `shading` for the whole right rail. Individual `wireframe`, `solid`, `textured` and `maps` overrides take precedence.
- `view` moves the 3D/2D switch. `photos` moves the strip or number picker. The divider stays on the split.
- [`references`](#reference-images) accepts any anchor or a position to the left or right of another tool.
- Tools sharing an anchor group together. Crowded groups wrap to nearby free space. The photo strip scrolls, maps can fold into a menu and the caption can hide. The standard compact layout is the fallback if the overrides cannot fit. Positions do not enable disabled controls.

### Options shared by all entries

| Option | Default and behavior |
| --- | --- |
| `appearance` | Initial [wireframe](#wireframe) settings in core. Widgets accept the full appearance patch. |
| `lighting` | Partial lighting values. Widget `appearance` overrides these on matching fields. |
| `interactive`, `wheel` | `interactive:false` disables canvas gestures, focus and shortcuts. Explicit buttons remain available. Wheel requires focus in widgets, always active in core. Choose `'focus'` or `'always'`. |
| `entrance`, `inertia` | Portrait arrival off, short orbit glide on. Reduced motion suppresses both. An explicit load view skips arrival. |
| `pixelRatio` | Device ratio cap, default 2, clamped to 0.5–3. The drawing buffer also fits 4 million pixels and 8192 per side. |
| `importers` | Optional array of `ModelImporter` objects. GLB is built in. See [formats](formats.md) for standard addons, codecs and custom adapters. |
| `imageConcurrency` | Automatic, or 1 or 2 simultaneous image decodes. Use 1 for limited memory. |
| `maxTextureSize` | Maximum uploaded texture edge, 1–8192 px. The default is 2048 px for mobile platforms, coarse pointers or a reported device memory of 4 GB or less, 8192 elsewhere. The WebGL limit always applies. |
| `antialias` | Request browser multisampling on a new WebGL context. Defaults to true. Set false before mounting to save work on slower devices, at the cost of more visible edges. Reusing an existing canvas context preserves its original attributes. |
| `renderQuality` | `'auto'` uses the full materials except on recognized Android software renderers and masked Android GPUs that fail the timing check. `'compatibility'` requests simpler lighting, no shadows, diffusion or refraction, a device ratio cap of 1 and at most 640,000 backing pixels. `'full'` bypasses automatic selection. See [runtime behavior](runtime.md). |
| `adaptiveQuality` | On by default on the same constrained devices. Sustained slow motion can use 75% or 50% of the backing resolution. At 50% the skin diffusion pass pauses. The viewer requests one full-resolution frame after 200 ms of rest. Set `false` for a fixed resolution. |
| `padding(width,height,profile?)` | Return `{top,right,bottom,left}` in CSS pixels. The third argument identifies the active framing (`'portrait'` or `'object'`) on each load or resize. Two-argument callbacks still work. |
| `onChange(state)`, `onFrame(bounds)` | Observe model, mode, loading, error and destruction, or a submitted frame with `{x,y,width,height,pivot?}` in canvas CSS pixels. Widgets defer their initial idle notification to a microtask and skip it if state has changed. A draw callback does not guarantee GPU completion. |
| `mapPreviews(model,tiles,sources)` | After load, `tiles` maps each channel to its primary canvas. `sources` (`MapSources`) lists every distinct image per channel, even with `controls:false`. |
| `releaseContextOnDestroy` | True for widgets, false for core. Enable only if discarding the canvas. |

## Load and navigate

`await v.load(fileOrBytes, options?)` accepts a `Blob`, `File` or `ArrayBuffer`. Keep URLs, authorization and downloads in your host. A buffer is copied on entry. The viewer keeps the last successful source for WebGL recovery. A new load or destruction aborts pending work with `AbortError`. If validation, image preparation or the first visible GPU draw fails during loading, the viewer keeps the previous scene. A hidden container defers drawing until it has a size. A shader link failure reports `shader` and an allocation failure reports `memory`. A restored WebGL context reopens the last source and restores the camera, lens, inspection settings, part visibility, playback and morph weights.

- For a model with companions, pass `{ files: companionFiles }`. For a nameless buffer use `{ format: 'obj' }` or another installed extension. Read `v.formats` to populate a picker. The format is inferred from a File name when possible.
- Load options include `name`, `view:{yaw,pitch,zoom,fov}`, `center`, `profile:'auto'|'object'|'portrait'`, `wireframe:'auto'|'triangles'` and `primitives`. Yaw and pitch are degrees. An upright portrait faces +Z with +Y up and opens at 30° yaw. Use `profile:'object'` to bypass portrait detection.
- The returned `model` includes `name`, `format`, `profile`, `quality`, `specularChannel`, `bytes`, `vertices`, `triangles`, `textures`, `pixels`, `modes`, `partial` and `warnings`. Geometry counts include instances. `triangles` counts rendered triangles. Optional `sourceTopology` reports source triangle, quad and n-gon counts from OBJ, FBX or PLY, separately from estimated wireframe pairing. `pixels` measures base pixels at source resolution including separate color/data texture allocations. `uploadedTextures` and `uploadedPixels` count actual uploads after resizing and sharing. `textureBytes` estimates model texture storage including mipmaps, excluding geometry, driver overhead, render targets, the studio environment and transient copies. Inspect `v.model` (initially null), `mode`, `canvas`, `camera`, `loading`, `error`, `frames` and `destroyed`.
- Drag or use arrows to orbit without roll. Pinch, scroll or press +/− to zoom. The four-corner button, double-click, R or Home restores the load view. Keys 1/2/3 select Material, Clay or Wireframe. With the canvas focused, W toggles a wire overlay on the current 3D surface, X separates parts and F enters fullscreen. In a calibrated 2D view W focuses the photo divider. I opens the optional inspector. Use Tab, arrows, Enter and Escape on controls.
- `rotate(yaw,pitch)` takes deltas. `pan(dx,dy)` and the optional anchor of `zoom(ratio,x?,y?)` use canvas fractions from center, positive right and down. Omit the anchor for centered zoom. Zoom spans 0.2–8 for objects, 0.625–8 for portraits. `reset()` preserves shading. `resize()` schedules a frame. Size changes are observed automatically.
- Call `setDirection('front')`, `'back'`, `'left'`, `'right'`, `'top'` or `'bottom'` to align the 3D view and clear the pan. `setFOV(35)` sets the vertical field of view at 1× zoom, in degrees from 10 to 90. The camera moves along the view axis to preserve the framing at the pivot plane where possible. Read `v.fov`, call `setFOV('auto')` for automatic framing or `reset()` for the opening lens. A calibrated photo retains its own camera.
- See [inspector controls and API](inspector.md) for playing, pausing and seeking clips, resetting poses and morphs, visibility, exploded views, turntables, rig overlays and UV inspection. These methods work without the panel.
- `destroy()` is idempotent. It aborts work, disconnects listeners and releases GPU resources. Stop retaining any preview canvases in your host.

### 3D orbit center

All three entry points export the TypeScript type `Center = 'auto' | 'origin' | readonly [number, number, number]`. Use `LoadOptions.center` for the opening orbit or `v.setCenter(center)` once a model has loaded. In the optional settings panel and both offline demos, use **Settings → Scene → 3D orbit center**.

| Choice | Pivot |
| --- | --- |
| `'auto'` (default) | Midpoint of the transformed scene bounds. Portrait framing keeps the GLB origin when its distance from that midpoint is less than 27.5% of the longest span. |
| `'origin'` | World `[0, 0, 0]`, even for a translated or scaled root node. |
| `[x, y, z]` | A point in the original GLB world axes and units, after node transforms and before viewer normalization. Transform a mesh-local landmark into world space first. |

```js
await v.load(glbBytes, { center: 'origin', view: { yaw: 20 } })
v.setCenter([0, 0.12, -0.02])
v.rotate(15, 0)
const choice = v.center       // [0, 0.12, -0.02]
const point = v.centerPoint   // resolved world coordinates, also available in auto
// Later, use v.reset() for yaw 20 with the same pivot,
// or v.setCenter('auto') to resume the standard orbit.
```

**Controls.** Point starts at the current pivot. Focus an axis to see its full value. Editing one coordinate preserves the other two at full precision.

**Framing.** Upright portraits use a 40 mm lens on a 24 mm high gate by default. For Auto at zoom 1, the camera reserves room for a full turn at the opening pitch, including the back of the head. It measures horizontal slices of the original pose once. The distance and lens shift stay fixed as you turn. A custom zoom, pan, pitch change, expression or off-center pivot can move parts outside the fitted area.

Selecting an explicit point anchors it in the current view without reloading geometry. Dragging around a distant point can swing the model out of frame. The camera adjusts depth clipping as it turns and backs away if it would pass through the model. Use R, Home or `reset()` in 3D to recover the opening pose. Returning to Auto restores standard framing at the current angles, pan and zoom.

**State.** `v.center` is the selected value and `v.centerPoint` is its resolved world position. Tuples are frozen copies. Without a model these getters return `'auto'` and `null`. A successful replacement defaults to Auto. Failed or superseded loads and WebGL recovery preserve the active choice. Setting a center in 2D affects the next 3D view only. It leaves calibrated cameras, the divider, lights and appearance presets alone. Resetting appearance leaves the center unchanged.

**Projection.** For a host overlay, read `bounds.pivot` in `onFrame`. Its `{x,y}` uses CSS pixels from the top left of the canvas, positive right and down. Values can lie outside the canvas. The property is absent in calibrated views, during camera travel and for a pivot on or behind the camera plane. The other bounds describe the framing rectangle.

**Validation.** Supply exactly three finite numbers in a regular array. The normalized displacement from the automatic center must be below 10²⁰ units (the longest model span is 2). Invalid input raises `ViewerError` with code `center` and preserves the previous choice. Calling `setCenter` before the first successful load raises `mode`, and after destruction raises `disposed`.

### Materials and geometry

Use `v.setMode(id)` with an ID from `model.modes`. Every load starts in `textured` (Material). `solid` is Clay and `wireframe` shows visible edges. For any triangle mesh, `unlit` combines the base color factor with vertex colors and the color map in linear space before display. `normals` shows the camera-space geometry normals before tangent-space texture perturbations. The [inspector](inspector.md) lists these alongside the available texture channels. The same Three.js renderer, lighting and shading controls apply to every imported model. Portrait parts can use skin diffusion, eye refraction, cornea highlights and teeth shading. On a failed hardware depth comparison the renderer tests basic depth sampling. If both tests fail, it disables shadows. Missing floating-point render targets disable diffusion and studio reflections. Check `model.warnings` for fallback details. Idle scenes do not redraw.

In full quality Clay uses a neutral highlight roll-off. It estimates ambient occlusion per vertex for suitable meshes in their original pose, even when the file has unused blendshapes. Changing a shape, hiding a part or separating parts switches to the current depth buffer. Restoring the original pose and visible parts reuses the bake. Animated or skinned meshes, large meshes and large areas of long, thin, flat triangles use depth from the start. This estimate depends on what the camera sees. Material preserves authored vertex colors, including baked shadows.

| Map IDs | Texture data |
| --- | --- |
| `baseColor`, `emissive`, `specularColor` | RGB |
| `normal`, `normalRGB` | Object-space relief and raw tangent-space RGB. Select Normal twice on portraits. |
| `roughness`, `metallic` | G and B of the metallic-roughness map. A zero metallic factor hides Metallic. |
| `occlusion`, `specular` | R for occlusion. Specular uses the glTF alpha weight or a selected red channel. |
| `clearcoat`, `clearcoatRoughness`, `clearcoatNormal` | R, G and raw RGB respectively, including transparent cornea shells |

`specularChannel:'auto'` uses red for AVIF skin maps in the portrait profile and alpha otherwise. Use `'red'` or `'alpha'` to force a convention. `auxiliaryLines:'auto'` omits line primitives in portraits with triangle surfaces. Choose `'show'` for explicit edges or `'hide'` for meshes without line guides.

Hover or focus a channel swatch to browse its source images. Clicking or tapping the swatch still selects the 3D diagnostic. A tap also keeps the gallery open. Scroll either way with the wheel, swipe the strip or page with its arrows. Select a thumbnail for a larger flat view and the original resolution. The arrows and swipes now move one image at a time. Browsing leaves the material, camera and photo divider unchanged.

With a swatch focused, press Tab to enter the strip. Use Left, Right, Home or End to pick an image, then Enter or Space to enlarge it. Escape or the close button returns to the strip and then to the swatch. Clicking or focusing outside dismisses the gallery.

Previews preserve source proportions and isolate packed components. Two-dimensional images precede single-row or single-column palettes. Within each group, estimated surface coverage determines priority, with less weight for translucent parts. Gray marks missing maps in partial views. An omitted metallic factor defaults to 1.

For a custom gallery, `const maps = sources.get('baseColor')` gives `count` and `at(i, maxEdge?)`. Indices start at zero. Each call returns a fresh canvas from the largest existing GPU mip that fits the requested long edge. The bound is a positive integer in pixels, defaults to 96 and is capped at 1024. Use `maps?.at(i, 1024)` for a detail view. Only thumbnail pixels are cached. No image is decoded again. Invalid arguments and unavailable previews return `undefined`. Readers expire on replacement, context loss or destruction. Restoration supplies new readers. Already returned canvases remain yours.

The load option `normalY` defaults to `'auto'`. Ordinary surfaces and authored tangents use [glTF +Y](https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html#meshes). For portrait surfaces without tangents, auto preserves the original derivative shading and green-channel inversion. Choose `'up'` for standard +Y throughout, or `'down'` for −Y maps. This affects relief only. The raw RGB diagnostic always shows the stored image.

In compatibility mode the viewer draws native one-pixel lines. Their color and opacity remain adjustable, while wide strokes and colored facial guides need the expanded line path.

For known geometry, `primitives` accepts unique zero-based `{mesh,primitive,surface?,quadPairs?}` records. Surface hints are `surface` (standard material), `skin`, `eye`, `cornea` or `mouth`. Supply a `Uint32Array` of adjacent triangle ordinal pairs per primitive to hide known diagonals. An empty array keeps every edge. Otherwise the viewer estimates pairs and facial guides geometrically. Inference cannot guarantee original quads. `wireframe:'triangles'` forces all edges. Read `v.wireframe` after the first wire draw for `provided`, `inferred` and `fallback`.

For portraits with empty `eyeLook*` position targets on the cornea, the viewer uses the matching target of the nearest eye with the same skin binding. When the triangle order and texture coordinates match, it transfers the eye displacement into the shell's local space. Otherwise it fits a rigid rotation and translation to the eye motion. This correction runs in memory. It preserves nonzero authored cornea deltas and never rewrites the input file. Mark the shell as `surface` in `primitives` to opt out.

### Play animations

`createCore`, `createViewer` and `createPhotoViewer` expose the same animation controls. After loading, read `v.clips` for names and durations in seconds. Call `v.play(index)` to start a clip or `v.setClip(index)` to pause at its first sample. Indices start at zero. `v.seek(seconds)` clamps to the current timeline and preserves the playing state. Call `v.pause()` first to inspect a pose. `v.play()` resumes the selection and restarts it at the end. Use `v.setLoop(boolean)` and `v.setSpeed(multiplier)` to adjust playback. Speed ranges from 0.05 to 8.

If `v.canPlayAll` is true, `v.playAll()` starts a [group of clips that target different nodes](inspector.md). A second call resumes the current group. The longest member sets the duration, and shorter clips hold their last pose. Check availability before calling `playAll()` because a model with no compatible pair raises an animation error. Select a single clip or call `v.restPose()` to leave the group. The latter restores the original transforms and morph weights.

Position-only morphs use the change in the local triangle normals to rotate the original shading normals. When some active targets supply normals, the viewer uses those contributions as the reference for the others. If the mesh has no normals, it computes them from the posed geometry. The tangent fallback uses the current UV basis and preserves handedness. Supplied maps stay fixed to the UVs. A blink can still reveal a painted crease in a color or normal map. For a geometry check use Clay with `material.normalStrength: 0` on an untextured mesh and inspect `normals` separately.

Clip playback follows elapsed visible time, including slow frames. Hiding the document or collapsing the canvas pauses the clock.

Read a fresh `v.playback` snapshot for `playing`, `time`, `loop`, `speed` and `clip`. The clip index is −1 when the model has no clips. In a group, `clip` identifies the longest member and `activeClips` lists the selected indices in file order. Single-clip snapshots omit `activeClips`.

### Read UV coordinates

`v.getUV(partIndex, uvSet, includePreview?, channel?)` returns a fresh layout for the requested part and UV set, or `null` when unavailable. Each layout contains raw `uv` pairs, optional triangle `indices` and a list of compatible `channels`. Omitting `channel` selects the first available map, with base color first. Set `includePreview` to `true` for a local thumbnail.

A mapped layout includes `textureGroup`, an opaque numeric ID for the combination of source image and affine placement. Two parts with the same ID share an image and placement, even if they use different materials. Zero is a valid ID. If this UV set has no matching map, the layout omits the ID. Treat each such part independently. Compare IDs only within the same loaded scene and refresh them after replacement or context restoration. The ID carries no image name or URI.

When the selected map uses a nonidentity transform, `transform` supplies `[a,b,c,d,e,f]`. It maps `(u,v)` to `(a*u+c*v+e, b*u+d*v+f)` before wrapping. Use `v.getUV(0,0,false,'baseColor')` to inspect the group and transform without a pixel readback. The [inspector](inspector.md#read-the-uv-layout) can show either space.

### GLB limits

The default scene of a [binary glTF 2.0 file](https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html#glb-file-format-specification) must be self-contained. Supports points, lines, triangles, strips, fans, indexed or sparse attributes, transforms, vertex color, two UV sets, embedded PNG/JPEG/WebP and browser-supported still AVIF, alpha modes, metallic-roughness, unlit, IOR, specular, clearcoat, emissive strength, texture transforms and quantized attributes. Skinning and morphs start at the stored pose. The player reads translation, rotation, scale and weight tracks with STEP, LINEAR or CUBICSPLINE interpolation. Use `play()` to start playback. Optional AVIF can fall back to an embedded standard image when the browser lacks a decoder. [Install the format module](formats.md) for external local files, Meshopt or host-provided Draco and KTX2 decoders. Unsupported required extensions fail.

The exported `limits` include 192 MiB GLB, 16 MiB scene JSON, 8192 nodes, depth 96, 4096 draws, 4M vertices, 12M indices, 320 MiB decoded accessors, 96 MiB wire buffers, 128 images and 100,663,296 base texture pixels. Each texture edge is capped at 8192 or the device limit. Peak memory can be higher during replacement, decoding, mip generation and rendering. Apply smaller host limits for constrained devices.

## Appearance and presets

Both widgets expose a frozen `v.settings` snapshot, `setSettings(patch)`, `resetSettings()`, `exportSettings()` and `importSettings(jsonString)`. Pass the same patch to the constructor as `appearance`. Use `onSettingsChange(settings)` at mount to observe API and panel edits, including local background changes. Read `v.hasBackgroundImage` separately. All entries including core expose `lighting`, `setLighting(patch)` and `resetLighting()`.

```js
v.setLighting({ exposure: -0.5, key: { color: '#ffead8', size: 25 } })
v.setSettings({ toneMapping: 'neutral', saturation: 0.9, wireframeColor: '#44bfff' })
v.setSettings({ material: { normalStrength: 0.8, scatterMix: 0.65 } })
v.setSettings({ studio: { environment: 'dark', reflections: 0.6, floor: true } })
v.setLUT(await cubeFile.text())             // null removes the table
await v.setBackgroundImage(imageFile)     // null removes the image
const saved = v.exportSettings()
v.resetSettings()
v.importSettings(saved)
```

**Light.** Lamps move with the camera. Azimuth in degrees spans −180…180, positive to the right from the camera. Elevation spans −90…90, positive up. Distance is 2–50 in normalized scene units. Intensity is 0–200 in relative units. Apparent diameter `size` is 0–90°. Each lamp defaults to `color:'#ffffff'` and `shadow:1` (0–1). `exposure` is −3…3 EV and `ambient` is 0–2, both initially zero.

| Lamp | azimuth | elevation | distance | intensity | size |
| --- | ---: | ---: | ---: | ---: | ---: |
| `key` | 15 | 7 | 7.6 | 52 | 21 |
| `fill` | −30 | 0 | 7 | 17.5 | 10 |
| `rim` | −144 | 17 | 6.6 | 8 | 10 |

**Studio.** In widgets, `studio.environment` selects `'off'` (default), `'dark'` or `'light'`. Both studios generate a reflection map locally. The light studio also uses a pale backdrop when no explicit color or image is present. `power` scales all lights and the active environment (0–2, default 1). `reflections` scales the environment contribution and the ground reflection (0–1, default 0.7). `floor:true` adds a shadow-receiving plane below the initial model bounds in Material view. It reflects the current opaque and cutout geometry at reduced resolution. Glass, skin diffusion and inspection overlays are omitted from this pass. The floor is off by default and hidden in registered photo overlays. Environment reflections need full quality and a half-float render target.

**Material.** The `material` object tunes the shaded surface without changing the source maps. `normalStrength`, `roughnessScale`, `metallicScale` and `specularGain` multiply authored values (0–2, default 1). The skin pass uses `scatterMix` (0–1, default 0.85) and `scatterRadius` (0.01–2, default 0.35). `corneaCoat` controls the clear eye shell (0–1, default 1). All fields are optional in a patch. Reset restores the defaults.

**Color.** Lit Material uses exposure and `toneMapping` set to `'neutral'` ([PBR Neutral](https://github.com/KhronosGroup/ToneMapping/blob/main/PBR_Neutral/README.md#pbr-neutral-specification)), `'linear'` (clip) or `'reinhard'` (per channel), then sRGB encoding. Unlit material bypasses lighting and tone mapping. In display sRGB, `contrast` around 0.5 (0–10) and `saturation` (0–2), both initially 1, precede the optional LUT. Grading leaves alpha, Clay, Wireframe, diagnostics, photos, backgrounds and controls alone.

**LUT.** `setLUT(text)` reads a single Adobe/IRIDAS `.cube` up to 16 MiB. Use `LUT_1D_SIZE` 2–65,536 with linear interpolation per channel, or `LUT_3D_SIZE` 2–65 with red varying fastest and trilinear interpolation. Use RGB rows in display sRGB. Values must be finite within ±65,504. Inputs clamp at `DOMAIN_MIN` and `DOMAIN_MAX` (default 0 and 1 per channel, minimum span 0.000001). GPU storage is half float. No log conversion, shaper stacks or video-range conversion. Comments, title and filename are discarded.

**Background.** Set `background` to `'#rrggbb'`, `'transparent'` or null for the host default. A local still JPEG, PNG or WebP (≤16 MiB, 16,777,216 pixels, 8192 per side) covers the backdrop. Read `hasBackgroundImage` to check it. Setting `background` explicitly, resetting or importing a full preset removes any local image. Reattach it separately if needed.

**JSON.** Copy and Export produce the same UTF-8 JSON. Paste and Import apply it atomically. Clipboard denial offers a manual text fallback. The full object requires `version:1`, `lighting`, `material`, `studio`, `toneMapping`, `contrast`, `saturation`, the four wireframe fields below, `background` and `lut`. The latter is null or `{dimension,size,min,max,data}` with three-element domain arrays and base64 little-endian float32 RGB triples. Presets are capped at 5 MiB. An older v1 preset with only `wireframeColor` for the mesh restores all three stroke defaults. Earlier v1 presets that omit material or studio settings restore the corresponding defaults. Complete legacy lighting objects change only lighting. Partial presets and invalid or unknown fields fail before application. JSON excludes the layout, model, camera, photographs, background image, paths and URLs.

### Example presets

The browser build includes three optional, complete settings files generated by [lighting-presets.mjs](../model/lighting-presets.mjs). Both work with **Settings → Import** and `v.importSettings()`. The npm tarball leaves example files out. To use one in your app, copy the JSON file from the browser build or export your own.

| File | Use |
| --- | --- |
| `portrait-soft.json` | A warm, broad key light from one side with cool fill and rim lights. Use the portrait profile for skin and cornea shading. |
| `portrait-fast.json` | Keeps the three lights and key shadow. Skips skin diffusion, fill shadows and rim shadows. Test fine details around the eyes and mouth. The preset does not shrink textures or change the device quality policy. |
| `product-dark.json` | A dark studio with reflections for metal, coated and painted objects. Reflective environments require full rendering quality and floating-point targets. |

```js
const saved = v.exportSettings()
v.importSettings(await presetFile.text())  // A local JSON File.
// For a Raw scan, reapply any model-specific overrides after a full import.
if (rawScan) v.setSettings({ material: { metallicScale: 0 } })
// Restore the previous appearance on request.
v.importSettings(saved)
```

Applying a preset replaces the appearance, including wire styling, color grading and the background color. Use `v.setSettings()` to patch individual values. The model, pose, selection and camera stay unchanged.

### Wireframe

Open **Settings → Scene → Wireframe** in either demo. All three entry points accept these fields in `appearance` and `v.setSettings(patch)`. Read the frozen base values in `v.settings`. In core, `v.resetSettings()` resets just these four fields.

| Field | Default | Effect |
| --- | --- | --- |
| `wireframeColor` | `null` | Automatic strokes and colored guides, or one `'#rrggbb'` color. |
| `wireframeOpacity` | `0.72` | 0–1. Zero hides every line and keeps the background or photo visible. |
| `wireframeWidth` | `1` | 0.25–4× the original stroke width. |
| `wireframeAdaptive` | `true` | Thinner, fainter lines when zooming out and a gentle increase when zooming in. Choose **Fixed** (`false`) to keep the base settings. |

Adaptive uses the loaded 3D zoom, including a custom `view.zoom`, or 1× in a calibrated photo. Resetting the view returns to that scale. Masked, blended and very large meshes use native lines. Adaptive estimates their overlap from the projected mesh size. When the driver limits line width, opacity approximates the requested coverage.

## Reference images

Both `createViewer` and `createPhotoViewer` accept `references?: readonly Blob[]`. Pass local `File` or `Blob` objects in display order. References work before a GLB loads and need no textures, UVs or camera data. The round button shows the first image. An empty set or `controls:false` hides it.

```js
// front and detail are local files selected by the host.
const v = createViewer(container, {
  references: [front, detail],
  positions: { references: { relativeTo: 'reset', side: 'left' } }
})
await v.load(glbBytes)

// Replace the set later from an <input type="file" multiple>.
await v.setReferences(Array.from(input.files))
v.setPositions({ ...v.positions, references: 'top-right' })
await v.setReferences(null) // [] also clears it
```

The default is `top-left`. For relative placement, choose `side: 'left'` or `'right'`. The `relativeTo` tool can be `open`, `settings`, `reset`, `help`, `fullscreen`, `wireframe`, `solid`, `textured` or `maps` (the first visible swatch or the folded button). The pair moves together. If the tool is unavailable, the button falls back to the top left.

Click, tap or press Enter on **References**. Dragging the model leaves the strip open. Scroll or swipe, use the arrows or press Home or End. Enter or Space enlarges the selected image inside the widget. Escape returns to the thumbnail, then to the round button. Pressing the button again, clicking outside the widget or moving focus outside closes the strip. Only one gallery opens at a time. Browsing leaves the material, camera and divider unchanged and requests no WebGL draw.

Use up to 64 still PNG, JPEG or WebP images, up to 16 MiB each and 128 MiB total. Each image can have at most 8,192 pixels per side and 16,777,216 pixels overall. The viewer checks the encoded dimensions before decoding, applies EXIF orientation and limits the long edge to 192 pixels for thumbnails and 2,048 for detail.

`setReferences(images)` returns a `Promise<void>`. It validates the list and decodes the cover. Invalid input or a bad cover rejects with `ViewerError` code `references` and leaves the previous set intact. A newer call or destruction cancels pending work with `AbortError`. The constructor reports initial errors in the widget. Other images load only as needed. A damaged image shows as unavailable and you can keep browsing.

Programmatic `load()`, camera changes and settings presets preserve references. When switching projects, clear or replace the set explicitly. The built-in file picker and drop target clear old references when a new model loads successfully. In both demos, choose files separately under **Settings → Scene → References**. The gallery never fetches URLs or includes images, filenames or paths in settings JSON. Closing it releases the strip and detail canvases. Replacement and `destroy()` also release the cover and file list.

## Calibrated photos

For a completed KeenFace API v2 head, see [GLB, camera slots and original photos](keenface-v2.md) and the [browser helper](../examples/keenface-v2.js). The viewer accepts local bytes without a KeenFace account.

Import `createPhotoViewer` from `photo.js` and link **both** `viewer.css` and `photo.css`. Load the model before attaching pairs. This example starts at Photo 3 (index 2), leaving slot 1 empty.

```js
const v = createPhotoViewer(container, { view: '3d', onPhotoChange: updateHost })
await v.load(glb)
await v.setPhotos(cameras, [photo0, null, photo2], { view:'2d', photo:2 })
v.setWipe(0.35)
await v.selectPhoto(0)
await v.setView('3d')
```

The constructor `view` applies when a collection is attached. `setPhotos` can override it. The default is `'3d'` with no original decode until selection. An array may contain `Blob`, `File`, `ArrayBuffer` or gaps. Leave buffers unchanged until read. Instead, supply `(photo, signal) => bytesOrPromise` and list available indices in `{available:[0,2]}`. Without a list a provider promises every calibrated slot. Array sources get lazy thumbnails. A provider can supply a second `thumbnails` function with the same signature and aspect ratio. Set `thumbnails:false` for index navigation. Follow the abort signal.

**Calibration.** Pass a `CameraSet` (`HeadCameras` is a type alias) with `{items:[...]}` as in the [public camera format](https://keenface.ai/docs/reference#cameras). Preserve zero-based slots, including nulls. Each non-null entry has the following shape.

```json
{
  "photo": 0, "image_size": [800, 600],
  "intrinsics": {"fx": 710, "fy": 709, "cx": 394, "cy": 298},
  "camera_to_world": [[1,0,0,0],[0,1,0,0],[0,0,1,4],[0,0,0,1]]
}
```

Use a rigid right-handed camera-to-world matrix stored by rows in the GLB coordinate system. The camera looks along −Z with +Y up. Intrinsics are pixels from the top left of the oriented working copy, with positive focal lengths. Extra metadata is ignored. Larger originals must have the same crop and proportions after EXIF orientation, allowing pixel rounding. Use still JPEG, PNG or WebP up to 64 MiB and 100 million pixels each. The long edge limit is 12,000 (16,384 for WebP), display decode up to 4096.

**Local files.** With `openFile:true` select one supported model with any companions, or select a camera JSON file (≤8 MiB) and images together, optionally with one GLB. For models with external textures or buffers, first open the model and its companion files together. Then open the calibration JSON and numbered photos as a second selection. The picker accepts the object above wrapped in `items` or a result with `cameras.items`. Use `photo-0.jpg`, `photo-2.png` and so on. The separator may be an underscore. Bare numbers work only if every name is numeric and zero is present. Duplicates, missing calibration and ambiguous numbering are rejected. The picker never pairs by selection order.

**Navigation.** The photo fits by height. Drag to pan both layers, zoom 0.5–8 and move the divider with a pointer or W then arrows or Home/End. `setWipe(0…1)` sets the fraction covered by the model without a GL draw, initially 0.5. Photo changes retain the divider and reset pan and zoom. `transitions:false` or reduced motion skips the transition. `photoState` and `onPhotoChange` report `view, photos, photo, pending, loading, wipe, zoom, panX, panY, error`. `clearPhotos()`, `setPhotos(null)`, an empty intersection or a successful model replacement returns to 3D and removes the comparison controls.

## Hosts and errors

- **Website.** The [direct example](../examples/direct.js) loads a same-origin GLB. For remote content verify status, size and CORS in the host. Pass bytes without credentials, signed links or request logs. No model URI is followed. Set a restrictive CSP, allow local modules and styles, and permit `img-src blob:` for image backdrops. The [example server](../scripts/serve.mjs) shows headers.
- **Iframe.** The [bridge guide](iframe.md) covers optional model importers, companion files, settings and inspection commands. See the [parent](../examples/parent.js) and [frame](../examples/frame.js). Pin each trusted origin and check source window, version, shape, size and increasing IDs. Wait for `kf:ready` then transfer `{type:'kf:load',v:1,id,bytes}` with `[bytes]`. Send one request at a time. The frame reports `kf:loaded` or `kf:error`. Lighting messages require `data-lighting` in the child. For a trusted same-origin photo embed, run the photo API inside the frame. Use `new frame.contentWindow.Blob([file])` and `frame.contentWindow.structuredClone(patch)` for values from another realm.
- **WebView.** Load trusted local content and restrict navigation. Copy a bounded read-only native buffer into the page before releasing it. Keep native bridges unavailable to unrelated documents. Call `resize()` when visible and `destroy()` on close.
- **MCP Apps.** [The example](../examples/mcp-apps/README.md) builds a standalone GLB widget with an optional inspector. Pin the immediate parent with `--host-origin=https://chat.example` at build time. By default the bridge calls `read_glb_preview` for one authorized selection (up to 3 MiB decoded). Build with `--chunks` for larger GLBs up to 96 MiB. Implement `read_glb_preview_chunk` in the host, bind the selection to an immutable snapshot and authorize each sequential range. Use a local file or trusted app for larger originals or clients without an interactive host. The fixture does not install an integration.
- **Authorized stream.** For a host that issues short-lived model tickets, the [stream example](../examples/mcp-apps/README.md#authorized-studio-widget) accepts one unlocked GLB and negotiates fullscreen with the host. It keeps the WebGL context and pose through display changes. For a locked head, return a picture and a private Studio link in the chat.
- **Errors.** Catch `ViewerError`, `CalibrationError` and `PhotoError` by `code`. Use `message` for a short explanation. Ignore superseded `AbortError` operations. Offer an authorized original file if WebGL 2 is unavailable or the context never recovers. Treat all scripts in the receiving page as able to read its data.

## Machine-readable reference

[reference.json](reference.json) lists package exports, TypeScript declarations and members by module. Resolve inherited members through the listed base interfaces. Regenerate it after `npm run build` with `node scripts/reference.mjs`. CI checks it against the built package. The separate [OpenAPI schema](https://keenface.ai/docs/schema.yaml) describes the HTTP API for building models.
