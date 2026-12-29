<!-- SPDX-License-Identifier: Apache-2.0 -->
# Inline GLB preview for MCP Apps

This local example builds one self-contained HTML resource for a chat host. A tool result identifies a preview, the widget asks the host for the authorized bytes, and the viewer draws the model inside the message. There is no server, account registration or service configuration in this example.

## Build a widget

Use the repository's [build instructions](../../README.md#build-and-test) first. Run the following commands from the package directory (`viewer/` in the combined repository).

```sh
npm run build --prefix examples/mcp-apps
```

This writes `dist/mcp-view.html`. The default preview supports orbit, zoom, shading, wireframe and available texture channels. Use the build flags below for larger models, the [inspector](../../docs/inspector.md) and a different parent origin.

```sh
npm run build --prefix examples/mcp-apps -- --inspector
npm run build --prefix examples/mcp-apps -- --chunks
npm run build --prefix examples/mcp-apps -- --chunks --inspector --host-origin=https://chat.example
```

Each command replaces the same file. A normal root build restores the compact variant. To get an HTML string in memory, use `await widget({chunks:true, inspector:true, hostOrigin:'https://chat.example'})` from [build.mjs](build.mjs). No incoming message can switch variants or change the trusted origin.

| Transport | Host tool | Decoded limit | Reads per model |
| --- | --- | --- | --- |
| Default | `read_glb_preview` | 3 MiB | One |
| `--chunks` | `read_glb_preview_chunk` | 96 MiB | 1–32 sequential reads of up to 3 MiB |

Both tools belong to this example. The embedding application implements the matching tool using the MCP Apps bridge. A host that implements only the compact tool must use the default transport.

In the inspector variant, the user can search long animation lists, seek to a time in seconds and choose **Play all** for clips that move different nodes. These controls operate inside the widget. The MCP host receives no clip names or playback state and cannot issue playback commands.

The default and chunked builds accept a single self-contained GLB. They decode one image at a time and limit uploaded texture edges to 2,048 pixels. No file picker, fullscreen request, format importer, media player, host SDK or sample model travels in the artifact. The inline script and style hashes are derived from the exact emitted content. Their content security policy blocks network connections. The separate [ticket-based build](#authorized-studio-widget) allows one fixed service origin.

## Connect a trusted host

1. Set `--host-origin` to the exact HTTPS origin of the immediate parent bridge. Include a non-default port if needed. Omit the trailing slash. Paths, credentials, query strings, fragments and wildcards are rejected. The default `https://host.example` belongs to the local test fixture. The bridge checks both the source window and origin. An opaque parent origin cannot use this transport.
2. Serve the resulting HTML through the host's UI resource mechanism. Use a separate widget origin and restrict framing to the authorized host in the response policy. Keep the script and stylesheet bytes intact.
3. Answer `ui/initialize` for the protocol version implemented here, `2026-01-26`, with `hostCapabilities.serverTools` available. Wait for `ui/notifications/initialized` before delivering the tool result.
4. Send one successful `ui/notifications/tool-result` using the contract for the compiled transport below. The host issues the opaque identifiers. Use 16–64 ASCII letters, digits, hyphens or underscores for each.
5. Authorize every read against the current user, conversation, widget instance and selection. Check expiry and revocation before returning bytes. Keep model data in `_meta.glbBase64` using standard padded base64 up to 4 MiB of text per response. Keep credentials, signed URLs and filesystem paths on the server. Exclude selections, model bytes and tool errors from logs.
6. Send `ui/resource-teardown` when removing the message. The widget destroys its viewer, releases the WebGL context and acknowledges the request.

### Default transport

The widget calls `read_glb_preview` exactly once with `{selection}`. These are the initial tool result and the read result.

```js
const selected = {
  content: [{type:'text', text:'A 3D preview is available.'}],
  _meta: {selection: opaqueSelection}
}

const preview = {
  content: [],
  _meta: {glbBase64: authorizedBase64}
}
```

### Chunked transport

Bind a new `selection` to one immutable `snapshot` of the authorized GLB. Keep the same snapshot throughout the transfer, even if an export with the same filename changes. Use byte counts throughout. The initial result has exactly three fields in `_meta`.

```js
const selected = {
  content: [{type:'text', text:'A 3D preview is available.'}],
  _meta: {selection, snapshot, total: glbByteLength}
}
```

The widget calls `read_glb_preview_chunk` with exactly `{selection,snapshot,total,offset,length}`. The first offset is zero. Each length is `Math.min(3 * 1024 ** 2, total - offset)`. Only the last range can be shorter than 3 MiB. The next request begins at the previous offset plus its length. For example, a 7 MiB GLB needs two 3 MiB reads and a final 1 MiB read.

On the server, validate the arguments against the authorized snapshot and its stored cursor. Reject stale, concurrent, repeated and out-of-order reads. Serialize each cursor update and stop serving an expired, cancelled or superseded selection. Read exactly the requested range from that immutable version. Recheck access after asynchronous work. Return `{isError:true,content:[]}` on any mismatch. A successful response echoes the five verified fields plus the independently encoded range.

```js
const result = {
  content: [],
  _meta: {selection, snapshot, total, offset, length, glbBase64}
}
```

The widget checks the pending JSON-RPC ID, the six metadata fields, the GLB 2.0 header and declared size, and every decoded range length. It collects immutable blobs and gives the assembled file to the viewer only after the final range. The host remains responsible for ensuring every byte belongs to the selected snapshot. Identifiers are lookup keys. They confer no access rights.

### Limits and cleanup

One widget handles one preview and ignores duplicate grants. Initialization, selection and each read have a ten-second deadline. Chunked transfers have an additional 90-second deadline for all reads together. Rendering has 10 seconds by default or 30 seconds in the chunked build. Cancellation or failure stops new reads, releases partial data and displays a local fallback. Late replies are ignored. Use a fresh widget for another preview.

Check the host's own message limit. It must accommodate up to 4 MiB of base64 plus JSON framing. The 96 MiB ceiling limits transfer size. Geometry, decoded images, the GLB itself and GPU resources still need memory. Prefer a smaller derivative on constrained devices. Offer a separate authorized download if the host cannot display the model. Anyone able to run scripts in the widget can read its model.

## Verify the local example

```sh
npm ci --ignore-scripts --prefix examples/mcp-apps
npm test --prefix examples/mcp-apps
```

The [test](test.mjs) builds all four variants and a separate [test host](host.js) in memory. Playwright fulfills two reserved origins locally. The generated GLBs include a model over 6 MiB with geometry and animation in the last range. The tests exercise the handshake, custom parent origin, malformed grants and ranges, revocation, snapshot changes, deadlines and cleanup during transfer, decoding and playback. A full-size Expression Study preview runs in a 320 × 440 frame. Set `KFV_BROWSERS=chromium,firefox,webkit` to run the full browser matrix. Keep [TEST_HOST_NOTICES](TEST_HOST_NOTICES) with the test fixture.

For web pages that need multiple loads or alternate formats, use the separate [iframe example](../../docs/iframe.md). Its messages are independent of MCP Apps.

## Authorized Studio widget

Use this variant to display **one ready, unlocked head**. It expects a host and a service that already issue and redeem short-lived tickets. The example does not sign in, poll a build, request a purchase or generate an image. For a queued build use the host's progress UI. For a locked preview return a picture and a private Studio link in the chat. Anyone who receives geometry in a browser can retain it.

After the viewer build, run the exporter with the exact HTTPS origins of the immediate parent bridge and the model service. They play different roles. A sandbox proxy can be the parent even when the chat uses another domain.

```sh
node examples/mcp-apps/export.mjs --host-origin=https://chat.example --service-origin=https://mcp.example
node examples/mcp-apps/stream-test.mjs
```

The exporter writes `dist-stream.ts` with a `widgetHtml` string. Distribute it with `LICENSE` and `THIRD_PARTY_NOTICES`. Add `--inspector` for pose and animation controls. Omitting the host selects the local fixture `https://host.example`. Omitting the service leaves the literal `__KF_ORIGIN__` in the endpoint and content security policy for a trusted build step. Never derive either origin from tool input or results.

1. Serve the resource on its own origin. In the resource's `_meta.ui`, declare `csp.connectDomains` containing only the chosen service origin and `availableDisplayModes: ['inline','fullscreen']` if supported. The viewer also advertises its modes at initialization for older clients. Only the immediate parent can complete the [MCP Apps handshake](https://github.com/modelcontextprotocol/ext-apps/blob/main/specification/2026-01-26/apps.mdx). Include `hostInfo`, `hostCapabilities` and `hostContext` in the response. An empty context works for inline display.
2. After initialization send one successful `ui/notifications/tool-result`. Issue a ticket of 32–2048 ASCII letters, digits, hyphens or underscores. Keep it in UI-only metadata. If the host sent a `show_head` input, return the matching `structuredContent.headId`. That field alone is sufficient for a direct selection. For `retry_failed_head`, identify the tool in `hostContext.toolInfo.tool.name` and return the original failed ID in `retryOf` alongside the new `headId`. A ready build card can also supply its status as shown below. Legacy results with only a ticket work when the host did not send an explicit selection.

```js
const params = {
  content: [],
  structuredContent: {
    headId, interactive: true,
    status: { state: 'ready', downloadsUnlocked: true }
  },
  _meta: { ticket }
}
```

3. The widget makes one `POST /mcp/viewer` with a bearer ticket. It omits cookies and referrer, disables the cache and rejects redirects. Allow the widget origin and the `Authorization` header in CORS. Return a self-contained GLB with status 200, type `model/gltf-binary` and `Cache-Control: private, no-store`. Both the declared transfer size and decoded body must fit 96 MiB. The browser checks the GLB's internal length against the decoded bytes. A compressed HTTP response can declare a different length.
4. The handshake has 15 seconds. After 75 seconds without a result the widget shows a waiting message and can still accept a late first result. Transfer and rendering together have 90 seconds from ticket delivery. Cancellation or teardown aborts the request and releases the viewer. Duplicate grants cannot restart it.
5. Fullscreen uses `ui/request-display-mode` on a user action and follows host context changes. Resizing preserves the camera and selected shading. On touch screens drag the model to orbit, or swipe the right edge to scroll the surrounding conversation. If a host cancels a touch or pen drag, the widget offers rotation and zoom buttons in the same viewport. Close them or press Escape to bring back the regular view controls. The help panel also offers step controls. The viewer uses `normalY:'auto'` for this preview. For a known API v2 file follow the [API v2 guide](../../docs/keenface-v2.md).

Check ownership, download rights and expiration on the server at issuance and redemption. Client checks only reject contradictory results. Keep OAuth tokens, model URLs and tickets out of chat text, structured content and logs. The local test simulates the host and service with generated models, including compressed responses, access denial, late messages, cancellation and display changes. It never connects to a live account.
