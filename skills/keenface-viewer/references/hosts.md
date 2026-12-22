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

The separate stream build uses a short-lived bearer ticket in the tool result's UI metadata. Build the viewer, then run `node examples/mcp-apps/export.mjs` from the viewer directory. The generated `dist-stream.ts` is distributed with LICENSE and THIRD_PARTY_NOTICES. Replace the origin placeholder only with the fixed HTTPS MCP service origin. The host must support MCP Apps, WebGL 2 and the declared connect domain. Run `node examples/mcp-apps/stream-test.mjs` for the simulated host test.

The server must verify ownership and download permission at issuance and redemption. A recipient can retain any geometry delivered to a browser. For locked previews return a poster and a private Studio link. Never put OAuth tokens, asset URLs or tickets in model-visible content.
