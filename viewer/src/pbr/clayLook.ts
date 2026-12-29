// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 KeenTools. Adapted for the standalone Three.js viewer.
export const CLAY = {
  color: "#c9c9c9",
  roughness: 0.62,
  matcapSize: 256,
  studio: {
    front: 0.45,
    side: 0.12,
    back: 0.02,
    overhead: 0.2,
    key: { at: [-0.3, 0.35, 0.9], radiance: 9, size: 0.8 },
    blur: 0.035,
  },
  occlusion: {
    directions: 48,
    resolution: 512,
    floor: 0.1,
    power: 2.2,
    strength: 0.5,
  },
};
