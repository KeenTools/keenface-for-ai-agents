<!-- SPDX-License-Identifier: Apache-2.0 -->
# KeenFace Viewer for applications

This ESM package contains the browser runtime, styles, TypeScript declarations and notices. It includes a shared build of Three.js. It has no install hooks or runtime package dependencies. It requires a browser or WebView with WebGL 2.

## Install from a local file

Run `npm run pack:embed` in the source checkout after installing its build dependencies, or use the supplied archive. Adjust the file name to match the build. No registry account is needed.

```sh
npm install --ignore-scripts --offline ./keenface-viewer-0.0.0.tgz
```

## Show a model

Use a bundler with CSS support. Set an explicit size on the host and mount the viewer on the client after the element exists. The host can pass a File, Blob or ArrayBuffer. It owns any model downloads, authorization and error reporting.

```js
import { createViewer } from 'keenface-viewer'
import 'keenface-viewer/viewer.css'

export async function showModel(element, model) {
  const viewer = createViewer(element)
  try {
    await viewer.load(model)
    return viewer
  } catch (error) {
    viewer.destroy()
    throw error
  }
}
```

Load another model with `await viewer.load(nextModel)`. Call `viewer.destroy()` when the component unmounts. For server-rendered applications, instantiate the viewer in a client-only component.

## Add a file picker, model importers and controls

```js
import { createViewer } from 'keenface-viewer'
import { formats } from 'keenface-viewer/formats'
import { installInspector } from 'keenface-viewer/inspector'
import { mountSettings } from 'keenface-viewer/settings'
import 'keenface-viewer/viewer.css'
import 'keenface-viewer/inspector.css'
import 'keenface-viewer/settings.css'

const viewer = createViewer(document.querySelector('#stage'), {
  openFile: true,
  importers: [formats],
  inspectorPanel: installInspector,
  settingsPanel: mountSettings
})
```

The base widget reads self-contained GLB files. Select companion files together for glTF, OBJ and other formats that reference local resources. Meshopt is included in the formats module. Supply Draco and KTX2 decoders to `createFormats` when needed.

| Import from the package | Use |
| --- | --- |
| `keenface-viewer` or `keenface-viewer/viewer` | `createViewer` mounts a widget with `viewer.css` |
| `keenface-viewer/core` | `createCore` renders into your own canvas with no styles or controls |
| `keenface-viewer/photo` | `createPhotoViewer` adds calibrated image comparison. Include `viewer.css` and `photo.css` |
| `keenface-viewer/inspector` | `installInspector` adds parts, maps, camera, morph, animation and UV controls. Include `inspector.css` |
| `keenface-viewer/settings` | `mountSettings` adds the JSON appearance editor. Include `settings.css` |
| `keenface-viewer/formats` | `formats` or `createFormats` adds model converters |
| `keenface-viewer/media` | `createMediaViewer` displays panoramas, map sets and Gaussian splats on a separate canvas |

Each module is optional. Choose one main model entry per embed. The iframe, MCP Apps and standalone HTML examples are part of the full distribution.

## Redistribution

Keep `LICENSE` and `THIRD_PARTY_NOTICES` with the application, including when a bundler removes comments. KeenTools viewer code and shaders are licensed under Apache-2.0. Three.js remains MIT-licensed. Models and other user content have separate rights.
