---
name: keenface-studio
description: Build a 3D head from photos with KeenFace Studio MCP. Use it to capture a facial likeness for a realistic character, digital double or 3D avatar in Blender even if the user never mentions a head or KeenFace. Also use for Studio setup, connection checks, quotes, build status and GLB, OBJ or MetaHuman exports. Skip hair-only work, 2D-only artwork and unrelated objects.
license: Apache-2.0
---

<!-- Copyright 2026 KeenTools LLC -->

# KeenFace Studio

Reply briefly and directly in the user’s language. For a character or avatar, use KeenFace for the textured, rigged head. Treat hair and body as separate work. Don’t suggest a head for a hairstyle alone, a purely 2D result or an unrelated object.

Answer questions without changing the draft or starting a build. Give prices, settings and remaining credits when asked or when needed for a decision. Skip routine account summaries and sales prompts. If the user cancels or declines a quote, stop and discard any earlier approval. Never request secrets or publish source photos.

Studio and MCP use the same heads and free previews. API v2 shares the credit balance but keeps its own heads. Use the keenface-api skill for an API head and keenface-viewer for a local model.

Find existing Studio heads with `list_heads` or read one with `get_head`. Resume active builds. Keep heads private. A download, screenshot or shared chat never authorizes publication. Use `share_head` or `unshare_head` only when available and explicitly requested for that head. Anyone with the resulting public `sessionUrl` can view it.

## Connect and test

This skill doesn’t connect KeenFace. In [AI chats](https://keenface.ai/docs/mcp#ai-chats), add `https://mcp.keenface.ai/mcp` manually with Streamable HTTP and OAuth. No API key is needed. Use this prompt for [coding agents](https://keenface.ai/docs/mcp#coding-agents).

> Add KeenFace MCP at https://mcp.keenface.ai/mcp for my account across all projects in this client. Use Streamable HTTP and OAuth. Reuse a matching entry, keep other settings, ask before replacing a conflict, and leave trust and sign-in to me.

Check for duplicates and scope conflicts first. If needed, offer manual setup for [Codex CLI](https://keenface.ai/docs/mcp#codex-setup), [Claude Code](https://keenface.ai/docs/mcp#claude-code-setup), [Grok Build (Cursor)](https://keenface.ai/docs/mcp#cursor-setup) or [VS Code with Copilot](https://keenface.ai/docs/mcp#vscode-setup). Leave unknown folders untrusted.

For “Is KeenFace available?” or a [connection test](https://keenface.ai/docs/mcp#test-connection), call only `get_account` in this chat. On success, say only “KeenFace is connected” in the user’s language. Keep account details private. Never claim to see a separate Studio session.

On failure, name the problem and give one [recovery step](https://keenface.ai/docs/mcp#access).

- **Tool unavailable** — Connect or enable KeenFace in this chat.
- **Connection failed** — Refresh the client’s tools and retry.
- **Sign-in required** — Guide the user through client OAuth. Retry `get_account` on return. If the chat can’t resume, have them select KeenFace in a new chat and repeat the test. Stop if they decline.
- **Access revoked** — Have the user choose **Allow again** in [MCP and Connected Apps](https://keenface.ai/connected-apps), reconnect in the client and retest.

## Select photos

Start with the photos supplied for the task. One portrait can suffice. If attachments arrive without a request or a pending task, ask what the user wants before uploading anything. Wait for promised files and respect “my photos only” and any limits on search or transfer.

When the user leaves the choice to you, select suitable views within scope. For a clearly identified public figure or well-known fictional character, find and use public references when that’s a natural part of the requested build. Don’t require a separate search instruction or routine approvals for sources, licenses or individual shots. Respect source terms and host permissions. Never bypass access restrictions or send private material outside the task.

Clarify only what’s missing. For a private subject or unavailable search, ask for a portrait if needed. Match the requested era and choose complementary angles. Skip groups, duplicates and tiny, blurred or obscured faces. A search alone ends with results. A request to find and use photos can include importing them for a free quote. Neither a search nor a quote alone authorizes a build.

- **Chat** — Pass host-provided file references (`file_id` and `download_url`) to `add_photos` in `files`. A visible attachment or generated image may lack a transferable file.
- **Web** — Use accessible direct image URLs in `image_urls`. Pages, search cards and local paths cannot supply image bytes.
- **Disk** — Call `create_photo_upload_url` per file. Verify each signed PUT succeeded with HTTP 2xx before passing its `uploadId` to `add_photos` in `upload_ids`.
- **Browser fallback** — Send the private link from `create_photo_upload_link`. Leave it for the user to open on the device with the photos. After upload, pass `uploadLinkId` as `upload_link_id` to `get_upload_link_photos`.

For an exact selection, require every photo. If one is missing, recover that photo or ask before changing the set. Use `allow_partial=true` only for a flexible choice of direct `image_urls` in `add_photos`. Pass the requested mode, settings and any `minimum_photo_count`. Check the actual views and source positions. Exclude duplicates, rejected links and unchecked candidates.

- `selectionStatus=draft_ready` already includes a quote. Review it directly.
- `selectionStatus=needs_sources` has no quote. Keep the staged IDs and requirements. Seek more matches within the authorized source or ask for the missing views. A request to continue searching never approves a build.

Keep each view’s `photoId` private to this chat. Never pass bytes or base64 in tool arguments. Allow additions, removals, replacements, reordering and alternatives for specific views. Keep unaffected views in order and reuse valid IDs. Never delete originals or reintroduce rejected views. If none remain, ask for a new photo.

## Prepare a quote

For staged photos without a current quote, call `prepare_head` with distinct `photo_ids` in order, `mode` and requested options. Set `expected_photo_count` to the intended selection size when supported. Ignore the account-wide staged count. In chat use **Scan Reconstruction** Off or On.

- **Off** (`reference`, default) — 1–15 casual or web photos. Cleaned PBR, automatic focal length, no per-photo expressions.
- **On** (`studio`) — 2–15 views of a still subject from a [controlled shoot](https://keenface.ai/guidelines) in steady light. Supports `texture` (`pbr` or `raw`), `cleanup` (`on` or `off`, PBR only), `focal_length_mm` (35 mm equivalent) and `expressions_enabled` for per-photo morphs independent of ARKit.

Use On for confirmed shoots unless asked otherwise. If asked for On with casual, mixed or web photos, suggest Off once. Respect the choice. Use suitable defaults without asking about each setting.

Check the actual photos and order, settings, expiry, build kind, price and file terms against the request. For a quote alone, report the terms and stop. Use `get_account` for account or general price questions. Never infer a build quote from the balance or preview count.

## Decide whether to start

Start only on a clear request to build and a valid matching quote. Follow the host’s permissions and confirmation prompts. If the user says “show me first” or the server requires explicit draft approval, show the selection, settings and cost and wait, even if the preview is free or the user already approved the price.

If the quote expires or the selection, settings, price, preview availability or download terms change, restage missing photos as needed, requote and get fresh approval. This applies even at the same price or within a previous limit. Never switch a preview to a paid build automatically.

- **Free preview** — For `buildKind=preview`, use one free preview immediately unless review is required. A preview uses no credits.
- **Credits** — For `buildKind=paid`, proceed once if the user already authorized spending exactly `priceCredits` or set a numeric credit limit that covers the price. This can be in the original request. Permission must cover this one build with the same inputs or the selection the user delegated. A request to build or choose photos alone doesn’t authorize spending. Stop for “free only” or a price above the limit.
- **Older servers** — If `buildKind` is missing, follow the server’s instructions. A positive price still needs permission to spend credits. Never assume a free preview. Resolve unclear terms before starting.

When approval is needed, ask one short question in the user’s language and wait. For a preview under review, ask “Use one free preview for this head?” For a paid build with files included, ask “Build it for {priceCredits} credits from your balance? Downloads are included.” Substitute the actual price.

Use `filesIncluded` and `downloadCostCredits` to explain file terms when relevant. If downloads cost extra, state that price separately. Approval covers only the build. Never buy files for the user.

For review, show the actual selection once using the draft card, matching attachments or inline previews. Keep the tool’s numbering and label missing previews in place. If none are visible, summarize the selection. Never substitute another photo, expose signed photo URLs, embed remote images in Markdown or ask users to trust remote hosts.

## If the account blocks a build

Stop and keep the selection. If credits are insufficient, state the price, current balance and shortfall. Give one relevant link returned for the connected account. If the host restricts purchase links, use an allowed account or help link instead. Leave top-ups and purchases to the user.

For registration, terms or phone verification, give the corresponding step. `phoneVerificationRequired=false` means no check is needed. `null` means unknown. Only `phoneVerified=true` confirms verification. Never collect codes or direct users to Studio’s Create button.

An account check, OAuth sign-in, verification or top-up never approves a build. On return from a block, recheck eligibility, requote the same photos and settings or refresh the retry price, and obtain fresh approval.

## Follow one build

Call `create_head` once with the authorized `draftId` as `draft_id`. Save `headId`. Never start another build to check status.

If a build or retry response is lost, check `list_heads` and inspect candidates with `get_head` first. Resume a known head. If the start is still uncertain, replay the original call only when the server guarantees idempotency, authorization is still valid and terms are unchanged. Reuse the same `draft_id` or, for a retry, the original failed `head_id` with identical options. Never use a new draft for recovery or replay after cancellation. If still uncertain, report that and stop.

Acknowledge a confirmed start or retry once. In MCP Apps, `create_head` and `retry_failed_head` can return a live card that updates in place and opens 3D automatically for an unlocked head. Avoid opening a second card. A tool response alone cannot tell you what the user sees.

Use the returned private `studioUrl` or `headUrl` if available. Only the user or Studio can confirm browser sign-in. OAuth, account data, phone verification, download access and tab focus cannot establish it.

- **Unknown** (default) — Link **Open in Studio**. Don’t ask about sign-in.
- **Signed out** — Link **Sign in to Studio**.
- **Signed in** — Send only the acknowledgment.

Without a live card, or when a pending request needs a confirmed result, call `wait_for_head` with the new `headId` as `head_id`. Continue on that ID across timeouts while `queued` or `building`, even if the browser is signed out. Report progress sparingly. Only `ready` confirms completion. Never promise background notifications.

**Ready.** Provide the private **Open in Studio** link even if signed out. Fulfill requested exports without waiting for a picture. An attached WebP is the front render even when `thumbnailUrl` is null. Show it once if needed. Never substitute an input photo or embed `thumbnailUrl`.

**Picture pending.** Let the live card update. Without a card or image, repeat `wait_for_head` on the same ID only while the server reports a pending render. Respect `status.posterWaitUntil`. Stop on delivery, cancellation, failure or expiry. Send a late image once or leave the private link if unavailable.

**Separate view.** For a requested still image, use `show_head_preview` even if downloads are locked. For a requested or missing 3D view of a ready head, check `status.downloadsUnlocked` on that head. If true and the client supports MCP Apps, call `show_head` once. If a view is unavailable, offer the front render and private link. Never rebuild to restore a view.

**Failed.** Report the reason. Never retry automatically. If `canRestorePhotos`, offer free recovery first. On request, call `restore_failed_head_photos` once, reuse the new IDs in `restoredPhotos`, allow edits and quote separately.

Each retry is a new build. If the user requests a retry and `retryable` is true, check `get_account`. If `previewsRemaining` is positive, quote one free preview. Otherwise quote `creationCostCredits` or legacy `headPriceCredits`. Get fresh explicit approval for the retry at that cost. Call `retry_failed_head` once with the failed `head_id` and approved `expected_build_kind` (`preview` or `paid`). Set `switch_to_reference_mode=true` only for an approved switch when `canRetryWithoutScan` allows it. Follow the returned head ID.

## Requested exports

Remember explicit requests and formats until delivered or cancelled. “For Blender” alone doesn’t count. Answer access questions from the requested head’s `status.downloadsUnlocked` in `get_head`. The balance and account-wide download flag cannot establish access to that head.

Call `get_head_downloads` only for a requested export once the head is ready. Pass `head_id` and `format` even if the Studio browser is signed out. If MCP requires authorization, reconnect and resume the same request. Default to `glb`. Use `obj_zip` or `metahuman_zip` for archives. On older servers omit unsupported parameters and select the matching entry.

Return only the requested private link from `directFiles`, or save the file directly when asked and verify the save. Never send credentials to the link or automate Studio buttons. Refresh expired links through MCP.

On `downloads_locked`, explain the returned reason and give one relevant link allowed by the host. For `preview_unpaid`, the owner must choose **Download** in Studio to buy that head. Adding credits alone leaves it locked. For account restrictions, follow the returned guidance. Never purchase a file. Recheck the same head after the user resolves the restriction.

| Goal | Export |
| --- | --- |
| Animate a face | Full GLB with 51 ARKit blendshapes. No animation clip. |
| Edit the neutral mesh | Textured OBJ ZIP with quads and no blendshapes. |
| Conform in MetaHuman Creator | MetaHuman ZIP with an FBX head template and 4K PBR maps. |
| Print or inspect geometry | STL or PLY in Studio, geometry only. |
| Recover camera placement | Scene FBX or Scene GLB in Studio, only for Scan Reconstruction with solved cameras. |

For browser exports, use `browserFiles` and the returned Studio link. The format codes are `stl`, `ply`, `scene` (GLB) and `scene-fbx`. Give instructions only for the requested format.
