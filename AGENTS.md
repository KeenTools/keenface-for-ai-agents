# KeenFace agent guide

Use [KeenFace Studio MCP](README.md#keenface-studio-mcp) for interactive work and the [KeenFace API](README.md#keenface-api) for scripts and apps. They share credits but store heads separately.

## KeenFace Studio MCP

Connect to `https://mcp.keenface.ai/mcp` over Streamable HTTP. Use OAuth for interactive sign-in.

1. Check the balance, price and download access with `get_account`.
2. Use `add_photos` for attachments or direct image URLs. For a local file, call `create_photo_upload_url`, run the returned PUT command and pass `upload_id` to `add_photos` in `upload_ids`. For browser uploads, call `create_photo_upload_link`, then `get_upload_link_photos` after upload.
3. Call `prepare_head` with `photo_ids` and `mode`. Use `reference` for everyday photos of one person. Reserve `studio` for deliberate multi-angle shoots in even light.
4. Show thumbnails, settings, cost, projected balance and download limits. Wait for explicit approval before calling `create_head` with `draft_id`. If inputs change or the draft expires, get a new quote and approval.
5. Poll `wait_for_head` with the same `head_id`. If you lose the ID, check `list_heads`. When `ready`, return the private Studio link and available downloads. Share publicly only on request.

For a ready head, `get_head_downloads` returns direct links for GLB, OBJ ZIP and MetaHuman ZIP. For browser exports, share the Studio link and the steps the tool returns. Explain any download restrictions.

On `failed`, explain the error. `restore_failed_head_photos` is free. `retry_failed_head` starts a new paid build and requires fresh approval.

## KeenFace API v2

Use the [API reference in Markdown](https://keenface.ai/docs/reference.md) and [OpenAPI schema](https://keenface.ai/docs/schema.yaml). Load an [API key](https://keenface.ai/api-keys) from `KEENFACE_API_KEY`. Keep it out of chat, logs and source control.

### Request a quote

Validate `portrait.jpg` and get a quote without creating a head.

```sh
curl --fail-with-body 'https://api.keenface.ai/v2/heads?dry_run=true' \
  -H "Authorization: Bearer ${KEENFACE_API_KEY:?Set KEENFACE_API_KEY}" \
  -F 'photos=@portrait.jpg'
```

### Create and download

1. Show `credits.cost` and check `credits.sufficient`. With sufficient credits and explicit approval, submit the same input to `POST /v2/heads` with a unique `Idempotency-Key`. Save `id`. Reuse the same input and key for network retries within 24 hours.
2. Poll `GET /v2/heads/{id}?wait=600` while `queued` or `running`. Continue only on `completed`. On `failed`, report `error` and stop.
3. Request `GET /v2/heads/{id}/model` with the query below. Read the JSON `event`. On `retry-after`, wait `data.time_sec` seconds and repeat. On `redirect`, start downloading `data.url` within 20 seconds without sending the API key.

| Output | Query |
| --- | --- |
| GLB with ARKit blendshapes | `?mesh_format=glb&blendshapes=arkit` |
| GLB without blendshapes | `?mesh_format=glb` |
| OBJ ZIP | `?mesh_format=obj` |
| MetaHuman ZIP | `?mesh_format=metahuman` |

With `blendshapes=arkit`, the full GLB includes 51 targets. Match them by name in `mesh.extras.targetNames`. KeenFace omits `tongueOut`.

Omit `blendshapes` for both ZIP formats. The MetaHuman ZIP contains an FBX head template for [Conform from Template](https://keenface.ai/solutions/metahumans).

If downloads are locked, GLB requests return a preview without blendshapes. Both ZIP requests return `403 downloads_locked`. Once unlocked, request the file again using the same head ID.
