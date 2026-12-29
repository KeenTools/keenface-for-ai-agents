// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 KeenTools. Adapted for the standalone Three.js viewer.
import type { Vector2 } from "three";

export function setNormalStrength(normalScale: Vector2, strength: number) {
  normalScale.set(strength, -strength);
}
