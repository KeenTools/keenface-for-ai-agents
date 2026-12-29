// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 KeenTools. Adapted for the standalone Three.js viewer.
export type Vec2 = [number, number];
export type Vec3 = [number, number, number];

export const OCTAHEDRAL_GLSL =  `
vec3 octDecode( vec2 e ) {
  vec3 v = vec3( e, 1.0 - abs( e.x ) - abs( e.y ) );
  if ( v.z < 0.0 ) v.xy = ( 1.0 - abs( v.yx ) ) * vec2( v.x >= 0.0 ? 1.0 : -1.0, v.y >= 0.0 ? 1.0 : -1.0 );
  return normalize( v );
}
vec2 octEncode( vec3 n ) {
  n /= abs( n.x ) + abs( n.y ) + abs( n.z );
  if ( n.z < 0.0 ) n.xy = ( 1.0 - abs( n.yx ) ) * vec2( n.x >= 0.0 ? 1.0 : -1.0, n.y >= 0.0 ? 1.0 : -1.0 );
  return n.xy;
}
`;

function signNotZero(x: number) {
  return x >= 0 ? 1 : -1;
}

export function encodeOctahedral(n: Vec3): Vec2 {
  const sum = Math.abs(n[0]) + Math.abs(n[1]) + Math.abs(n[2]);
  const x = n[0] / sum;
  const y = n[1] / sum;
  if (n[2] / sum >= 0) return [x, y];
  return [(1 - Math.abs(y)) * signNotZero(x), (1 - Math.abs(x)) * signNotZero(y)];
}

export function decodeOctahedral(e: Vec2): Vec3 {
  let x = e[0];
  let y = e[1];
  const z = 1 - Math.abs(x) - Math.abs(y);
  if (z < 0) {
    const fx = (1 - Math.abs(y)) * signNotZero(x);
    const fy = (1 - Math.abs(x)) * signNotZero(y);
    x = fx;
    y = fy;
  }
  const length = Math.hypot(x, y, z);
  return [x / length, y / length, z / length];
}
