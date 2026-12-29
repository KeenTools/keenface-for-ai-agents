# KeenFace Viewer

Embed an interactive Three.js model in a web page, WebView, iframe or chat message. KeenFace Viewer combines the KeenTools portrait materials for skin, eyes, corneas and teeth with standard glTF materials for other models. It renders on demand and works from local bytes. No account, external service, CDN or framework is required.

## Open the offline demos

Download [Viewer](demo/KeenFace-Viewer.html) or [Match](demo/KeenFace-Match.html) and open the HTML file in a WebGL 2 browser. Both pages include a generated camera model, all local importers and the settings and inspection panels. Drop a model onto the page or use the folder button. Select companion files together, for example an OBJ, its MTL and textures.

- **Inspect** shows parts, source polygon counts when available, UV coverage and overlap, skeletons, weights, animation and named blendshapes. Search for a shape, adjust it, then reset one control, a group or the entire pose.
- **Shading** switches between Material, Clay, Wireframe and available texture channels. Hover or focus a map to see its source images. Select Normal twice on a portrait to see tangent-space RGB.
- **Settings** adjusts the lights, studio reflections, floor, material response, color, LUT, background, references, orbit center and wireframe. Export the appearance as JSON to reuse it in another embed.
- **Match** adds a calibrated comparison with a draggable divider. Choose the camera JSON and matching numbered photos together. For uncalibrated images, use **Settings → Scene → Choose references** in either demo.

### Try the lighting presets

After building, open **Settings → Import**. Choose `portrait-soft.json` for soft side lighting, `portrait-fast.json` for fewer shadow passes or `product-dark.json` for reflective objects. All three are in `dist/`. Save your current settings first. These [complete presets](docs/api.md#example-presets) work in either standalone page. They leave the model, camera and pose in place.

### Try a portrait with expressions

Run `npm ci --ignore-scripts` and `npm start`, then open [Expression Study](http://127.0.0.1:4173/?demo=expressions). This original generated character has 10 linked blendshapes and a 4.1-second clip. Open **Inspect → Shapes**, search for `smile` and move either side of the mouth. Reset the group, then play **A passing smile** under **Animation**.

For a single offline file with the portrait already loaded, open `dist/KeenFace-Expressions.html` after building. You can also drop `dist/expression-study.glb` into either checked-in demo. The portrait stays separate to keep the standard downloads smaller. The viewer reads the expressions contained in a model. It does not generate a face rig.

### Check rendering on a device

Open `dist/KeenFace-Check.html` in a WebGL 2 browser. Run the included portrait, or select a self-contained GLB on the device. The page measures motion in Material, Clay and Wireframe. It can save a local JSON report without file names or model data. The [device checklist](docs/runtime.md#check-a-device) explains how to verify eyelids and shadows and compare runs.

## Embed

### In an application

Run `npm run pack:embed` after `npm ci --ignore-scripts`. Share the resulting `keenface-viewer-0.0.0.tgz` directly. The [local package](docs/package.md) includes the reviewed browser modules, CSS and TypeScript declarations. The consumer needs no second copy of Three.js or registry access.

```sh
npm install --offline --ignore-scripts ./keenface-viewer-0.0.0.tgz
```

```js
import { createViewer } from 'keenface-viewer'
import 'keenface-viewer/viewer.css'

const viewer = createViewer(document.querySelector('#stage'), { openFile: true })
```

Mount on a sized element in the browser. Call `viewer.destroy()` when removing the component. Use the plain HTML setup below if the host does not bundle CSS.

### In a web page

Serve the built files from one directory. The basic widget needs `viewer.js`, `three.js` and `viewer.css`, plus the license and notices. Set a height on the host.

```html
<link rel="stylesheet" href="./dist/viewer.css">
<div id="model" style="height: min(70vh, 640px)"></div>
<script type="module">
  import { createViewer } from './dist/viewer.js'

  const viewer = createViewer(document.querySelector('#model'))
  const response = await fetch('./dist/orbit-35.glb')
  if (!response.ok) throw new Error('Model unavailable')
  await viewer.load(await response.arrayBuffer())
  // Call viewer.destroy() when unmounting the component.
</script>
```

Already have the model? Pass a `File`, `Blob` or `ArrayBuffer` directly. The host owns downloads and authorization. Keep tokens, temporary URLs and private data out of presets.

### Add file formats and inspection

For a local model picker with both panels, replace the basic example with the following markup. The viewer uses one shared copy of Three.js.

```html
<link rel="stylesheet" href="./dist/viewer.css">
<link rel="stylesheet" href="./dist/inspector.css">
<link rel="stylesheet" href="./dist/settings.css">
<div id="model" style="height: min(80vh, 760px)"></div>
<script type="module">
  import { createViewer } from './dist/viewer.js'
  import { formats } from './dist/formats.js'
  import { installInspector } from './dist/inspector.js'
  import { mountSettings } from './dist/settings.js'

  const viewer = createViewer(document.querySelector('#model'), {
    openFile: true,
    importers: [formats],
    inspectorPanel: installInspector,
    settingsPanel: mountSettings,
    appearance: { material: { scatterMix: 0.85 } }
  })
  // Programmatic alternatives include viewer.load(file, { files: companions })
  // and viewer.importSettings(savedJSON). Destroy the viewer on unmount.
</script>
```

| Feature | Module and guide |
| --- | --- |
| Self-contained GLB with custom controls, a standard widget, or calibrated photos | [Core, Viewer and Match](docs/api.md) |
| glTF, OBJ/MTL, FBX, BVH, STL, PLY, VOX, DAE, 3MF, USD, USDA, USDC, USDZ, ZIP and Meshopt | [Optional model importers](docs/formats.md) |
| Parts, UVs, morphs, animation, camera and rig controls | [Inspector](docs/inspector.md) |
| Panoramas, PBR map sets, SPLAT, SPZ, KSPLAT, SOG and Gaussian PLY | [Media viewer](docs/media.md) |
| KeenFace API v2, ARKit and original photos | [Load a head and match its cameras](docs/keenface-v2.md) |
| Sharing a preview between applications | [Iframe bridge](docs/iframe.md) and [inline MCP Apps widget](examples/mcp-apps/README.md) |
| Framework-free demo code or agent instructions | [Direct](examples/direct.js), [complete demo](examples/app.js) and [agent skill](../skills/keenface-viewer/SKILL.md) |
| Adding the viewer to KeenFace for Agents | [Source and skill layout](docs/for-agents.md) |

The base viewer reads GLB. The optional formats module uses Three.js addons and local converters to prepare other models for the same renderer. Conversion can change materials and animation. Draco and KTX2 require host-provided decoders. Use the [importer interface](docs/formats.md) for additional formats. The media viewer uses a separate canvas for panoramas, map sets and Gaussian splats.

## Build and test

Run these commands in the directory containing this package's `package.json` (`viewer/` in the combined repository). Use Node.js 22.13+ and npm. The lockfile pins Three.js and the build tools.

```sh
npm ci --ignore-scripts
npm start
```

Open `http://127.0.0.1:4173/` for the interactive demo, `/direct.html` for a minimal embed or `/iframe.html` for the message example. `npm run build` writes `dist/` without starting a server. Keep that folder for generated files only. The build stops if it finds an unexpected entry.

```sh
npx playwright install chromium firefox webkit
npm run check
npm test
npm run offline
npm run verify:dist
node scripts/reference.mjs --check
npm run english
npm run measure -- --sizes
```

Set `KFV_BROWSERS=chromium,firefox,webkit` for the full browser matrix. Use `npm run samples -- --generated` to exercise the two local models without downloading assets. `npm run measure` checks local load time, motion and idle draws. `npm run stress` opens a generated multi-map GLB near the image budget. The browser, graphics driver, model and canvas dimensions affect the result. Run `npm ci --ignore-scripts --prefix examples/mcp-apps` and `npm test --prefix examples/mcp-apps` after building to exercise the isolated chat host. Run `node examples/mcp-apps/stream-test.mjs` to test the separate [ticket-based widget](examples/mcp-apps/README.md#authorized-studio-widget). Neither test contacts a service. After a deliberate API change, build first, regenerate `docs/reference.json` with `node scripts/reference.mjs` and review the diff.

## Moving an existing embed to Three.js

Copy the shared `three.js` file alongside the new entry module. Existing GLB calls, control positions and version 1 appearance JSON still work. Import the optional modules only where needed. A configured appearance can opt into a light or dark studio and a floor. Mobile devices keep a 2048-pixel texture limit by default. See [runtime behavior and measurements](docs/runtime.md) for quality switches, bundle costs and limits.

## License

KeenTools viewer code, adapted portrait shaders and generated samples are licensed under [Apache-2.0](LICENSE). Three.js is distributed under MIT. Keep [third-party notices](THIRD_PARTY_NOTICES) with every distribution. See [licenses and provenance](docs/licenses.md) for dependencies and attribution.
