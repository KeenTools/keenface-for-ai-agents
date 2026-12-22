// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 KeenTools. Adapted for the standalone Three.js viewer.
import * as THREE from "three";
import { leanGlassFragment } from "./glassCrop";
import { SPOT_SPREAD_DECLARATIONS, insertAfter, spreadSpotHighlights } from "./spotSize";

export const NEW_EYES = {
  ior: 1.376,
  thickness: 0.1,
  coat: { strength: 1, roughness: 0.1, normal: 1 },
};

const EYEBALL_COLOR_FACTOR = 1;

export type MaterialWithDefines = THREE.Material & { defines?: Record<string, string> };

export type SpotTanUniform = { value: number[] };

export function spreadSpots(material: THREE.MeshPhysicalMaterial, spotTan: SpotTanUniform, key: string, glass = false) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uSpotTan = spotTan;
    const fragment = insertAfter(spreadSpotHighlights(shader.fragmentShader), "#include <common>", SPOT_SPREAD_DECLARATIONS);
    shader.fragmentShader = glass ? leanGlassFragment(fragment) : fragment;
  };
  material.customProgramCacheKey = () => key;
}

export function createNewEyeballMaterial(source: THREE.MeshStandardMaterial, spotTan: SpotTanUniform) {
  const material = new THREE.MeshPhysicalMaterial();
  THREE.MeshStandardMaterial.prototype.copy.call(material, source);
  (material as MaterialWithDefines).defines = { STANDARD: "", PHYSICAL: "" };
  material.color.setScalar(EYEBALL_COLOR_FACTOR);
  material.clearcoat = 0;
  material.displacementMap = null;
  material.displacementScale = 0;
  material.envMap = null;
  material.envMapIntensity = 1;
  spreadSpots(material, spotTan, "new-eyeball-v7");
  return material;
}

export function createNewCorneaMaterial(source: THREE.MeshStandardMaterial, spotTan: SpotTanUniform, radius: number) {
  const { coat } = NEW_EYES;
  const material = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    metalness: 0,
    roughness: 0,
    ior: NEW_EYES.ior,
    specularIntensity: 0,
    transmission: 1,
    thickness: radius * NEW_EYES.thickness,
    clearcoat: coat.strength,
    clearcoatRoughness: coat.roughness,
    clearcoatNormalMap: (source as THREE.MeshPhysicalMaterial).clearcoatNormalMap ?? source.normalMap,
    clearcoatNormalScale: new THREE.Vector2(coat.normal, coat.normal),
    polygonOffset: true,
    polygonOffsetFactor: 0,
    polygonOffsetUnits: -1,
  });
  (material.userData as { wetCornea?: boolean }).wetCornea = true;
  spreadSpots(material, spotTan, "new-cornea-v7", true);
  return material;
}

const scratch = new THREE.Vector3();

export function restRadius(geometry: THREE.BufferGeometry) {
  const position = geometry.getAttribute("position") as THREE.BufferAttribute;
  const center = new THREE.Box3().setFromBufferAttribute(position).getCenter(new THREE.Vector3());
  let radius = 0;
  for (let i = 0; i < position.count; i++) radius = Math.max(radius, scratch.fromBufferAttribute(position, i).distanceTo(center));
  return radius;
}
