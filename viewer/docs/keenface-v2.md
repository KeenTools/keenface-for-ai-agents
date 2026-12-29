<!-- SPDX-License-Identifier: Apache-2.0 -->
# Load a KeenFace API v2 head and match its photos

A viewer needs model bytes. A calibrated comparison also needs the solved cameras and the original photos in their upload order. For an existing GLB, skip the server step. You can use the viewer without an API account.

## Retrieve an existing model on your server

Use the [KeenFace v2 reference](https://keenface.ai/docs/reference.md) and [OpenAPI document](https://keenface.ai/docs/schema.yaml) for the HTTP contract. The [Node.js example](../examples/keenface-v2-server.mjs) only reads an existing API head. Keep this optional example on the server. It is excluded from the viewer, demos and npm bundle.

1. Authorize the current user for the saved API head ID. A Studio head ID belongs to a different interface.
2. Request `GET /v2/heads/{id}?wait=600`. Repeat for `queued` or `running`. A completed Scan Reconstruction includes `head.cameras` automatically. Default heads have no camera set. Stop on failure or deletion.
3. Request `GET /v2/heads/{id}/model?mesh_format=glb&blendshapes=arkit&texture=jpg`. A completed head may still need file preparation. The response is JSON. For `event: "retry-after"` wait at least `data.time_sec` seconds. Respect HTTP 429 and 503 backoff. For `event: "redirect"` start the download within 20 seconds using a separate request without API credentials.
4. Send just the bytes and corresponding camera data to an authorized client. Protect both responses equally. Avoid URLs, IDs, images or authorization headers in telemetry. Never put an API key in browser code, HTML, an MCP result or a viewer preset.

```js
// Node.js, inside an authorized job. Configure the exact trusted HTTPS
// storage origins on the server. Never take them from a client parameter.
import { readHead } from './examples/keenface-v2-server.mjs'

const { glb, cameras, raw } = await readHead(authorizedHeadId, {
  apiKey: process.env.KEENFACE_API_KEY,
  assetOrigins: configuredStorageOrigins,
  signal: jobSignal,
})
```

The example uses a 15-minute timeout, rejects HTTP redirects and limits GLB downloads to 192 MiB. On expiry, start again with the same head ID. A signed link is temporary. Keep the GLB and metadata together, for example as a versioned attachment with a binary response and a small JSON sidecar. Use private, non-cacheable responses. Send bytes as `model/gltf-binary`. In the browser read them as a Blob or ArrayBuffer. Do not JSON-serialize a Node Buffer.

## Open in the browser

Serve `dist` from the same origin as the page or adjust module paths to your own build. Link both stylesheets. Give the host a real size and destroy the instance on unmount.

```html
<link rel="stylesheet" href="./dist/viewer.css">
<link rel="stylesheet" href="./dist/photo.css">
<div id="stage" style="height: min(72vh, 640px)"></div>
```

```js
import { createPhotoViewer } from './dist/photo.js'
import { showHead } from './dist/keenface-v2.js'

const viewer = createPhotoViewer(document.querySelector('#stage'))
// Assume the host already has the GLB bytes, metadata and local files.
// Slot 1 was missing or unfitted. Photo 3 retains its original index 2.
const { model, photoError } = await showHead(
  viewer, { glb, cameras, raw }, [photo0, null, photo2], { photo: 2 }
)
if (photoError) console.warn('Photo match unavailable')
// When the user chooses the orbit view, call await viewer.setView('3d').
// On unmount call viewer.destroy().
```

Specify `{photo:2}` to start at Photo 3. If the matching camera or file is unavailable, the viewer stays in 3D. Omit the option to try the first fitted pair. The [small helper](../examples/keenface-v2.js) returns an orbitable model if there is no usable camera pair. It reports invalid calibration and corrupt photos separately from load failures. It owns the metallic scale, using zero for Raw and one for PBR. With the npm package import `createPhotoViewer` from `keenface-viewer/photo` and copy the helper into your application or use the underlying API directly.

```js
await viewer.load(glb, { profile: 'portrait', normalY: 'up' })
viewer.setSettings({ material: { metallicScale: raw ? 0 : 1 } })
if (cameras) {
  await viewer.setPhotos(cameras, photosByIndex, { view: '2d' })
}
```

## Keep the camera and model aligned

- Scan Reconstruction uses `scan_reconstruction=true` and 2–15 views of the same static subject. Keep your authorized originals when creating the head. Uploading or creating a head is outside this example.
- Pass `head.cameras` with its `items` array intact. Leave a `null` wherever fitting failed. Build the photo array by original index and leave gaps too. Never sort the images by filename or compress the arrays. Check that the photos came from this head.
- Each entry has `photo`, `image_size`, `intrinsics` and a 4 × 4 row-major `camera_to_world` matrix in GLB units. Local +Y is up and the lens looks down −Z. Pass the original matrix directly. The viewer accounts for model normalization and maps the image using the camera's working resolution.
- Keep the original framing and orientation. Higher-resolution photos may use the same calibration if their crop and aspect ratio match. Avoid rescaling the intrinsics a second time. For HEIC, HEIF or AVIF inputs first export an oriented JPEG, PNG or WebP without cropping or applying rotation twice. For large sets supply the [lazy photo provider](api.md#calibrated-photos).
- For a local comparison, open `demo/KeenFace-Match.html`. Select the GLB, a JSON file containing `head.cameras` and matching `photo-0.jpg` and `photo-2.jpg` together. An image without a camera can be a visual reference, never a calibrated overlay.

## Check the delivered GLB

- KeenFace GLB normal maps use +Y. Pass `normalY:'up'` explicitly for assets from this API. A textured Raw scan may have unnamed metallic surfaces. Use the Raw setting from the head, not a filename heuristic.
- For a material-free inspection request `texture=none` or use Clay. A PBR GLB without maps can retain transparent cornea materials.
- The full ARKit export includes 51 named shapes and omits `tongueOut`. Select by name through `viewer.morphs`. A restricted account can receive a reduced preview without shapes. Blendshapes do not supply a timed idle clip. Check `viewer.clips` before starting playback.
- The [offline tests](../tests/keenface-v2.test.mjs) use a simulated read-only API. The [browser test](../tests/keenface-v2.spec.mjs) compares projected geometry to a generated off-center camera and exercises a missing middle photo, bad calibration and a later model replacement. No uploads, keys or credit purchases are required.
