<!-- SPDX-License-Identifier: Apache-2.0 -->
# Use the viewer with KeenFace for Agents

The viewer is a standalone package. The skill is a portable directory named `keenface-viewer` under `skills/`. It includes a license, UI metadata and three local references so an agent can read it independently of the source tree. Installing the skill alone does not install a rendering engine, issue credentials or connect a service.

## Source layout

| Standalone checkout | Combined repository |
| --- | --- |
| `skills/keenface-viewer/` | `skills/keenface-viewer/` |
| `.github/workflows/check.yml` | `.github/workflows/keenface-viewer.yml` with `viewer` as the run directory |
| Package files, demos, source, examples, tests, docs, licenses and notices | `viewer/` with their relative paths preserved |

For the combined layout keep the existing repository's root README, license, assets and other skills intact. Update the agent skill link in the viewer README to `../skills/keenface-viewer/SKILL.md`. If either target already exists, review the differences before copying. Use a clean source snapshot. Omit history, local configuration, model inputs, node_modules, temporary test output and build products.

## Check the result

Run the build and tests from the package directory (`viewer/` in the combined layout). The source check locates the skill in the appropriate directory and checks its license against the package's Apache-2.0 license. The other skills are independent.

```sh
npm ci --ignore-scripts
npm ci --ignore-scripts --prefix examples/mcp-apps
npm run check
npm test
npm run verify:dist
npm test --prefix examples/mcp-apps
```

Read `docs/api.md` for the browser API and `docs/keenface-v2.md` for the optional service integration. Use `dist/*.d.ts` as the typed module reference. Keep the four CSS exports and the shared `three.js` module when copying a full build. The consumer tarball excludes the test host, server example, development scripts and sample assets.

To distribute only the instructions, copy the complete skill folder, including `references/`, `agents/openai.yaml` and `LICENSE.txt`. To distribute a working preview, supply a standalone HTML demo or an embed build as a separate artifact.
