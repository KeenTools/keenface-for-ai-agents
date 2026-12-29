<h1 align="center">KeenFace for AI Agents</h1>

<p align="center">
  Create a 3D head from photos in your AI chat or coding agent.<br>
  <a href="https://keenface.ai/docs/mcp">Connect guide</a> ·
  <a href="https://keenface.ai/studio">KeenFace Studio</a> ·
  <a href="https://keenface.ai/features">Features</a> ·
  <a href="#keenface-viewer">Viewer</a> ·
  <a href="#optional-skills">Optional skills</a> ·
  <a href="https://keenface.ai/docs">API docs</a>
</p>

## Get started

Connect your chat app or coding agent to KeenFace Studio via MCP. You don’t need an API key or a skill.

### AI chats

Follow the [steps for your chat app](https://keenface.ai/docs/mcp#ai-chats) to add **KeenFace** manually as a remote MCP server. Paste this URL and select **Streamable HTTP** with **OAuth**.

```text
https://mcp.keenface.ai/mcp
```

Sign in with your KeenFace account, review the permissions and enable KeenFace in your chat.

### Coding agents

Paste this [setup prompt](https://keenface.ai/docs/mcp#coding-agents) into Codex CLI, Claude Code, Grok Build (Cursor) or VS Code with Copilot. Review the change and sign in when prompted.

> Add KeenFace MCP at https://mcp.keenface.ai/mcp for my account across all projects in this client. Use Streamable HTTP and OAuth. Reuse a matching entry, keep other settings, ask before replacing a conflict, and leave trust and sign-in to me.

### Test connection

Select KeenFace in a new chat and paste this [read-only test](https://keenface.ai/docs/mcp#test-connection). It checks access without spending credits.

> Test KeenFace in this chat using only `get_account`. If it works, just confirm the connection in my language. Keep account details private. If it fails, tell me what went wrong and give me one next step.

If the test doesn’t resume after sign-in, select KeenFace in a new chat and paste the test again.

If access was revoked, choose **Allow again** in [MCP and Connected Apps](https://keenface.ai/connected-apps), then reconnect in your app and repeat the test. [Troubleshoot access](https://keenface.ai/docs/mcp#access).

<details>
<summary>Manual setup for coding agents</summary>

Reuse a matching entry. Check for name or scope conflicts before adding a server and keep your other settings.

**Codex CLI**

Run `codex mcp list`. If KeenFace is missing, add it for all your projects on this computer.

```sh
codex mcp add keenface --url https://mcp.keenface.ai/mcp
```

If sign-in doesn’t start, run `codex mcp login keenface`.

**Claude Code**

Run `claude mcp list`. If KeenFace is missing, add it for all your projects.

```sh
claude mcp add --transport http --scope user keenface https://mcp.keenface.ai/mcp
```

If needed, run `claude mcp login keenface` or select `keenface` in `/mcp`.

**Editors**

Follow the manual steps for [Grok Build (Cursor)](https://keenface.ai/docs/mcp#cursor-setup) or [VS Code with Copilot](https://keenface.ai/docs/mcp#vscode-setup). Review the server and sign in, then [test the connection](#test-connection).

</details>

## Build a head

KeenFace builds the textured, rigged head for a realistic character, digital double or 3D avatar. You can add hair and a body separately in Blender. Attach a portrait in chat or ask for a private upload link.

> Make a realistic 3D avatar for Blender from this portrait. Keep my face recognizable.

For a public figure or well-known fictional character, the agent can choose suitable public references when allowed. Say “use only my photos” to limit the selection. Attaching photos, asking for a search or requesting a quote alone won’t start a build.

If the quote offers a free preview for the build you requested, the agent uses one right away. Your app or server may still require confirmation.

To review the selection first, ask the agent to wait.

> Build a digital double from these photos. Show me the selected views and price before you start.

For a paid build, the agent asks before spending from your balance unless you already approved that price or set a credit limit that covers this one build. You can choose your own limit.

> Choose the best views from these photos and build one 3D head. You may spend up to 200 credits from my balance on this build.

If the quote expires or the photos, settings, cost or download terms change, the agent gets a new quote and asks again. A free preview never switches to a paid build automatically. Opening the Studio link keeps your head private.

In chats with [MCP Apps](https://keenface.ai/docs/mcp#recovery), the build card updates in place. It opens a 3D view if you can download that head. For a locked preview, it shows a front image when available. You can also ask for a still image or reopen an existing head.

To download a file, ask for the [format](#export-options) you want. To [unlock a free preview](https://keenface.ai/docs/mcp#downloads), choose **Download** in Studio and purchase that head. Adding credits alone leaves the preview locked.

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="assets/keenface-still.webp">
  <img src="assets/keenface.webp" width="100%" alt="One portrait, the animated 3D head and a close-up of the same expression in clay and wireframe.">
</picture>

We built [this head in Studio](https://keenface.ai/session/7458695f-bcc0-44e5-8609-a5150eeddf72) from one photo. Its full GLB includes [51 ARKit blendshapes](https://keenface.ai/features#arkit-blendshapes) and [4K PBR textures](https://keenface.ai/features#production-ready-texture). The MetaHuman ZIP contains an FBX template in [MetaHuman topology](https://keenface.ai/features#metahuman-topology).

## KeenFace Viewer

Open a local model in the [offline viewer](viewer/demo/KeenFace-Viewer.html) or compare a scan with its calibrated photos in [Match](viewer/demo/KeenFace-Match.html). Download the HTML file and open it in a WebGL 2 browser. Both demos run locally without an account.

The [viewer package](viewer/README.md) also includes a JavaScript library and examples for [iframes](viewer/docs/iframe.md) and [MCP Apps](viewer/examples/mcp-apps/README.md). Your host supplies the model and controls access. Use the KeenFace connection above for Studio builds and downloads.

[JavaScript API](viewer/docs/api.md) · [Machine-readable reference](viewer/docs/reference.json) · [Third-party notices](viewer/THIRD_PARTY_NOTICES)

## Optional skills

Install any of the three skills separately in your project with the [Skills CLI](https://skills.sh/docs/cli). Installing a skill doesn’t connect your app to KeenFace.

**[KeenFace Studio](skills/keenface-studio/SKILL.md)** helps your agent match a character’s face from photos, check the cost, follow the build and export a 3D head through MCP.

```sh
npx skills add KeenTools/keenface-for-ai-agents --skill keenface-studio
```

**[KeenFace API](skills/keenface-api/SKILL.md)** helps your agent write scripts and integrations with the HTTP API. It works without MCP.

```sh
npx skills add KeenTools/keenface-for-ai-agents --skill keenface-api
```

For API scripts, [create an API key](https://keenface.ai/api-keys) and set `KEENFACE_API_KEY` in your server environment. Keep the key out of chat and source control. Studio and API v2 share a credit balance. Each has its own heads and download rules. Free Studio previews apply only to Studio and MCP.

> Write a Python script that turns a photo into a MetaHuman ZIP after I approve the cost.

[Interactive docs](https://keenface.ai/docs) · [API reference](https://keenface.ai/docs/reference) · [OpenAPI schema](https://keenface.ai/docs/schema.yaml)

**[KeenFace Viewer](skills/keenface-viewer/SKILL.md)** helps your agent embed a model, configure the inspector and integrate with an iframe or MCP Apps host.

```sh
npx skills add KeenTools/keenface-for-ai-agents --skill keenface-viewer
```

## Export options

| Available in | Formats |
| --- | --- |
| Studio MCP and API v2 | GLB, neutral OBJ ZIP and [MetaHuman ZIP](https://keenface.ai/solutions/metahumans) with an FBX head template |
| Studio in the browser | STL and PLY (geometry only) |
| Studio in the browser, for [Scan Reconstruction](https://keenface.ai/features#scan-reconstruction) heads with solved cameras | Scene GLB and Scene FBX with those cameras |

Full Studio GLBs include 51 ARKit blendshapes. In API v2, add `blendshapes=arkit` to the GLB request to include them. For scans, the API returns [camera data](https://keenface.ai/docs/reference#cameras) as JSON.

## License

Copyright 2026 KeenTools LLC. The text of this README and all three skill packages are licensed under the [Apache License 2.0](LICENSE).

The [viewer](viewer/LICENSE) includes Apache-2.0 code and generated samples. Its [third-party components](viewer/docs/licenses.md) retain their own licenses.

All images and renders in `assets/` are excluded from the Apache License 2.0. All rights reserved.
