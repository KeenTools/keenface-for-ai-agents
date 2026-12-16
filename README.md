# KeenFace for Agents

Create 3D heads from photos with [KeenFace Studio MCP](#keenface-studio-mcp) or the [KeenFace API](#keenface-api).

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="assets/keenface-still.webp">
  <img src="assets/keenface.webp" width="100%" alt="A single portrait and the resulting animated head, shown with skin textures, in clay and as a wireframe.">
</picture>

We built [this head in Studio](https://keenface.ai/session/7458695f-bcc0-44e5-8609-a5150eeddf72) from one photo. The full GLB has MetaHuman topology and 51 ARKit blendshapes.

## KeenFace Studio MCP

Add `keenface` to your AI assistant as a remote MCP server. Choose **Streamable HTTP** and enter this URL.

```text
https://mcp.keenface.ai/mcp
```

Sign in to [KeenFace Studio](https://keenface.ai/studio) via OAuth. You don't need an API key.

<details>
<summary>Connect from Codex CLI or Claude Code</summary>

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

Check the connection without spending credits.

> How many KeenFace credits do I have? Can I download the full GLB?

Attach a photo or ask for an upload link.

> Make a 3D head from this photo. Show me the settings and price, then wait for my approval.

## KeenFace API

Call the [REST API](https://keenface.ai/docs/reference) with an [API key](https://keenface.ai/api-keys). Studio and the API share credits but store heads separately.

[Agent guide](AGENTS.md) · [OpenAPI schema](https://keenface.ai/docs/schema.yaml)
