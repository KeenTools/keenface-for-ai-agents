# KeenFace agent guide

Use [KeenFace Studio MCP](README.md#keenface-studio-mcp) for interactive work and the [KeenFace API](https://keenface.ai/docs/reference) for scripts and apps. They share credits but store heads separately.

## KeenFace Studio MCP

1. Check the balance, price and download access with `get_account`.
2. Use `add_photos` for attachments or direct image URLs. If needed, offer a browser upload with `create_photo_upload_link`, then collect IDs with `get_upload_link_photos`.
3. Call `prepare_head` with `photo_ids` and `mode`. Use `reference` for everyday photos of one person. Reserve `studio` for deliberate multi-angle shoots in even light.
4. Show thumbnails, settings, cost, projected balance and download limits. Wait for explicit approval before calling `create_head` with `draft_id`. If inputs change or the draft expires, get a new quote and approval.
5. Poll `wait_for_head` with the same `head_id`. If you lose the ID, check `list_heads`. When `ready`, return the private Studio link and available downloads. Share publicly only on request.

On `failed`, explain the error. `restore_failed_head_photos` is free. `retry_failed_head` starts a new paid build and requires fresh approval.

## KeenFace API v2

Read the [OpenAPI schema](https://keenface.ai/docs/schema.yaml) for request and response types. Load an [API key](https://keenface.ai/api-keys) from `KEENFACE_API_KEY`. Keep it out of chat, logs and source control.

### Check the price

This sends `portrait.jpg` for validation without starting a build or spending credits.

```sh
curl --fail-with-body 'https://api.keenface.ai/v2/heads?dry_run=true' \
  -H "Authorization: Bearer ${KEENFACE_API_KEY:?Set KEENFACE_API_KEY}" \
  -F 'photos=@portrait.jpg'
```

### Create and download

1. Show `credits.cost` and check `credits.sufficient`. After approval, submit the same input to `POST /v2/heads` with a unique `Idempotency-Key`. Save `id`. Reuse the same input and key for network retries within 24 hours.
2. Poll `GET /v2/heads/{id}?wait=600` while `queued` or `running`. Continue only on `completed`. On `failed`, report `error` and stop.
3. Request `GET /v2/heads/{id}/model?mesh_format=glb&blendshapes=arkit`. Read the JSON `event`. On `retry-after`, wait `data.time_sec` seconds and repeat. On `redirect`, start downloading `data.url` within 20 seconds without sending the API key.

With `blendshapes=arkit`, the full GLB includes 51 targets. Match them by name in `mesh.extras.targetNames`. KeenFace omits `tongueOut`.

Accounts with locked downloads receive a preview GLB without blendshapes.

For an OBJ or MetaHuman archive, set `mesh_format` to `obj` or `metahuman` and omit `blendshapes`.
