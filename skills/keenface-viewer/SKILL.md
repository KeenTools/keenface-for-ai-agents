---
name: keenface-viewer
description: Preview or embed local 3D models with KeenFace Viewer. Use for GLB, glTF, OBJ, FBX and other assets, blendshape or animation inspection, materials and UVs, orbit controls, calibrated KeenFace API v2 photo overlays, iframe previews and inline MCP Apps.
license: Apache-2.0
---

<!-- Copyright 2026 KeenTools LLC -->

# KeenFace Viewer

Start with the model the user has. For a local file, keep it local. Opening a model never requires a build request, a photo upload or an API key. Use a generated sample when the task is to write or verify an integration.

Paths below are relative to the [viewer source directory](https://github.com/KeenTools/keenface-for-ai-agents/tree/master/viewer). Use the [JavaScript reference](https://github.com/KeenTools/keenface-for-ai-agents/blob/master/viewer/docs/api.md) and [generated declarations](https://raw.githubusercontent.com/KeenTools/keenface-for-ai-agents/master/viewer/docs/reference.json) for exact signatures. The [OpenAPI schema](https://keenface.ai/docs/schema.yaml) covers the separate HTTP service. For Studio builds and downloads use keenface-studio. For HTTP automation use keenface-api.

## Choose a delivery path

| Goal | Action |
| --- | --- |
| Open a file now | Open `demo/KeenFace-Viewer.html` in a WebGL 2 browser. Choose the model and its companion files together. For a camera comparison use `demo/KeenFace-Match.html`. |
| Embed in an application | Follow the [viewer API](references/viewer-api.md). Give the host a real size and load a File, Blob or ArrayBuffer. Use the optional inspector for interactive editing. |
| Compare a KeenFace scan with originals | Follow [API v2 and calibrated photos](references/keenface-v2.md). Keep the original photo indices and camera matrix. Fall back to an orbit view when there is no verified pair. |
| Embed in another page, WebView or chat | Follow [host integration](references/hosts.md). Choose the trusted iframe bridge or the MCP Apps widget supported by that host. |
| Open a panorama, map set or Gaussian splat | Use the separate media entry described in the [viewer API](references/viewer-api.md#media). |

Locate the viewer by its `package.json` name `keenface-viewer`. In a source checkout check the repository root and `viewer/`. In a build look for `viewer.js`, `three.js` and `viewer.css` together. A standalone skill contains instructions only. If those files are missing, use the project's supplied build or tarball. Avoid assuming that a public npm package or a CDN exists.

## Inspect and verify

1. Check `model.profile`, `model.quality`, `model.modes` and `model.warnings`. For an upright +Z head, use `profile:'portrait'`. Leave ordinary objects on automatic framing or use `profile:'object'`. For a known KeenFace API v2 GLB set `normalY:'up'`. For the ticket-based MCP preview keep `normalY:'auto'` so authored tangents and derivative normals use their intended conventions.
2. Open **Inspect → Shapes** to search and reset a target, a group or the entire pose. Select by name in the unfiltered data. Pause before editing. A file with shapes may have no timed animation. For motion choose an existing clip under **Animation**. Use **Rest pose** to restore the file pose.
3. For a face check a blink and an open jaw in Material, Clay and Wireframe. Compare geometry normals with the mapped result. For other models inspect parts, UVs and available maps or weights. Distinguish a missing feature in the file from an unsupported import.
4. For a pivot request use **Settings → Scene → 3D orbit center**. Keep Auto unless the user specifies Origin or a point in the original GLB world axes and units. Convert node-local coordinates first. The photo camera stays fixed.
5. Exercise the requested controls, reset and replacement. Confirm the canvas has visible content and no errors. Pause playback and stop the turntable to check that `frames` settles. Call `destroy()` on unmount. Report the browser, device, model, warnings and any unverified conditions.

Keep private photographs, paths, credentials and temporary links out of presets, messages and logs. Preserve the Apache-2.0 license and third-party notices when distributing the viewer.
