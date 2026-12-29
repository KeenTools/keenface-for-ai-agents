---
name: keenface-studio
description: Connect or test KeenFace Studio MCP, quote or build a 3D head from photos in chat, check a Studio head, or export GLB, OBJ or MetaHuman files.
license: Apache-2.0
---

<!-- Copyright 2026 KeenTools LLC -->

# KeenFace Studio

Reply briefly in the user’s language. Answer questions without changing the draft. Stop on cancellation or a declined quote. Never request secrets or publish source photos.

Studio and MCP use the same heads and free previews. API v2 shares the credit balance but keeps its own heads. Use the keenface-api skill for an API head and keenface-viewer for a local model.

Find existing Studio heads with `list_heads` or read one with `get_head`. Resume active builds. Keep heads private. A download, screenshot or shared chat never authorizes publication. Use `share_head` or `unshare_head` only when available and explicitly requested for that head. Anyone with the resulting public `sessionUrl` can view it.

## Connect and test

This skill doesn’t connect KeenFace. In [AI chats](https://keenface.ai/docs/mcp#ai-chats), add `https://mcp.keenface.ai/mcp` manually with Streamable HTTP and OAuth. No API key is needed. Use this prompt for [coding agents](https://keenface.ai/docs/mcp#coding-agents).

> Add KeenFace MCP at https://mcp.keenface.ai/mcp for my account across all projects in this client. Use Streamable HTTP and OAuth. Reuse a matching entry, keep other settings, ask before replacing a conflict, and leave trust and sign-in to me.

Check for duplicates and scope conflicts first. If needed, offer manual setup for [Codex CLI](https://keenface.ai/docs/mcp#codex-setup), [Claude Code](https://keenface.ai/docs/mcp#claude-code-setup), [Grok Build (Cursor)](https://keenface.ai/docs/mcp#cursor-setup) or [VS Code with Copilot](https://keenface.ai/docs/mcp#vscode-setup). Leave unknown folders untrusted.

For a [connection test](https://keenface.ai/docs/mcp#test-connection), call only `get_account` in this chat. No photo search, upload, quote, build or charge. Hide account data. On success ask only “Whose 3D head would you like to build?” in the user’s language. Never claim to see a separate Studio session.

On failure, name the problem and give one [recovery step](https://keenface.ai/docs/mcp#access).

- **Tool unavailable** — Connect or enable KeenFace in this chat.
- **Connection failed** — Refresh the client’s tools and retry.
- **Sign-in required** — Guide the user through client OAuth. Retry `get_account` on return. If the chat can’t resume, have them select KeenFace in a new chat and repeat the test. Stop if they decline.
- **Access revoked** — Have the user choose **Allow again** in [MCP and Connected Apps](https://keenface.ai/connected-apps), reconnect in the client and retest.

## Select photos

Start with supplied photos, even without text. Wait for promised files. Honor search requests and restrictions like “my photos only” throughout. For a private subject or unavailable search, ask for a photo only if needed. One portrait can suffice.

For an authorized search, clarify only what’s ambiguous. A song or event can identify the era. Pick complementary views from that era. Skip groups, duplicates and tiny, blurred or obscured faces. A search alone ends with the results. A request to find and use photos covers importing matches and preparing a free quote within the requested scope.

- **Chat** — Pass host-provided file references (`file_id` and `download_url`) to `add_photos` in `files`. A visible attachment or generated image may lack a transferable file.
- **Web** — Use accessible direct image URLs in `image_urls`. Pages, search cards and local paths cannot supply image bytes.
- **Disk** — Call `create_photo_upload_url` per file. Verify each signed PUT succeeded with HTTP 2xx before passing its `uploadId` to `add_photos` in `upload_ids`.
- **Browser fallback** — Send the private link from `create_photo_upload_link`. Leave it for the user to open on the device with the photos. After upload, pass `uploadLinkId` as `upload_link_id` to `get_upload_link_photos`.

For an exact selection, require every photo. If one is missing, recover that photo or ask before changing the set. Use `allow_partial=true` only for a flexible choice of direct `image_urls` in `add_photos`. Pass the requested mode, settings and any `minimum_photo_count`. Check the actual views and source positions. Exclude duplicates, rejected links and unchecked candidates.

- `selectionStatus=draft_ready` already includes a quote. Review it directly.
- `selectionStatus=needs_sources` has no quote. Keep the staged IDs and requirements. Seek more matches within the authorized source or ask for the missing views. A request to continue searching never approves a build.

Keep each view’s `photoId` private to this chat. Never pass bytes or base64 in tool arguments. Allow additions, removals, replacements, reordering and alternatives for specific views. Keep unaffected views in order and reuse valid IDs. Never delete originals or reintroduce rejected views. If none remain, ask for a new photo.

## Quote and confirm

For staged photos without a current quote, call `prepare_head` with distinct `photo_ids` in order, `mode` and requested options. Set `expected_photo_count` to the intended selection size when supported. Ignore the account-wide staged count. In chat use **Scan Reconstruction** Off or On.

- **Off** (`reference`, default) — 1–15 casual or web photos. Cleaned PBR, automatic focal length, no per-photo expressions.
- **On** (`studio`) — 2–15 views of a still subject from a [controlled shoot](https://keenface.ai/guidelines) in steady light. Supports `texture` (`pbr` or `raw`), `cleanup` (`on` or `off`, PBR only), `focal_length_mm` (35 mm equivalent) and `expressions_enabled` for per-photo morphs independent of ARKit.

Use On for confirmed shoots unless asked otherwise. If asked for On with casual, mixed or web photos, suggest Off once. Respect the choice and confirm cost separately.

Check the draft’s photos, order, settings, expiry and cost. Show the actual selection once using the draft card, matching attachments or inline previews. Keep the tool’s numbering and label missing previews in place. If none are visible, summarize the selection. Never substitute another photo, expose signed photo URLs, embed remote images in Markdown or ask users to trust remote hosts.

Ask one question with the selection. For `buildKind=preview` ask “Build the head (1 free preview)?” For a paid quote ask “Build the head ({priceCredits} credits)?” If the user wants files, use `filesIncluded` and `downloadCostCredits` to explain any separate charge.

**Wait for explicit approval of this exact draft.** After expiry or a change to photos, settings, price, preview availability or download terms, restage missing or consumed photos as needed. Get a fresh quote and ask again even at the same price.

Skip unsolicited download checks, balances, receipts and sales prompts. Use `get_account` for account or price questions. `phoneVerificationRequired=false` means no check is needed. `null` means unknown. Only `phoneVerified=true` confirms verification.

If blocked, stop, keep the selection and give the returned link for registration, terms, phone verification or billing on the connected account. Never collect codes or direct users to Studio’s Create button. On return, recheck eligibility, requote the same photos and settings or refresh the retry price, and obtain fresh approval.

## Follow one build

Call `create_head` once with the approved `draftId` as `draft_id`. Save `headId`. If the response is lost, check `list_heads` and inspect candidates with `get_head`. Resume a known head. If the start is still uncertain and approval remains valid, replay only the same `draft_id` or, for a retry, the original failed `head_id` and identical options. Never start another build to check status.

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

For a requested retry, check `retryable` and `get_account`. If `previewsRemaining` is positive, quote one free preview. Otherwise quote `creationCostCredits` or legacy `headPriceCredits`. Get fresh explicit approval. Pass the failed `head_id` and approved `expected_build_kind` (`preview` or `paid`) to `retry_failed_head`. Set `switch_to_reference_mode=true` only for an approved switch when `canRetryWithoutScan` allows it. Follow the returned head ID.

## Requested exports

Remember explicit requests and formats until delivered or cancelled. “For Blender” alone doesn’t count. Answer access questions from the requested head’s `status.downloadsUnlocked` in `get_head`. The balance and account-wide download flag cannot establish access to that head.

Call `get_head_downloads` only for a requested export once the head is ready. Pass `head_id` and `format` even if the Studio browser is signed out. If MCP requires authorization, reconnect and resume the same request. Default to `glb`. Use `obj_zip` or `metahuman_zip` for archives. On older servers omit unsupported parameters and select the matching entry.

Return only the requested private link from `directFiles`, or save the file directly when asked and verify the save. Never send credentials to the link or automate Studio buttons. Refresh expired links through MCP.

On `downloads_locked`, explain the returned reason and give the relevant link. For `preview_unpaid`, the owner must choose **Download** in Studio to buy that head. Adding credits alone leaves it locked. For account restrictions, follow the returned billing guidance. Never purchase a file. Recheck the same head after the user resolves the restriction.

| Goal | Export |
| --- | --- |
| Animate a face | Full GLB with 51 ARKit blendshapes. No animation clip. |
| Edit the neutral mesh | Textured OBJ ZIP with quads and no blendshapes. |
| Conform in MetaHuman Creator | MetaHuman ZIP with an FBX head template and 4K PBR maps. |
| Print or inspect geometry | STL or PLY in Studio, geometry only. |
| Recover camera placement | Scene FBX or Scene GLB in Studio, only for Scan Reconstruction with solved cameras. |

For browser exports, use `browserFiles` and the returned Studio link. The format codes are `stl`, `ply`, `scene` (GLB) and `scene-fbx`. Give instructions only for the requested format.
