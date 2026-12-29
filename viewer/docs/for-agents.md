<!-- SPDX-License-Identifier: Apache-2.0 -->
# Use the viewer with KeenFace for Agents

The viewer is a standalone package. The skill is a portable directory named `keenface-viewer` under `skills/`. It includes a license, UI metadata and three local references so an agent can read it independently of the source tree. Installing the skill alone does not install a rendering engine, issue credentials or connect a service.

## Source layout

| Standalone checkout | Combined repository |
| --- | --- |
| `skills/keenface-viewer/` | `skills/keenface-viewer/` |
| `.github/workflows/check.yml` | `.github/workflows/keenface-viewer.yml` with `viewer` as the run directory |
| Package files, demos, source, examples, tests, docs, licenses and notices | `viewer/` with their relative paths preserved |

Keep the package paths and Apache notices together. The viewer README links to `../skills/keenface-viewer/SKILL.md` in the combined layout and `skills/keenface-viewer/SKILL.md` in a standalone checkout. The Studio skill covers account and build actions. The API skill covers HTTP automation. The viewer skill covers local files and embedding. Use a clean source snapshot and leave out credentials, local configuration, user models, dependencies, test output and build products.

## Check the result

Run the build and tests from the package directory (`viewer/` in the combined layout). The source check locates the skill in the appropriate directory and checks its license against the package's Apache-2.0 license. The other skills are independent.

```sh
npm ci --ignore-scripts
npm ci --ignore-scripts --prefix examples/mcp-apps
npm run check
npm test
node scripts/reference.mjs --check
npm run verify:dist
npm test --prefix examples/mcp-apps
node examples/mcp-apps/stream-test.mjs
npm run english
```

Use `docs/reference.json` for a machine-readable list of the public declarations. Run `node scripts/reference.mjs` after building when an API change is intentional. Review the resulting diff. Read `docs/api.md` for the browser API and `docs/keenface-v2.md` for the optional service integration. Use `dist/*.d.ts` as the typed module reference. Keep the four CSS exports and the shared `three.js` module when copying a full build. The consumer tarball excludes the test host, server example, development scripts and sample assets.

To distribute only the instructions, copy the complete skill folder, including `references/`, `agents/openai.yaml` and `LICENSE.txt`. To distribute a working preview, supply a standalone HTML demo or an embed build as a separate artifact.
