// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 KeenTools. Adapted for the standalone Three.js viewer.
import * as THREE from "three";
import { insertAfter } from "./shaderAnchor";

export const MAX_SPOTS = 3;

export const SPOT_SPREAD_DECLARATIONS =  `
#if NUM_SPOT_LIGHTS > 0
uniform float uSpotTan[ NUM_SPOT_LIGHTS ];
#endif
float spotSphereTan = 0.0;
`;

const SPHERE_GGX =  `
vec3 BRDF_GGX_Sphere( const in vec3 lightDir, const in vec3 viewDir, const in vec3 normal, const in PhysicalMaterial material ) {
  if ( spotSphereTan <= 0.0 ) return BRDF_GGX( lightDir, viewDir, normal, material );
  vec3 mirror = reflect( -viewDir, normal );
  vec3 toRay = dot( lightDir, mirror ) * mirror - lightDir;
  vec3 l = normalize( lightDir + toRay * saturate( spotSphereTan / max( length( toRay ), 1e-6 ) ) );
  float alpha = pow2( material.roughness );
  float energy = pow2( alpha / saturate( alpha + 0.5 * spotSphereTan ) );
  return energy * BRDF_GGX( l, viewDir, normal, material );
}
#ifdef USE_CLEARCOAT
vec3 BRDF_GGX_Clearcoat_Sphere( const in vec3 lightDir, const in vec3 viewDir, const in vec3 normal, const in PhysicalMaterial material ) {
  if ( spotSphereTan <= 0.0 ) return BRDF_GGX_Clearcoat( lightDir, viewDir, normal, material );
  vec3 mirror = reflect( -viewDir, normal );
  vec3 toRay = dot( lightDir, mirror ) * mirror - lightDir;
  vec3 l = normalize( lightDir + toRay * saturate( spotSphereTan / max( length( toRay ), 1e-6 ) ) );
  float alpha = pow2( material.clearcoatRoughness );
  float energy = pow2( alpha / saturate( alpha + 0.5 * spotSphereTan ) );
  return energy * BRDF_GGX_Clearcoat( l, viewDir, normal, material );
}
#endif
`;

export function createSpotSpreadUniform() {
  return { value: new Array<number>(MAX_SPOTS).fill(0) };
}

export function collectSpotSpread(scene: THREE.Object3D, camera: THREE.Camera, out: number[]) {
  const spots: THREE.SpotLight[] = [];
  scene.traverseVisible((object) => {
    if ((object as THREE.SpotLight).isSpotLight && object.layers.test(camera.layers)) spots.push(object as THREE.SpotLight);
  });
  spots.sort((a, b) => (b.castShadow ? 1 : 0) - (a.castShadow ? 1 : 0) + (b.map ? 0.5 : 0) - (a.map ? 0.5 : 0));
  for (let i = 0; i < MAX_SPOTS; i++) {
    const size = (spots[i]?.userData.size as number | undefined) ?? 0;
    out[i] = Math.tan(THREE.MathUtils.degToRad(size / 2));
  }
}

export function createSpotSpread() {
  const uniform = createSpotSpreadUniform();
  let lastRigKey: string | null = null;
  return {
    uniform,
    refill(rigKey: string, scene: THREE.Object3D, camera: THREE.Camera) {
      if (rigKey === lastRigKey) return false;
      lastRigKey = rigKey;
      collectSpotSpread(scene, camera, uniform.value);
      return true;
    },
  };
}

export { insertAfter };

function replaceEvery(source: string, anchor: string, replacement: string) {
  if (!source.includes(anchor)) throw new Error(`three shader changed: missing "${anchor}"`);
  return source.split(anchor).join(replacement);
}

// Keep shadow texture sampling out of a conditional expression. Some mobile
// drivers have miscompiled that form into black lighting on the entire mesh.
// Expand only our own shaders. Other renderers may share the same Three.js.
export function spotShadowBranch(source: string) {
  const anchor = "#include <lights_fragment_begin>";
  if (!source.includes(anchor)) return source;
  const chunk = THREE.ShaderChunk.lights_fragment_begin;
  const sample = "getShadow( spotShadowMap[ i ], spotLightShadow.shadowMapSize, spotLightShadow.shadowIntensity, spotLightShadow.shadowBias, spotLightShadow.shadowRadius, vSpotLightCoord[ i ] )";
  const condition = "directLight.visible && receiveShadow";
  return source.replace(anchor, replaceEvery(chunk,
    `directLight.color *= ( ${condition} ) ? ${sample} : 1.0;`,
    `if ( ${condition} ) { directLight.color *= ${sample}; }`));
}

export function spreadSpotHighlights(source: string) {
  const pars = "#include <lights_physical_pars_fragment>";
  if (!source.includes(pars)) throw new Error(`three shader changed: missing "${pars}"`);
  const direct = "void RE_Direct_Physical(";
  const physical = THREE.ShaderChunk.lights_physical_pars_fragment;
  if (!physical.includes(direct)) throw new Error(`three shader changed: missing "${direct}"`);
  let f = source.replace(pars, physical.replace(direct, `${SPHERE_GGX}\n${direct}`));
  f = replaceEvery(f, "BRDF_GGX( directLight.direction,", "BRDF_GGX_Sphere( directLight.direction,");
  f = replaceEvery(f, "BRDF_GGX_Clearcoat( directLight.direction,", "BRDF_GGX_Clearcoat_Sphere( directLight.direction,");
  f = spotShadowBranch(f);
  f = insertAfter(f, "getSpotLightInfo( spotLight, geometryPosition, directLight );", "spotSphereTan = uSpotTan[ i ];");
  f = insertAfter(f, "getDirectionalLightInfo( directionalLight, directLight );", "spotSphereTan = 0.0;");
  f = insertAfter(f, "getPointLightInfo( pointLight, geometryPosition, directLight );", "spotSphereTan = 0.0;");
  return insertAfter(f, "#include <lights_fragment_maps>", "spotSphereTan = 0.0;");
}
