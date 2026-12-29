// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 KeenTools. Adapted for the standalone Three.js viewer.
import * as THREE from "three";

const TRANSMISSION_READ ="return textureBicubic( transmissionSamplerMap, fragCoord.xy, lod );";
const TRANSMISSION_INCLUDE = "#include <transmission_pars_fragment>";

export function leanGlassFragment(fragment: string) {
  const chunk = THREE.ShaderChunk.transmission_pars_fragment;
  if (!chunk.includes(TRANSMISSION_READ)) throw new Error(`three shader changed: missing "${TRANSMISSION_READ}"`);
  if (!fragment.includes(TRANSMISSION_INCLUDE)) throw new Error(`three shader changed: missing "${TRANSMISSION_INCLUDE}"`);
  return fragment.replace(
    TRANSMISSION_INCLUDE,
    chunk.replace(
      TRANSMISSION_READ,
      "return bicubic( transmissionSamplerMap, fragCoord.xy, vec4( 1.0 / transmissionSamplerSize, transmissionSamplerSize ), 0.0 );",
    ),
  );
}
