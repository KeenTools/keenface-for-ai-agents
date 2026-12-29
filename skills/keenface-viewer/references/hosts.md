<!-- SPDX-License-Identifier: Apache-2.0 -->
# Host integration

## Web app or WebView

Prefer a [direct embed](viewer-api.md) for a trusted application. Give the component a nonzero size before mounting. Keep authentication, network access and private file selection with the host. Use a typed array's exact byte range. Render only after the load promise resolves. Keep controls accessible with touch and keyboard. Call `resize()` after revealing hidden content and `destroy()` on unmount.

WebViews need WebGL 2 and local module support. Restrict navigation and scope native bridges to trusted content. Treat any bytes delivered to the client as readable by that client. A viewer cannot enforce secrecy of a downloadable model.

## Iframe

Serve the generated `frame.html`, `parent.js` and sibling modules from trusted origins. See `docs/iframe.md` in a source checkout. The default example is same-origin. For a separate origin configure both sides with exact allowed origins, validate the source window and restrict framing in the response policy.

```js
import { connectFrame } from './dist/parent.js'

const frame = document.querySelector('#preview')
const preview = connectFrame(frame, new URL('./dist/frame.html', import.meta.url), 60000)
await preview.ready
await preview.load(await glbFile.arrayBuffer())
// On unmount call preview.destroy() and remove the iframe.
```

Use an iframe with a title and a real size. Await every request before the next one. Transferring an ArrayBuffer detaches it. Keep a copy only when needed. The child accepts GLB by default. In the child HTML add `data-formats` for additional model formats, `data-inspector` for the dock and `data-controls` for remote controls. Local panel access and parent commands are independent. Send a ZIP for a model with companions. For calibrated photos run the photo API inside a trusted frame.

## MCP Apps

Build from source. Use the actual immediate parent HTTPS origin. Confirm that the chat client supports interactive MCP Apps resources. Do not install an integration or change service settings just to create a demo.

```sh
npm run build
npm run build --prefix examples/mcp-apps -- --chunks --inspector --host-origin=https://chat.example
```

The second command writes `dist/mcp-view.html`. The first command alone produces the compact fixture pinned to `https://host.example`. Each build replaces the same output path. The optional inspector runs inside the widget.

- A compact widget requests `read_glb_preview` for `_meta.selection` and accepts `_meta.glbBase64` up to 3 MiB decoded.
- A `--chunks` widget requires `_meta:{selection,snapshot,total}` and a host tool named `read_glb_preview_chunk`. Authorize the user for every range of the same immutable snapshot. The widget requests `{selection,snapshot,total,offset,length}` sequentially, up to 3 MiB per range and 96 MiB overall. Reply with `content:[]` and those exact fields plus `glbBase64` in `_meta`. Encode each range independently. Allow 4 MiB of base64 plus message overhead per full reply.
- These tool names belong to the example. They are not built into a generic MCP host. Keep opaque IDs, preview bytes and signed links out of model-visible content. Deliver only an authorized self-contained GLB. Send `ui/resource-teardown` when removing the message.
- Check `examples/mcp-apps/README.md` for handshake, timeouts and cancellation. If interactive rendering is unavailable, offer a local file or a trusted web embed. Distinguish testing a local fixture from a live client integration.

## Authorized Studio widget

Use the ticket-based example for one ready, unlocked head in a host that implements the service contract. Run these commands in the viewer package after building.

```sh
node examples/mcp-apps/export.mjs --host-origin=https://chat.example --service-origin=https://mcp.example
node examples/mcp-apps/stream-test.mjs
```

Use the actual immediate parent origin, including a sandbox proxy if present. The host default is a fixture. The service default leaves a placeholder. Add `--inspector` when the user needs shape controls. Ship `dist-stream.ts` with the license and notices. Declare the service in `_meta.ui.csp.connectDomains`. Declare supported display modes in `_meta.ui.availableDisplayModes`. The host owns fullscreen and safe areas. In an inline touch view, swipe the right edge to scroll the chat. If the client interrupts a drag, use the rotation and zoom buttons. Confirm that turning, changing modes and resizing retain the same GLB.

Check access at issuance and redemption. The host supplies `_meta.ticket` in the tool result. The widget makes one authorized POST for up to 96 MiB of decoded GLB data. This preview uses `normalY:'auto'`. Keep credentials, tickets and asset URLs out of model-visible content. Use a poster and a private Studio link for a locked head. The example tests a ready result locally. Use the Studio skill for live build progress and retry rules.
