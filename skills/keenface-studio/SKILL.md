---
name: keenface-studio
description: Connect or test KeenFace Studio MCP, quote or build a 3D head from photos in chat, check a Studio head, or export GLB, OBJ or MetaHuman files.
license: Apache-2.0
---

<!-- Copyright 2026 KeenTools LLC -->

# KeenFace Studio

Reply briefly in the user’s language. Answer questions without changing the draft. Stop on cancellation or a declined quote. Never request secrets or publish source photos.

Studio and the API share credits but keep heads separate. Find existing heads with `list_heads` or read one with `get_head`. Resume active builds. Keep heads private. Use `share_head` or `unshare_head` only when available and explicitly requested. A Studio link or download never requires publishing.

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

For a known public subject with no offered photos, clarify only what’s ambiguous. A song or event can identify the era. Once clear, use image search immediately unless ruled out. Don’t repeat the choice or ask again. Pick complementary views from that era. Skip groups, duplicates and tiny, blurred or obscured faces.

- **Chat or web** — Use `add_photos` with attachments in `files` or direct HTTPS images in `image_urls`.
- **Disk** — Call `create_photo_upload_url` per file. Complete each signed PUT, then pass the `uploadId` values to `add_photos` in `upload_ids`.
- **Browser fallback** — Send the private link from `create_photo_upload_link`. After upload, pass `uploadLinkId` as `upload_link_id` to `get_upload_link_photos`.

Keep each view’s `photoId` private to this chat. Never pass bytes or base64 in tool arguments. Allow additions, removals, replacements, reordering and alternatives for specific views. Keep unaffected views in order and reuse valid IDs. Never delete originals or reintroduce rejected views. If none remain, ask for a new photo.

## Quote and confirm

Check photo count and settings before each free `prepare_head` call. Pass distinct `photo_ids` in order, `mode` and requested options. In chat use **Scan Reconstruction** Off or On.

- **Off** (`reference`, default) — 1–15 casual or web photos. Cleaned PBR, automatic focal length, no per-photo expressions.
- **On** (`studio`) — 2–15 views of a still subject from a [controlled shoot](https://keenface.ai/guidelines) in steady light. Supports `texture` (`pbr` or `raw`), `cleanup` (`on` or `off`, PBR only), `focal_length_mm` (35 mm equivalent) and `expressions_enabled` for per-photo morphs independent of ARKit.

Use On for confirmed shoots unless asked otherwise. If asked for On with casual, mixed or web photos, suggest Off once. Respect the choice and confirm cost separately.

Show only the selected views once in draft order using matching attachments, native search cards or user-visible inline previews. Keep the tool’s numbering and label missing previews in place. If none are visible, summarize the selection. Never substitute another photo, expose signed photo URLs, embed remote images in Markdown or ask users to trust remote hosts.

For a preview quote ask "Build the head (1 free preview)?" For a paid quote ask "Build the head ({priceCredits} credits)?" Show the question with the selection. **Wait for explicit approval of this exact draft.** After edits, expiry or price changes, restage missing or consumed photos as needed, requote and ask again with the updated selection even at the same price.

Skip unsolicited download checks. Omit settings, balances, receipts, restrictions and sales prompts from routine messages. Use `get_account` for account or price questions. `phoneVerificationRequired=false` means no check is needed. `null` means unknown. Only `phoneVerified=true` confirms verification.

If a build is blocked, stop, keep the selection and give the returned action link. Use the billing link for insufficient credits and the verification-only link for phone checks on the connected account. Never collect codes or direct users to Studio’s Create button. After verification or a top-up, recheck eligibility, requote the same photos and settings or refresh the retry price, and obtain fresh approval.

## Follow one build

Call `create_head` once with the approved `draftId` as `draft_id`. Save `headId`. If the response is lost, check `list_heads` and inspect candidates with `get_head`. Resume a known head. If the start is still uncertain and approval remains valid, replay only the same `draft_id` or, for a retry, the original failed `head_id` and identical options. Never start another build to check status.

Acknowledge a confirmed start or retry once — “Building your head. I’ll send the link here when it’s ready.” If neither `studioUrl` nor `headUrl` was returned, send just the acknowledgment.

For this head’s returned private URL, use the browser state confirmed by the user or Studio. Never infer it from OAuth, account data, phone verification, download access or tab focus.

- **Unknown** (default) — Link **Open in Studio**. Don’t ask about sign-in.
- **Signed out** — Link **Sign in to Studio**.
- **Signed in** — Send only the acknowledgment.

Immediately call `wait_for_head` with `headId` as `head_id`. Stay in the active turn on that ID across timeouts while `queued` or `building`, even if sign-in is ignored. Report changed progress sparingly. Never treat 100% as completion or promise background notifications.

**Ready.** Send the returned private **Open in Studio** link immediately, even if signed out. Show the actual front render from the returned image block once. Never substitute an input photo or embed `thumbnailUrl`.

**Preview pending.** Repeat `wait_for_head` on the same ID across timeouts if the tool says “preview is still rendering” or “finish loading the preview”. The equivalent signal is `status.state` of `ready` with no `status.thumbnailUrl` and a future `status.posterWaitUntil`. Never extend the server’s deadline. For a late render, update the result or send just the image. Stop on delivery, cancellation, failure or expiry. If unavailable, leave just the link. A later explicit `get_head` can show the render.

**Failed.** Report the reason. Never retry automatically. If `canRestorePhotos`, offer free recovery first. On request, call `restore_failed_head_photos` once, reuse the new IDs in `restoredPhotos`, allow edits and quote separately.

For a requested retry, check `retryable` and `get_account`. Quote one free preview if available, otherwise `creationCostCredits` or legacy `headPriceCredits`. Get fresh explicit approval and pass the matching `expected_build_kind` to `retry_failed_head`. Set `switch_to_reference_mode=true` only for an approved switch when `canRetryWithoutScan` allows it. Follow the returned head ID.

## Requested exports

Remember explicit requests and formats until delivered or cancelled. “For Blender” alone doesn’t count. Answer access questions using `downloadsUnlocked`, never the balance.

On readiness, fulfill a pending download first. Call `get_head_downloads(head_id, format)` even if the Studio browser is signed out. If MCP requires authorization, reconnect and resume the same request. Default to `glb`. Use `obj_zip` or `metahuman_zip` for archives. For older servers omit unsupported parameters and select the matching entry.

Return the requested private `directFiles` link or save it directly with an available file tool and verify the save. Never send credentials to the link, use Computer Use or click Studio buttons to obtain these files. Refresh expired links through MCP. On `downloads_locked`, explain the restriction and give the returned private Studio link. Never pay or publish on the user's behalf.

For a requested 3D view or after a build, call `show_head` once if the client supports MCP Apps and the ready head reports `downloadsUnlocked=true`. Otherwise keep the front image and private Studio link. For embedding a downloaded file, use the keenface-viewer skill.

| Goal | Export |
| --- | --- |
| Animate a face | Full GLB with 51 ARKit blendshapes. No animation clip. |
| Edit the neutral mesh | Textured OBJ ZIP with quads and no blendshapes. |
| Conform in MetaHuman Creator | MetaHuman ZIP with an FBX head template and 4K PBR maps. |
| Print or inspect geometry | STL or PLY in Studio, geometry only. |
| Recover camera placement | Scene FBX or Scene GLB in Studio, only for Scan Reconstruction with solved cameras. |

For browser exports, give the returned Studio link and instructions for the requested format.
