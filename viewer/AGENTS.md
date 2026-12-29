# Contributing to KeenFace Viewer

## Keep the embed independent

- Implement behavior from public standards, documented inputs and authorized visual tests. Use original code, shaders, icons and generated samples. Keep private data, credentials, links, reference images, models, lookup tables and third-party application code out of source, tests and build inputs.
- Keep the default embed small. Load local bytes, release resources on replacement and destruction, and draw only when the view changes. Test mouse, touch, keyboard, reduced motion and small containers.

## License and provenance

- License original contributions under Apache-2.0. Include `SPDX-License-Identifier: Apache-2.0` in source and `"license": "Apache-2.0"` in package metadata. Preserve [LICENSE](LICENSE), original ownership and applicable [notices](THIRD_PARTY_NOTICES) in every distribution.
- Before adding dependencies or assets, document origin, version, rights and attribution in [licenses](docs/licenses.md). Review transitive and prebundled code, upstream legal files, lock integrity, source maps, retained bytes and extracted legal comments before approving new hashes. Keep test-host code and notices separate from the viewer.

## Verify

Run `npm ci --ignore-scripts`, `npm run check` and `npm test`. For viewer or demo changes, run `npm run offline` and `npm run verify:dist` and inspect both standalone pages. Check WebGL output, idle behavior, replacement and teardown. See the [README](README.md#build-and-test) for browser, size and MCP Apps checks.

Do not publish, deploy, register integrations or change access without explicit owner approval.
