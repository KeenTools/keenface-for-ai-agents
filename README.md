<h1 align="center">KeenFace for AI Agents</h1>

<p align="center">
  Create 3D heads from photos with your AI agent.<br>
  <a href="https://keenface.ai/studio">KeenFace Studio</a> ·
  <a href="https://keenface.ai/features">Features</a> ·
  <a href="https://keenface.ai/docs">API docs</a>
</p>

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="assets/keenface-still.webp">
  <img src="assets/keenface.webp" width="100%" alt="One portrait, the animated 3D head and a close-up of the same expression in clay and wireframe.">
</picture>

We built [this head in Studio](https://keenface.ai/session/7458695f-bcc0-44e5-8609-a5150eeddf72) from one photo. Its full GLB includes [51 ARKit blendshapes](https://keenface.ai/features#arkit-blendshapes) and [4K PBR textures](https://keenface.ai/features#production-ready-texture). The MetaHuman ZIP contains an FBX template in [MetaHuman topology](https://keenface.ai/features#metahuman-topology).

## Get started

Copy this to your AI agent.

```text
Install both skills in this project
from the GitHub repository
KeenTools/keenface-for-ai-agents
```

| Skill | Example prompt |
| --- | --- |
| [KeenFace Studio MCP](skills/keenface-studio/SKILL.md) | Set up KeenFace Studio MCP and build a head from this photo. Show me the price first. |
| [KeenFace API](skills/keenface-api/SKILL.md) | Write a Python script that turns a photo into a MetaHuman ZIP after I approve the cost. |

Attach a photo in chat or ask for an upload link.

<details>
<summary>MCP guide for humans</summary>

Install the Studio skill with the [Skills CLI](https://skills.sh/docs/cli) or connect directly to the MCP server.

```sh
npx skills add KeenTools/keenface-for-ai-agents --skill keenface-studio
```

Add `keenface` as a remote **Streamable HTTP** server in your MCP client.

```text
https://mcp.keenface.ai/mcp
```

Sign in with your [KeenFace Studio](https://keenface.ai/studio) account when prompted. No API key is required.

**Codex CLI**

```sh
codex mcp add keenface --url https://mcp.keenface.ai/mcp
```

If sign-in doesn't start automatically, run `codex mcp login keenface`.

**Claude Code**

```sh
claude mcp add --transport http keenface https://mcp.keenface.ai/mcp
```

Run `/mcp`, select `keenface` and sign in.

</details>

<details>
<summary>API guide for humans</summary>

Install the API skill without connecting to MCP.

```sh
npx skills add KeenTools/keenface-for-ai-agents --skill keenface-api
```

[Create an API key](https://keenface.ai/api-keys) and set it as the `KEENFACE_API_KEY` environment variable. Studio and the API share credits but keep heads separate.

For a GLB with ARKit blendshapes, request `blendshapes=arkit`. For scans, the API returns [camera data](https://keenface.ai/docs/reference#cameras) as JSON.

[Interactive docs](https://keenface.ai/docs) · [API reference](https://keenface.ai/docs/reference) · [OpenAPI schema](https://keenface.ai/docs/schema.yaml)

</details>

## Export options

| Available in | Formats |
| --- | --- |
| Studio MCP and API | GLB, OBJ ZIP and [MetaHuman ZIP](https://keenface.ai/solutions/metahumans) |
| Studio in the browser | STL and PLY (geometry only) |
| Studio with [Scan Reconstruction](https://keenface.ai/features#scan-reconstruction) | GLB and FBX scenes with matched cameras |

## License

Copyright 2026 KeenTools LLC. The text of this README and both skill packages are licensed under the [Apache License 2.0](LICENSE).

All images and renders in `assets/` are excluded from the Apache License 2.0. All rights reserved.
