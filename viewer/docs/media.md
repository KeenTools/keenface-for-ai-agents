# Panoramas, materials and Gaussian splats

SPDX-License-Identifier: Apache-2.0

Copy `dist/media.js` and its sibling `dist/three.js` together. The [public API](../src/media.ts) uses one host-owned WebGL 2 canvas. The Viewer, Expressions and Match demos include the module. Opening a media preview there preserves the previous 3D model and its view.

```html
<input id="files" type="file" multiple>
<canvas id="media" width="640" height="420" aria-label="Media preview"></canvas>
<output id="status"></output>
<script type="module">
  import { createMediaViewer, identifyMedia } from './media.js'

  const status = document.querySelector('#status')
  const viewer = createMediaViewer(document.querySelector('#media'), {
    onChange({ loading, error, model }) {
      status.textContent = error?.message ?? (loading ? 'Loading…' : model?.name ?? '')
    },
  })
  document.querySelector('#files').onchange = async event => {
    const input = await identifyMedia(event.target.files)
    if (!input) {
      status.textContent = 'Choose a panorama, a map set or a Gaussian splat file.'
      return
    }
    try {
      await viewer.load(input)
    } catch (error) {
      if (error.name !== 'AbortError') status.textContent = error.message
    }
  }
  window.addEventListener('pagehide', event => {
    if (!event.persisted) viewer.destroy()
  })
</script>
```

Set the canvas size with CSS or its width and height attributes. The viewer observes layout changes. It draws on load, input, resize and appearance changes. There is no idle animation loop. Drag to rotate, pinch to zoom, or use the arrow and plus/minus keys. Double-click, Home, R or 0 resets the view. The wheel requires focus by default. Choose `wheel: 'always'` to zoom whenever the cursor is over the canvas.

## Choose a media type

Pass a local `File`, `Blob` or `ArrayBuffer` to `viewer.load()`. A single image opens as an equirectangular panorama. A named set of maps opens as a material. Supply `{format: 'splat'}`, `{format: 'ksplat'}` or `{format: 'sog'}` for anonymous inputs without a file name. The optional `name` overrides the display name. No file upload or URL fetch is required.

```js
await viewer.load(panoramaFile)
await viewer.load({ baseColor: tileFile })
await viewer.load({
  baseColor: albedoFile,
  normal: normalFile,
  orm: packedFile,
  environment: studioHDR,
}, { name: 'Brushed copper' })
viewer.setAppearance({ shape: 'cylinder', tiling: 2, roughness: 0.6 })
await viewer.load(splatBytes, { format: 'splat', name: 'Capture' })
```

`await identifyMedia(files)` accepts a file list or array. It returns an input for this module, or `undefined` for a mesh, unrecognized selection or ambiguous map set. This lets a host pass other selections to the [model importers](formats.md). A PLY file must contain Gaussian attributes. A single JPEG, PNG, WebP or AVIF with no map suffix defaults to a panorama when its aspect ratio is within 0.04 of 2:1. Other ordinary images default to base color. File names ending in panorama, skybox, equirectangular, HDRI or environment select a sky. Use the explicit load forms above to override the guess.

The demos enable **Display** when the first preview is ready. For a single still image, **View as panorama** and **View as material** switch between views. Returning to a material restores its detected map type. An image first opened as a panorama supplies the base color in material view.

## Supported inputs

| Input | Handling and limits |
| --- | --- |
| JPEG, PNG and WebP | Still images with orientation handling. Maximum edge 8192 pixels. The browser decodes local bytes. |
| AVIF | Still images with native browser support. Maximum edge 8192 pixels. The reader checks the container dimensions before decoding. A native decoder failure reports `avif`. |
| Radiance HDR | RGBE, uncompressed or scanline RLE, with `-Y +X` orientation. |
| OpenEXR | One flat scanline part. Up to eight full-resolution half or float channels. Uncompressed, RLE, ZIPS, ZIP, PIZ, PXR24, B44 and B44A compression. Tiled, deep, multipart and DWA images are outside this reader. |
| SPLAT | Standard 32-byte records with center, scale, RGBA and quaternion. Up to 3,000,000 input points. |
| KSPLAT | Version 0.1 layout, compression levels 0, 1 and 2. Up to 4096 sections. |
| SPZ | [Versions 1–3](https://github.com/nianticlabs/spz) use bounded gzip decompression. Version 4 uses the embedded Zstandard decoder. Up to 3,000,000 input points. Optional vendor data and level-of-detail hierarchies do not drive rendering. |
| SOG | Bundled version 2 or 3 archives. See the [SOG notes](formats.md) for image tables, palette and opacity limits. |
| Gaussian PLY | Standard position, logarithmic scales, quaternion, opacity and DC coefficients. Binary little- or big-endian scalar vertex rows, or ASCII up to 16 MiB and 50,000 rows. The Gaussian reader accepts one vertex element and a header up to 64 KiB. Ordinary triangle or point PLY uses `formats.js`. |

A single image may occupy up to 64 MiB on disk. A selection or splat file may occupy up to 192 MiB. Image decoding allows 192 MiB of estimated source pixels in total at four bytes per standard pixel or eight per HDR/EXR pixel. Each HDR/EXR image is limited to 16,777,216 pixels. Environment lighting uses a reduced copy with a maximum edge of 1024 pixels. Actual peak memory also includes source files, decoder workspaces, GPU textures and the previous preview during replacement.

## Material maps

Use these keys in a map object. Automatic detection understands common file suffixes such as `_albedo`, `_normalGL`, `_roughness`, `_metallic`, `_AO`, `_ORM`, `_emissive`, `_height` and `_opacity`. A separate HDR or EXR in a group supplies the lighting. The default light rig uses a generated studio environment.

Short labels such as `ORM`, `ARM`, `AO`, `NOR` and `NRM` need a separate word or a change in case. For example, `tile_ORM_2K.png` and `tileORM.png` select the packed map. A 2:1 image named `storm.png` opens as a panorama.

| Key | Interpretation |
| --- | --- |
| `baseColor`, `emissive` | RGB color. Standard images use sRGB. HDR/EXR are linear. |
| `normal` | Tangent-space normal, positive Y. |
| `roughness`, `metallic`, `occlusion` | Grayscale or the green, blue and red channels respectively. |
| `orm` | Packed red occlusion, green roughness, blue metallic. A separate map overrides the corresponding packed channel. |
| `height`, `opacity` | Bump shading and alpha masking. The normal map takes precedence over bump shading. |
| `environment` | Equirectangular lighting for the material. Include at least one surface map. |

## Appearance and state

`setAppearance(patch)` updates the current preview and remembers the supplied values for replacements. Pass initial values in `createMediaViewer(canvas, { appearance })`. Read the effective values from `viewer.state.appearance`.

| Property | Default | Accepted values |
| --- | --- | --- |
| `shape` | `sphere` | `sphere`, `box`, `cylinder`, `plane` |
| `tiling` | 1 | 0.1–32 repeats per axis |
| `roughness` | 0.5, or 1 with a roughness map | 0–1 |
| `metallic` | 0, or 1 with a metallic map | 0–1 |
| `occlusion` | 1 | 0–4 |
| `environment` | 1 | 0–8 |
| `exposure` | 1 | 0–8 |
| `background` | `#25282c` | Six-digit hexadecimal color |
| `performance` | `true` | Boolean. Applies to splats. |
| `cameraMode` | `orbit` | `orbit` or `fly` for splats |
| `horizonLock` | `true` | Boolean. Keeps the splat camera level. |

## Navigate Gaussian splats

Orbit starts outside the capture, looking at its fitted center. For rooms, try **Display → Fly from center**. This places the eye at the center of the fitted bounds, looking down −Z by default with a 75° vertical field of view. The center can fall inside a wall or outside the useful part of a scan. If you know a good viewpoint, supply it in the capture's original coordinates.

```js
const camera = { position: [1.2, 1.6, -0.5], direction: [1, 0, -1], up: [0, -1, 0], fov: 75 }
await viewer.load(roomFile, { camera })  // Apply before the first draw.
viewer.setCamera('center')               // Try the fitted center.
viewer.setCamera(camera)                 // Return to the known viewpoint.
```

Both `camera` on load and `setCamera()` accept `'center'` or a pose object. Supply three finite numbers each for `position` and `direction`. The viewer normalizes the nonzero view vector. To look at a target, subtract the eye position from the target. Optional `fov` is the vertical angle in degrees, from 10 to 120 inclusive, default 75. Positions and pivots can be up to 100 fitted units from the center. One unit is half the longest span of the fitted bounds.

If a scan appears upside down, try **Display → Up axis → −Y**. The demos offer ±Y and ±Z. In code, `up` accepts any nonzero vector of three finite numbers in capture coordinates. It sets the reference vertical for the horizon, drag, orbit and flight controls. Supply it on load for a correctly oriented first frame. To change it in place, call `viewer.setCameraUp([0, 0, 1])`. This preserves the eye position, view direction, lens, pivot, roll and camera mode.

Each new file defaults to +Y up. Reset, **Fly from center** and subsequent poses without an explicit `up` keep the current file's vertical. The fitted view looks along −Z projected onto the horizon, using +Y as the forward reference near the Z poles. An explicit `direction` can point straight up or down. At a pole the viewer uses the fitted heading.

Applying a pose switches this capture to fly mode, clears the pivot and roll, and keeps the horizon lock setting. Switching to orbit restores the standard 38° lens and aims at the pivot. If the eye is at the pivot, orbit moves back to the fitted distance. Use `reset()` for the default exterior view.

In the demos, use **Pick pivot** and click or tap a splat to orbit around it. Enter selects the center of the canvas. Escape cancels the pick. **Clear pivot** returns to the automatic center. The picker looks for a nearby projected center among the visible sample, skips nearly transparent splats and favors the nearer splat when two centers coincide. A miss leaves the previous pivot in place.

Fly mode lets you look around from the current position. With the canvas focused, use W and S to move forward or back, A and D to move sideways, and Space and C to move up or down along the camera axes. Pinch or scroll to move along the line of sight. Switching back to orbit aims at the pivot. Unlock the horizon to bank with Q and E or the roll slider. Locking it again levels the view.

```js
viewer.setAppearance({ cameraMode: 'fly', horizonLock: false })
viewer.setRoll(15)                   // Degrees from -180 to 180.
viewer.setAppearance({ cameraMode: 'orbit', horizonLock: true })
viewer.pickPivot(0.5, 0.5)           // Returns true on a hit.
viewer.setPivot([0.1, 0.05, 0])      // Position in capture coordinates.
viewer.setPivot(null)                // Restore the fitted center.
```

`pickPivot(x, y)` takes fractions from 0 to 1, measured from the top left of the canvas. `viewer.state.camera` is a read-only snapshot with the camera position, unit view direction, normalized reference `up`, vertical `fov`, custom pivot or `null`, and roll in degrees. Positions and pivots use the decoded capture's coordinates. The camera snapshot is `null` for other media. A pose for other media, a splat-only camera method without a capture, a roll with the horizon locked or invalid pose values produce a `MediaError` with code `camera`.

Movement stops on key release, loss of focus, tab hiding, a new pose, reset, replacement or destruction. `reset()` restores the fitted view and clears the pivot and roll. Reset and subsequent loads without a pose use the mode and horizon lock set through `appearance` or `setAppearance()`, defaulting to orbit with the horizon locked. Read `viewer.state` for the latest pose during interaction. `onChange` reports loads, camera settings, pivot changes and the end of keyboard movement without emitting updates on every frame.

## Splat quality and resource limits

The Gaussian renderer projects each covariance into an ellipse and sorts instances back to front in depth bins. Large overlapping ellipses can be expensive on mobile. `model.count` and `model.visible` report the source count and selected draw count before clipping.

- Up to 1,000,000 splats, performance mode draws a uniformly spaced subset of up to 500,000 using the base color. Set `performance: false` for the full count and view-dependent spherical harmonics through degree three, where present and supported by texture size. Switching modes needs no reload.
- By default, for SPZ and raw SPLAT captures with 1,000,001–3,000,000 points, the decoder selects 500,000 records before allocating geometry. It drops the higher-order color coefficients. `model.previewOnly` is true and `appearance.performance` stays true. Disable the full-quality control for these inputs. The source count and the ordinary 192 MiB file limit still apply.
- KSPLAT, SOG and binary Gaussian PLY stop at 1,000,000 input points. ASCII PLY has the lower limit in the format table.

## Lifecycle and browser requirements

`load()` resolves to `MediaInfo`. The current `state` includes `model`, `camera`, `appearance`, `loading`, `error` and `destroyed`. Changing the selection cancels a previous pending load. Pass an `AbortSignal` in the second argument to cancel explicitly. Canceled requests reject with `AbortError`. A failed replacement retains the previous successful model. Use `reset()` for camera defaults, `resize()` to request a redraw and `destroy()` to release listeners, bitmaps and GPU resources. The canvas remains with the host.

### Request full SPZ detail

```js
const info = await viewer.load(file, { splatQuality: 'full' })
if (info.previewOnly) showPreviewLabel(info.visible, info.count)
```

This optional request applies to SPZ. A successful full load starts with `performance: false` for this file. For captures above one million points, the renderer retains every position, covariance, opacity and base color, without higher spherical harmonics. Camera motion uses 500,000 points. After 140 ms at rest, a progressive sort schedules one detailed frame. Listen to `onChange` for `state.model.visible`. A temporary motion sample has `previewOnly: false`.

Large SPZ files require a desktop with a texture edge limit of at least 4096 and at least 8 GiB of reported device memory when known. Mobile platforms, coarse pointers, models above the 128 MiB atlas and ID budget or above the 256 MiB estimated decoding budget keep the standard preview. These estimates exclude driver overhead and existing content. Input and decompression limits still apply. If the decoder selects a preview, the high-detail control stays unavailable.

### Platform requirements

WebGL 2 and modern browser image APIs are required. The optional `pixelRatio` setting accepts 0.25–3. The default is the device ratio capped at 2. The drawing buffer is capped at 4096 pixels per edge and 4,194,304 pixels total. SPZ v4 needs WebAssembly and permission to compile it under the host's script policy. The standalone demos permit `'wasm-unsafe-eval'` while keeping `connect-src 'none'`. No WebGPU, remote decoder, file service or global Three.js installation is needed.
