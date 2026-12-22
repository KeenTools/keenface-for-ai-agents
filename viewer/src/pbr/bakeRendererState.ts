// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 KeenTools. Adapted for the standalone Three.js viewer.
import * as THREE from "three";

export function withBakeState<T>(renderer: THREE.WebGLRenderer, bake: () => T) {
  const previousTarget = renderer.getRenderTarget();
  const previousClear = renderer.getClearColor(new THREE.Color());
  const previousAlpha = renderer.getClearAlpha();
  const previousAutoClear = renderer.autoClear;
  const previousShadows = renderer.shadowMap.autoUpdate;
  const previousScissorTest = renderer.getScissorTest();
  renderer.setScissorTest(false);
  renderer.autoClear = false;
  renderer.shadowMap.autoUpdate = false;
  renderer.setClearColor(0x000000, 0);
  try {
    return bake();
  } finally {
    renderer.setRenderTarget(previousTarget);
    renderer.setScissorTest(previousScissorTest);
    renderer.setClearColor(previousClear, previousAlpha);
    renderer.autoClear = previousAutoClear;
    renderer.shadowMap.autoUpdate = previousShadows;
  }
}
