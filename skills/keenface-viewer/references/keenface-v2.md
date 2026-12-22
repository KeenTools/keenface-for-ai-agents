<!-- SPDX-License-Identifier: Apache-2.0 -->
# KeenFace API v2 and calibrated photos

Reuse an existing authorized head or a local GLB. The [HTTP reference](https://keenface.ai/docs/reference.md) and [OpenAPI document](https://keenface.ai/docs/schema.yaml) define the server contract. For a new reconstruction use the separate `keenface-api` skill when available. Do not upload photos or spend credits to demonstrate the viewer.

## Retrieve the correct variant

1. On the server authorize access to the saved API head. Send a bearer key only to `https://api.keenface.ai/v2`. Studio and API head IDs belong to separate interfaces.
2. Read `GET /v2/heads/{id}?wait=600`. Poll while queued or running. Continue only on `completed`. The result already includes `cameras` for Scan Reconstruction (`scan_reconstruction=true`, 2–15 original views). Default heads have no camera set. Keep the original photo files in upload order.
3. For expressions request `GET /v2/heads/{id}/model?mesh_format=glb&blendshapes=arkit&texture=jpg`. Read JSON. Repeat on `retry-after` after waiting `data.time_sec` seconds. Honor HTTP `Retry-After`. On `redirect` start the GET of `data.url` within 20 seconds without the API key. Keep signed links and keys outside the viewer. Transfer the binary GLB, `head.cameras` and the Raw flag through the authorized host.
4. Read the actual morph names. The full ARKit variant has 51 targets without `tongueOut`. A restricted preview may have none. Check `v.clips` separately. `texture=none` omits maps but can preserve transparent corneas.

## Match the camera

Use the original GLB coordinates. Keep `head.cameras.items` unchanged, including `null` slots, and pass the entire camera set. Each fitted entry has a zero-based `photo`, `image_size`, pixel `intrinsics` and a 4 × 4 row-major `camera_to_world` matrix. The lens faces local −Z with +Y up. The viewer inverts the pose internally. Avoid transposing the matrix or scaling the intrinsics again.

```js
import { createPhotoViewer } from 'keenface-viewer/photo'
import 'keenface-viewer/viewer.css'
import 'keenface-viewer/photo.css'

const v = createPhotoViewer(stage)
await v.load(glbBytes, {profile:'portrait', normalY:'up'})
// The authorized host supplies cameras = head.cameras and raw = head.settings?.texture === 'raw'.
v.setSettings({material:{metallicScale:raw ? 0 : 1}})
// Compare Photo 3 only. Slot 1 is unavailable. Use all slots for a longer scan.
if (cameras?.items?.[2] && photo2) {
  try {
    await v.setPhotos(cameras, [photo0, null, photo2], {view:'2d', photo:2})
    v.setWipe(0.5)
  } catch (error) {
    if (error.name === 'AbortError' || v.destroyed) throw error
    v.clearPhotos()
    // Report that the requested photo comparison is unavailable.
  }
}
// Call await v.setView('3d') for orbit and v.destroy() on unmount.
```

Use local JPEG, PNG or WebP originals with the same crop and proportions after EXIF orientation. Convert HEIC, HEIF or AVIF first. Keep a gap wherever a photo is missing. For local Match, select one GLB, the JSON camera set and numbered files such as `photo-0.jpg` and `photo-2.jpg` together. Never pair by file picker order.

With no verified pair, keep the 3D view. For an invalid calibration report the issue without exposing image data. If a lazy loader is needed, use `v.setPhotos(cameras, (index, signal) => readPhoto(index, signal), {available:[0,2]})`. In a source checkout see `docs/keenface-v2.md`, `examples/keenface-v2-server.mjs` and `examples/keenface-v2.js` for the tested flow and fallback.
