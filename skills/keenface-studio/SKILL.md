---
name: keenface-studio
description: Use KeenFace Studio MCP to build a 3D head from photos in chat, check an existing Studio head, or export it as GLB, OBJ or a MetaHuman template.
license: Apache-2.0
---

<!-- Copyright 2026 KeenTools LLC -->

# KeenFace Studio

Use the connected KeenFace MCP tools. If they are unavailable, help the user connect to `https://mcp.keenface.ai/mcp` over Streamable HTTP and let the user sign in with OAuth. No API key is needed. Studio and the API share credits but keep heads separate.

For an existing head, start with `get_head` or find it with `list_heads`. A different export does not require a new build.

## Prepare a quote

Check price, balance and download access with `get_account`. Explain any account restrictions and provide the action link the server returns.

Choose sharp views of one person. Save each returned `photo_id`. Never send base64 in tool arguments.

| Input | How to stage it |
| --- | --- |
| Chat | Pass attachments as `files` or direct image URLs as `image_urls` to `add_photos`. |
| Disk | Call `create_photo_upload_url` per file, complete the signed PUT, then pass each `upload_id` to `add_photos` in `upload_ids`. |
| Browser | Send the link from `create_photo_upload_link`. After upload, call `get_upload_link_photos` with its `upload_link_id`. |

Call `prepare_head` with `photo_ids` and `mode`. Use `reference` for 1–15 everyday photos. Use `studio` (Scan Reconstruction) only for 2–15 deliberate views of a still subject in consistent light. Several selfies still count as references.

Show the thumbnails, settings, cost, remaining balance and download limits. **Wait for explicit approval of this quote.** If the inputs change or the draft expires, prepare a new quote and ask again.

## Build and deliver

1. Call `create_head` once with the approved `draft_id`. Save the returned head ID. If the response is lost, find the build with `list_heads` instead of resubmitting.
2. Repeat `wait_for_head` with that `head_id` while `queued` or `building`. Resume after a timeout with that ID.
3. On `failed`, explain the error. To change inputs, `restore_failed_head_photos` stages copies for free. A new build or `retry_failed_head` requires fresh approval of the cost.
4. On `ready`, return the Studio link and requested files. Use the returned links or refresh them with `get_head_downloads`. If locked, explain the restriction and give the billing link. Share publicly only on explicit request.

| Goal | Export |
| --- | --- |
| Animate a face | Full GLB with 51 ARKit blendshapes. No animation clip is included. |
| Edit the neutral mesh | OBJ ZIP with quads. |
| Conform in MetaHuman Creator | MetaHuman ZIP with an FBX head template. |
| Print or inspect geometry | STL or PLY in the browser. |
| Recover camera placement | Scene FBX or GLB in the browser, only for Scan Reconstruction with solved cameras. |

For browser exports, give the Studio page and the steps returned by the tool.
