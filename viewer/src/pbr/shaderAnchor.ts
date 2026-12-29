// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 KeenTools. Adapted for the standalone Three.js viewer.
export function insertAfter(source: string, anchor: string, patch: string) {
  if (!source.includes(anchor)) throw new Error(`three shader changed: missing "${anchor}"`);
  return source.replace(anchor, `${anchor}\n${patch}`);
}
