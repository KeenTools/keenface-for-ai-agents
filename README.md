# KeenFace for AI Agents

Create 3D heads from photos with your AI agent. Use [KeenFace Studio MCP](#keenface-studio-mcp) in chat or the [KeenFace API](#keenface-api) in code.

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="assets/keenface-still.webp">
  <img src="assets/keenface.webp" width="100%" alt="One portrait, the animated 3D head and a close-up of the same expression in clay and wireframe.">
</picture>

We built [this head in Studio](https://keenface.ai/session/7458695f-bcc0-44e5-8609-a5150eeddf72) from one photo. Its full GLB includes [51 ARKit blendshapes](https://keenface.ai/features#arkit-blendshapes) and [4K PBR skin textures](https://keenface.ai/features#production-ready-texture). The MetaHuman ZIP contains an FBX head template in [MetaHuman topology](https://keenface.ai/features#metahuman-topology).

## KeenFace Studio MCP

**Copy this to your AI agent** · [View skill](skills/keenface-studio/SKILL.md)

```text
Install the keenface-studio skill
from KeenTools/keenface-for-ai-agents
on GitHub. Add the MCP server
https://mcp.keenface.ai/mcp
using Streamable HTTP and OAuth.
```

**Example** · Attach a photo or ask for an upload link.

> Turn this portrait into a 3D head. Show me the settings and price, then wait for my approval.

<details>
<summary>MCP guide for humans</summary>

Install the Studio skill in your project with the [Skills CLI](https://skills.sh/docs/cli). You can also use the MCP server on its own.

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

## KeenFace API

**Copy this to your coding agent** · [View skill](skills/keenface-api/SKILL.md)

```text
Install the keenface-api skill
from KeenTools/keenface-for-ai-agents
on GitHub. Use the API reference at
https://keenface.ai/docs/reference.md
```

**Example**

> Write a Python script that turns a portrait into a MetaHuman ZIP. Have the script show the price and wait for my approval before creating the head.

<details>
<summary>API guide for humans</summary>

Install the API skill in your project. It works without MCP.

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
