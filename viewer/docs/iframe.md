<!-- SPDX-License-Identifier: Apache-2.0 -->
# Embed the viewer in an iframe

The [parent example](../examples/parent.js) owns the model bytes. The [child](../examples/frame.js) receives an ArrayBuffer and renders it locally. The stock child accepts a self-contained GLB. The optional inspector, format loaders and additional messages are controlled by the child HTML.

Serve the build over HTTP or HTTPS. Open `/iframe.html` for a working example. The example uses a same-origin frame and a generated sample. The host can use a File, a selected attachment or bytes returned by its own API.

## Connect from a host

Give the iframe a nonzero size in your page stylesheet. An application can import `connectFrame` without starting the sample. The sample starts only when the page contains `iframe[data-kf-example]`.

```html
<input id="model" type="file" accept=".glb" aria-label="Choose a GLB">
<iframe id="preview" title="3D preview" allow="fullscreen" referrerpolicy="no-referrer"></iframe>
<script type="module" src="./preview.js"></script>
```

```js
import { connectFrame } from './parent.js'

const element = document.querySelector('#preview')
const picker = document.querySelector('#model')
const preview = connectFrame(element, new URL('./frame.html', import.meta.url), 60_000)
picker.disabled = true
await preview.ready
picker.disabled = false
picker.addEventListener('change', async () => {
  const [file] = picker.files
  if (!file) return
  picker.disabled = true
  try { await preview.load(await file.arrayBuffer()) }
  finally { picker.disabled = false }
})

window.addEventListener('pagehide', event => {
  if (!event.persisted) preview.destroy()
})
```

The call transfers ownership of the exact ArrayBuffer. Use `bytes.slice(0)` if the parent still needs its own copy. For a typed array, pass `view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength)`. The frame accepts nonempty buffers up to 192 MiB. Other viewer limits still apply.

Await each command before sending another. The helper rejects concurrent requests and validates replies. Each operation has a 15-second timeout by default. The example passes 60,000 milliseconds as the third argument to allow for large files and shader compilation on software renderers.

A timeout disconnects the helper. Remove or navigate the old frame before starting a new session. An explicit `kf:error` rejects only that request. When unmounting the preview, call `preview.destroy()` and remove the iframe to release its browsing context.

## Enable optional capabilities in the child

Edit the `main` element in your deployed copy of [frame.html](../examples/frame.html). Add only the attributes the integration needs. The parent cannot grant itself access by sending a message or changing a query string.

```html
<main data-inspector data-formats data-controls data-settings></main>
```

| Child attribute | What it enables |
| --- | --- |
| `data-inspector` | The [inspector](inspector.md) UI inside the frame. Include `inspector.js` and `inspector.css`. |
| `data-formats` | Explicit lowercase model extensions handled by `formats.js`. For a model with companions, send a ZIP containing one main model and its local files. |
| `data-controls` | The host can change the display, individual parts, blendshapes and animation, and request a summary. |
| `data-settings` | The host can import or reset complete appearance presets, including lighting. A complete legacy lighting preset is also accepted. |
| `data-lighting` | The host can update and reset lighting with the original patch commands. |
| `data-fullscreen` | Allow the child to check for fullscreen when hosted on a different origin. The parent must also delegate this permission. |

For a configured child, commands mirror the [direct API](api.md). The following example assumes a model and preset selected by the host.

```js
await preview.load(await bundle.arrayBuffer(), 'zip')
await preview.importSettings(await preset.text())
const state = await preview.getState()
if (state.modes.includes('solid')) await preview.setMode('solid')
if (state.morphs) await preview.setMorph(0, 0.4)
if (state.canPlayAll) {
  await preview.playAll()
} else if (state.clips) {
  await preview.setClip(0)
  await preview.play()
}
```

With `data-controls`, the parent can ask the viewer to [play compatible clips together](api.md#play-animations). The child chooses the group. The message accepts no list of tracks or names. To inspect an exact pose, await `preview.pause()` and then `preview.seek(0.75)`. Use `preview.play()` to resume the same selection or `preview.setClip(index)` followed by `preview.play()` to start one clip from the beginning.

## Message reference

The child sends `{type:'kf:ready',v:1}` or `{type:'kf:unavailable',v:1}`. Requests contain `{type,v:1,id}` and exactly the listed additional fields. IDs are positive, strictly increasing safe integers. Wait for `kf:loaded` before sending controls. Indices start at zero.

| Helper method | Request type | Additional fields | Success reply |
| --- | --- | --- | --- |
| `load(bytes, format?)` | `kf:load` | `bytes`, optional `format` with `data-formats` | `kf:loaded` |
| `setLighting(patch)` | `kf:lighting` | `patch` | `kf:lit` |
| `resetLighting()` | `kf:reset-lighting` | None | `kf:lit` |
| `importSettings(json)` | `kf:settings` | `json` string up to 5 MiB | `kf:updated` |
| `resetSettings()` | `kf:reset-settings` | None | `kf:updated` |
| `setMode(mode)` | `kf:mode` | `mode` | `kf:updated` |
| `setDirection(direction)` | `kf:direction` | `direction` (front, back, left, right, top or bottom) | `kf:updated` |
| `setFOV(fov)` | `kf:fov` | `fov` (10–90 or `'auto'`) | `kf:updated` |
| `resetCamera()` | `kf:reset-camera` | None | `kf:updated` |
| `setInspection(patch)` | `kf:inspect` | `patch` | `kf:updated` |
| `setPartVisible(index, visible)` | `kf:part` | `index`, `visible` | `kf:updated` |
| `setMorph(index, value)` | `kf:morph` | `index`, `value` | `kf:updated` |
| `resetMorphs()` | `kf:reset-morphs` | None | `kf:updated` |
| `setClip(index)` | `kf:clip` | `index` | `kf:updated` |
| `play()` / `pause()` | `kf:play` / `kf:pause` | None | `kf:updated` |
| `playAll()` | `kf:play-all` | None | `kf:updated` |
| `restPose()` | `kf:rest` | None | `kf:updated` |
| `seek(seconds)` | `kf:seek` | `seconds` | `kf:updated` |
| `setLoop(loop)` | `kf:loop` | `loop` | `kf:updated` |
| `setSpeed(speed)` | `kf:speed` | `speed` | `kf:updated` |
| `getState()` | `kf:state` | None | `kf:status` with `state` |

All replies to requests include `v:1` and the request ID. The state summary has `mode`, `modes`, `fov`, counts for `parts`, `morphs` and `clips`, the boolean `canPlayAll`, and the `playback` and `inspection` objects. It omits filenames, paths, model text, file data and settings. Deploy the parent helper and child from the same build. The helper validates the exact reply fields.

`playback` contains `clip`, `time` in seconds, `playing`, `speed` and `loop`. For a group, `activeClips` lists its zero-based indices in file order, even while paused. The longest member supplies `clip`. With no clips, `clip` is −1. A request to play a group when `canPlayAll` is false returns `kf:error` and preserves the pose.

The receiver ignores messages that are out of sequence, disabled, malformed or sent during a load. An accepted operation that fails consumes its ID and receives `kf:error` without parser details.

## Host and origin boundaries

Both endpoints check the other window and exact origin. The child pins the parent to its own origin by default. For a separate viewer origin, set `parentOrigin` in the deployed child script to the intended parent origin, use its exact viewer URL in the host, and authorize only that pair in the deployed `frame-src` and `frame-ancestors` policies. Keep the receiver's `connect-src 'none'` policy. The local example server permits only same-origin framing. Opaque origins such as `file:` and a sandbox without an origin cannot complete this handshake.

On a separate origin the frame skips the fullscreen check by default. Some WebKit builds report a policy violation even when querying fullscreen availability in a restricted frame. To enable the button, add `data-fullscreen` to the child's `main` element and `allow="fullscreen"` to the parent iframe. Check that the host's permissions policy also allows it. Same-origin examples retain the normal feature check. To disable it explicitly in a custom integration, pass `fullscreen:false` to `createViewer`.

Use the API only between trusted endpoints. The host chooses the frame URL. Neither endpoint accepts a model URL or a credential in the protocol. Same-origin pages can also access each other's DOM through the browser, so isolate untrusted content on a separate origin.
