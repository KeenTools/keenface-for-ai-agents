<!-- SPDX-License-Identifier: Apache-2.0 -->
# Viewer API

Use the smallest entry that fits the request. The source checkout has `docs/api.md` for the full JavaScript reference and `docs/formats.md`, `docs/inspector.md` and `docs/media.md` for import limits and controls. The generated `dist/*.d.ts` files are the TypeScript contracts. An installed package exposes them under the corresponding module names.

## Install and mount

From the source package run `npm ci --ignore-scripts` and `npm run build` with Node.js 22.13 or later. Run `npm start` for the local demo. Open `dist/KeenFace-Expressions.html` for a generated head with named shapes and animation.

For device checks, open the self-contained `dist/KeenFace-Check.html` in the target browser. Use the same GLB, clip, screen orientation and settings for each run. Inspect the lit face, closed eyelids, mouth cavity and moving wireframe. Record the browser and device alongside the local report. Keep simulator results separate from phone results.

For a bundler run `npm run pack:embed` at the package root. Install the resulting local archive in the host with `npm install --offline --ignore-scripts ./keenface-viewer-0.0.0.tgz`. For a plain page use the built modules instead. Serve all imports from the same build with `three.js` alongside them and load stylesheets with link tags.

```js
import { createViewer } from 'keenface-viewer'
import { formats } from 'keenface-viewer/formats'
import { installInspector } from 'keenface-viewer/inspector'
import { mountSettings } from 'keenface-viewer/settings'
import 'keenface-viewer/viewer.css'
import 'keenface-viewer/inspector.css'
import 'keenface-viewer/settings.css'

export function mount(stage) {
  return createViewer(stage, {
    openFile: true,
    importers: [formats],
    inspectorPanel: installInspector,
    settingsPanel: mountSettings,
    positions: { reset: 'top-right' },
    wheel: 'focus',
  })
}
```

Mount once on a sized DOM element, for example `<div id="stage" style="height:480px"></div>`. Omit unneeded panels, imports and CSS. Leave `openFile` off when the host supplies the data. Use `createCore(canvas)` from `keenface-viewer/core` for custom controls. Use `createPhotoViewer` for [photo comparison](keenface-v2.md).

## Load and check

```js
const v = mount(document.querySelector('#stage'))
const model = await v.load(mainFile, { files: Array.from(companions) })
if (model.modes.includes('solid')) v.setMode('solid')
```

- A self-contained GLB needs only `await v.load(file)`. Preserve file extensions for other inputs. For anonymous bytes supply `{ format: 'obj', files }` or another installed format. Convert a typed array to its exact byte slice. The host owns authorized downloads. Read `v.formats` at runtime.
- The formats entry adds glTF, OBJ/MTL, FBX, BVH, STL, PLY, VOX, DAE, 3MF, USD, USDA, USDC, USDZ and ZIP containing a single model with companions. Preserve relative directories. A BVH opens as a moving skeleton, without automatic retargeting. The default follows horizontal travel. Use `createFormats({ bvhMotion:'world' })` to keep world motion.
- Check `model.partial`, `model.warnings`, `model.sourceTopology` when present and `model.triangles`. Imported materials and animation may be approximate. Meshopt is included. Draco and KTX2 require host codec callbacks. For an unsupported feature, preserve the source and offer a self-contained uncompressed GLB export.
- Limit total model inputs to 192 MiB. On constrained devices try `maxTextureSize:2048` and `imageConcurrency:1`. `model.textureBytes` estimates only uploaded model textures. On slow software renderers consider `antialias:false` when mounting on a new canvas. `renderQuality:'compatibility'` reduces effects. Prefer `'auto'` unless troubleshooting a specific device.
- Catch errors by `code`. An `AbortError` may indicate replacement. Keep the last working model on a failed load. Destroy the viewer before discarding the host.

## Lighting and settings

In either widget, apply a partial patch with `v.setSettings({ studio: { environment: 'dark', reflections: 0.8 } })`. For a complete preset, use `v.exportSettings()` and `v.importSettings(jsonText)`. The browser build includes optional `portrait-soft.json`, `portrait-fast.json` and `product-dark.json`. The fast preset keeps the key shadow and omits skin diffusion and two secondary shadows. Import one in **Settings → Import** or supply its text to the widget. Reapply the metallic override for a Raw scan after importing a complete preset. A preset does not select a profile, carry image files or change the camera.

## Inspect or control a model

| Request | Action |
| --- | --- |
| Frame | `v.setDirection('front')`, `v.setFOV(35)`, `v.rotate(15,0)` or `v.zoom(1.2)`. `v.reset()` restores the opening camera. |
| Pivot | `v.setCenter('origin')`, `v.setCenter([x,y,z])` or `v.setCenter('auto')`. Read `v.centerPoint`. A replacement defaults to Auto. Use `onFrame` and hide a marker if `pivot` is absent. |
| Shading | Choose a value from `model.modes`. Material is `'textured'`, Clay is `'solid'` and Wireframe is `'wireframe'`. `'normals'` shows geometry, `'normalRGB'` shows a stored map. |
| Maps | Check `baseColor`, `normal`, `metallic`, `roughness`, `specular`, `specularColor`, `occlusion`, `emissive` and the clearcoat channels for availability. |
| Parts and UVs | Read `v.parts`. Call `v.setPartVisible(i, false)` or `v.getUV(i, uvSet, true, channel)` using one of the part's UV sets. The inspector handles the coverage and overlap display. |
| Overlays | Use `v.setInspection({ wireOverlay:true })`, `{ checker:true }` or `{ turntable:0 }`. Check `v.inspection.hasSkeleton` and `hasWeights` before enabling `skeleton` or `weights`. |
| Lighting | Try `v.setSettings({studio:{environment:'light',reflections:0.6}})` on reflective objects. Save `v.exportSettings()` and restore with `v.importSettings(json)`. Supply local background photos separately. |

Pause a clip before editing shapes. Use unfiltered source indices. The inspector can search by name, filter by group and restore all initial weights in a group, including hidden rows.

```js
v.pause()
const eyes = ['eyeBlinkLeft', 'eyeBlinkRight'].map(
  name => v.morphs.findIndex(m => m.name === name)
)
if (eyes.every(i => i >= 0)) {
  for (const i of eyes) v.setMorph(i, 1)
  // Inspect the closed eyelids, then call v.resetMorphs().
}
```

For timed motion, find an actual clip by its file name. A static eyelid pose and a playback request are separate operations.

```js
const blink = v.clips.findIndex(c => /^blink$/i.test(c.name.trim()) && c.duration > 0)
if (blink >= 0) {
  v.setLoop(false)
  v.play(blink)
}
```

Read `v.clips`. Use `v.play(i)`, `v.pause()`, `v.seek(seconds)` and `v.setLoop(true)`. For exact sampling, call `v.setClip(i)` before seeking. Use `v.playAll()` only if `v.canPlayAll`. The viewer groups compatible tracks and exposes the indices as `v.playback.activeClips`. `v.restPose()` stops animation and restores transforms and weights.

## Media

Use a separate sized canvas and the media entry. Accept JPEG, PNG, WebP, supported AVIF, HDR or EXR for panoramas and material previews. Gaussian inputs include SPLAT, KSPLAT, SPZ, SOG and Gaussian PLY. Regular triangle PLY belongs to the formats entry.

```js
import { createMediaViewer, identifyMedia } from 'keenface-viewer/media'

const input = await identifyMedia(files)
if (input) {
  const media = createMediaViewer(canvas)
  await media.load(input)
  // Call media.destroy() on unmount.
}
```

Use `media.load({baseColor, normal, orm})` with local files for a material. Inspect warnings about sampling large splat clouds. An unrecognized or ambiguous selection may return `undefined`. Ask for the intended interpretation only if the task and files leave it unclear.

For a Gaussian room, pass a known pose on load. `position`, `direction` and optional `up` use the capture's own axes. Use the capture's reference vertical. The default is +Y.

```js
await media.load(roomFile, {
  camera: { position: [1, 0, 0], direction: [-1, 0, 0], up: [0, -1, 0], fov: 75 },
  splatQuality: 'full'
})
```

With no authored viewpoint try `media.setCamera('center')`. A fitted center may land inside a wall. Use `media.setCameraUp([0, 0, 1])` for a Z-up capture. Inspect `media.state.model.previewOnly` and `visible`. A full SPZ request can fall back to a sample on constrained hardware. Use `media.reset()` to restore the exterior view.
