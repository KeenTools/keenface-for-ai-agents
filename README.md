# KeenFace for Agents

Turn a portrait or a set of photos into a textured 3D head in [KeenFace Studio](https://keenface.ai/studio). The full GLB includes 51 ARKit blendshapes for facial animation.

## Connect over MCP

In your AI assistant, add a remote MCP server named `keenface`. Choose **Streamable HTTP** and paste this URL.

```text
https://mcp.keenface.ai/mcp
```

Sign in with your KeenFace account via OAuth. You don't need an API key or a local server.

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

## Try it

Check the connection without spending credits.

> How many KeenFace credits do I have? Can I download the full GLB?

Attach a portrait or ask for an upload link.

> Prepare a KeenFace head from this photo. Show me the settings and price before I approve the build.

After the build, ask for the private Studio link and available downloads.

## For developers

[Agent instructions](AGENTS.md) · [API reference](https://keenface.ai/docs/reference) · [OpenAPI schema](https://keenface.ai/docs/schema.yaml)
