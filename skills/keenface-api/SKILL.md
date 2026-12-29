---
name: keenface-api
description: Write or debug scripts and app integrations that create 3D heads from photos, track jobs and download models through the KeenFace HTTP API v2.
license: Apache-2.0
---

<!-- Copyright 2026 KeenTools LLC -->

# KeenFace API v2

Use the [Markdown reference](https://keenface.ai/docs/reference.md) for examples and the [OpenAPI schema](https://keenface.ai/docs/schema.yaml) for exact fields. API v2 works without MCP. Resume an existing API head by ID. For a Studio head, use the keenface-studio skill and MCP. The two services share a credit balance but keep heads separate.

Read an [API key](https://keenface.ai/api-keys) from `KEENFACE_API_KEY`. Send it as a bearer token only to `https://api.keenface.ai/v2`. Keep secrets and signed links out of logs, chat and source control.

## Quote first

For a coding request, write the integration without uploading user photos. A multipart dry run sends the files to KeenFace for validation. It creates no head and reserves no credits. Studio’s free previews don’t apply to API v2.

Use one multipart `photos` field per image, or JSON `photos` with IDs from `POST /v2/photos`. The API does not accept image URLs or base64.

- **Default** accepts 1–15 everyday photos of one person. Omit `texture`, `cleanup` and `focal_length` when creating the head.
- **Scan Reconstruction** takes 2–15 views from a controlled shoot. Set `scan_reconstruction=true`. Use `texture=pbr` or `texture=raw`, with `cleanup` only for PBR. Express manual `focal_length` values in millimeters (35 mm equivalent). API v2 has no per-photo expression setting.

This Python example uses Requests to validate one photo and quote the cost without creating a head.

```python
import os
import requests

base = "https://api.keenface.ai/v2"
key = os.environ["KEENFACE_API_KEY"]
token = f"Bearer {key}"
headers = {"Authorization": token}

with open("portrait.jpg", "rb") as f:
    response = requests.post(
        f"{base}/heads?dry_run=true",
        headers=headers,
        files={"photos": f},
        timeout=60,
    )

response.raise_for_status()
quote = response.json()["credits"]
print(quote["cost"], "credits")
if not quote["sufficient"]:
    print("Insufficient credits")
```

## Create once

1. Show `credits.cost`. Proceed only if `credits.sufficient` is true and the user approves the quoted inputs and cost. Requote any changes. Reopen files and submit the same inputs to `POST /v2/heads` without `dry_run`. Persist a unique `Idempotency-Key` before sending. Save the returned `id`.
2. After an uncertain response, reuse the exact input and key within 24 hours. On `409 idempotency_conflict`, check the input. If identical, back off and retry with the same key. If the conflict persists, stop and retain `error.request_id` for support.
3. Poll `GET /v2/heads/{id}?wait=600` while `queued` or `running`. Allow for the long poll in the client timeout. Continue only on `completed`. Stop on `deleted` or `failed` and report any error. A new build needs a new quote, approval and key.

## Download a completed head

Call `GET /v2/heads/{id}/model` with the desired query. A `completed` head can still have an empty `models` list.

| Output | Query parameters |
| --- | --- |
| GLB with ARKit | `mesh_format=glb` and `blendshapes=arkit` |
| Static GLB | `mesh_format=glb` |
| Neutral OBJ ZIP | `mesh_format=obj` |
| [MetaHuman ZIP](https://keenface.ai/solutions/metahumans) with `head.fbx` | `mesh_format=metahuman` |

Read the JSON `event`. On `retry-after`, wait `data.time_sec` seconds and repeat the same GET. On HTTP 429, honor `Retry-After`. On `redirect`, start a GET of `data.url` within 20 seconds using a fresh client **without the API authorization header**. For an expired link, request the file again using the same head ID.

Match the 51 ARKit targets by name in `mesh.extras.targetNames`. KeenFace omits `tongueOut`. Omit `blendshapes` for both ZIPs. The MetaHuman FBX is a head template. For a completed scan, read solved cameras from `cameras.items` in photo order. Preserve null slots for unfitted photos.

API v2 includes files in the build price. The account may be locked before its first credit purchase or after a full refund. While locked, GLB requests return a preview without blendshapes and ZIP requests return `403 downloads_locked`. After unlocking, request the file again for the same API head. Buying a Studio preview applies only to that Studio head.

For a web embed, use the keenface-viewer skill. Keep credentials and signed URLs on the server. Pass authorized model bytes to the browser.
