<!-- SPDX-License-Identifier: Apache-2.0 -->
# Inline GLB preview for MCP Apps

This local example builds one self-contained HTML resource for a chat host. A tool result identifies a preview, the widget asks the host for the authorized bytes, and the viewer draws the model inside the message. There is no server, account registration or service configuration in this example.

## Build a widget

Use the repository's [build instructions](../../README.md#build-and-test) first. Run the following commands at the repository root.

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

All builds accept a single self-contained GLB. They decode one image at a time and limit uploaded texture edges to 2,048 pixels. No file picker, fullscreen request, format importer, media player, host SDK or sample model travels in the artifact. The inline script and style hashes are derived from the exact emitted content. The widget's content security policy blocks network connections.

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

The separate stream build uses a short-lived bearer ticket in the tool result's UI metadata. Build the viewer, then run `node examples/mcp-apps/export.mjs` from the viewer directory. The generated `dist-stream.ts` is distributed with LICENSE and THIRD_PARTY_NOTICES. Replace the origin placeholder only with the fixed HTTPS MCP service origin. The host must support MCP Apps, WebGL 2 and the declared connect domain. Run `node examples/mcp-apps/stream-test.mjs` for the simulated host test.

The server must verify ownership and download permission at issuance and redemption. A recipient can retain any geometry delivered to a browser. For locked previews return a poster and a private Studio link. Never put OAuth tokens, asset URLs or tickets in model-visible content.
