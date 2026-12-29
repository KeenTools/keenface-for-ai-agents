// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 KeenTools. Adapted for the standalone Three.js viewer.
import * as THREE from "three";
import { type MaterialWithDefines, type SpotTanUniform, spreadSpots } from "./eyes";
import { setNormalStrength } from "./textureFallback";

export const NEW_TEETH = {
  roughness: 0.45,
};

export function createNewTeethMaterial(
  source: THREE.MeshStandardMaterial,
  bundledNormal: THREE.Texture | null,
  spotTan: SpotTanUniform,
) {
  const material = new THREE.MeshPhysicalMaterial();
  THREE.MeshStandardMaterial.prototype.copy.call(material, source);
  (material as MaterialWithDefines).defines = { STANDARD: "", PHYSICAL: "" };
  material.roughness = NEW_TEETH.roughness;
  material.aoMap = null;
  if (!material.normalMap && bundledNormal) {
    material.normalMap = bundledNormal;
    setNormalStrength(material.normalScale, 1);
  }
  spreadSpots(material, spotTan, "new-teeth-v1");
  return material;
}
