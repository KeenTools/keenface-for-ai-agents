// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 KeenTools. Adapted for the standalone Three.js viewer.
import { CLAY } from "./clayLook";
import { OCTAHEDRAL_GLSL } from "./octahedral";
import { insertAfter } from "./shaderAnchor";

const MATCAP_LOOKUP_START = "vec3 viewDir = normalize( vViewPosition );";
const MATCAP_LOOKUP_END = "vec3 outgoingLight = diffuseColor.rgb * matcapColor.rgb;";

export function patchClayMatcapVertex(vertexShader: string, baked: boolean) {
  if (!baked) {
    return insertAfter(
      insertAfter(vertexShader, "#include <common>", "varying float vClayShade;"),
      "#include <fog_vertex>",
      "vClayShade = 1.0;",
    );
  }
  const { floor, power, strength } = CLAY.occlusion;
  return insertAfter(
    insertAfter(
      vertexShader,
      "#include <common>",
      `uniform highp sampler2D uClayOpen;\nvarying float vClayShade;`,
    ),
    "#include <fog_vertex>",
    `int clayWidth = textureSize( uClayOpen, 0 ).x;
ivec2 clayTexel = ivec2( gl_VertexID % clayWidth, gl_VertexID / clayWidth );
float open = texelFetch( uClayOpen, clayTexel, 0 ).r;
float shade = ${floor.toFixed(4)} + ${(1 - floor).toFixed(4)} * pow( clamp( open, 0.0, 1.0 ), ${power.toFixed(4)} );
vClayShade = 1.0 - ${strength.toFixed(4)} * ( 1.0 - shade );`,
  );
}

export function patchClayMatcapFragment(fragmentShader: string) {
  const start = fragmentShader.indexOf(MATCAP_LOOKUP_START);
  const end = fragmentShader.indexOf(MATCAP_LOOKUP_END);
  if (start < 0 || end < 0) throw new Error("three matcap shader changed");
  return insertAfter(
    fragmentShader.slice(0, start) +
      "vec4 clayLight = texture2D( matcap, octEncode( normal ) * 0.5 + 0.5 );\n\tvec3 outgoingLight = diffuseColor.rgb * clayLight.r * vClayShade + clayLight.g;" +
      fragmentShader.slice(end + MATCAP_LOOKUP_END.length),
    "#include <common>",
    `${OCTAHEDRAL_GLSL}\nvarying float vClayShade;`,
  );
}
