// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 KeenTools. Adapted for the standalone Three.js viewer.
import * as THREE from "three";
import { CLAY } from "./clayLook";

const DELTA_WIDTH = 4096;

export function listOcclusionDirections(count = CLAY.occlusion.directions) {
  return Array.from({ length: count }, (_, i) => {
    const y = 1 - (2 * (i + 0.5)) / count;
    const r = Math.sqrt(1 - y * y);
    const a = i * Math.PI * (3 - Math.sqrt(5));
    return new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r);
  });
}

export function planAccumulation(counts: readonly number[]) {
  const total = counts.reduce((sum, count) => sum + count, 0);
  const width = Math.ceil(Math.sqrt(total));
  const height = Math.ceil(total / width);
  const bases: number[] = [];
  let base = 0;
  for (const count of counts) {
    bases.push(base);
    base += count;
  }
  return { width, height, bases };
}

export function planDeltaLayers(count: number, layers: number) {
  const width = Math.min(count, DELTA_WIDTH);
  const height = Math.ceil(count / width);
  return { width, height, layerSize: width * height, layers };
}

export function readOpenness(pixels: Uint16Array, base: number, count: number) {
  const open = new Float32Array(count);
  for (let v = 0; v < count; v++) {
    const p = (base + v) * 4;
    const weight = THREE.DataUtils.fromHalfFloat(pixels[p + 1]!);
    open[v] = weight > 0 ? THREE.DataUtils.fromHalfFloat(pixels[p]!) / weight : 1;
  }
  return open;
}
