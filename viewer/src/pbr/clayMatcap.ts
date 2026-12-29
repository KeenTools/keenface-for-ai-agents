// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 KeenTools. Adapted for the standalone Three.js viewer.
import * as THREE from "three";
import { withBakeState } from "./bakeRendererState";
import { CLAY } from "./clayLook";
import { patchClayMatcapFragment, patchClayMatcapVertex } from "./clayMatcapShader";
import { OCTAHEDRAL_GLSL } from "./octahedral";
import { insertAfter } from "./shaderAnchor";

export function createClayStudio(renderer: THREE.WebGLRenderer) {
  const { front, side, back, overhead, key, blur } = CLAY.studio;
  const scene = new THREE.Scene();

  const dome = new THREE.SphereGeometry(10, 48, 24);
  const position = dome.attributes.position!;
  const colors = new Float32Array(position.count * 3);
  for (let i = 0; i < position.count; i++) {
    const y = position.getY(i) / 10;
    const z = position.getZ(i) / 10;
    const facing =
      z >= 0
        ? THREE.MathUtils.lerp(side, front, Math.pow(z, 1.5))
        : THREE.MathUtils.lerp(side, back, Math.pow(-z, 0.6));
    const value = facing * (1 + overhead * y);
    colors.set([value, value, value], i * 3);
  }
  dome.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  scene.add(new THREE.Mesh(dome, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })));

  const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  material.color.setScalar(key.radiance);
  const panel = new THREE.Mesh(new THREE.PlaneGeometry(key.size * 4, key.size * 4), material);
  panel.position.set(key.at[0]!, key.at[1]!, key.at[2]!).normalize().multiplyScalar(6);
  panel.lookAt(0, 0, 0);
  scene.add(panel);

  const pmrem = new THREE.PMREMGenerator(renderer);
  let target: THREE.WebGLRenderTarget;
  try {
    target = withBakeState(renderer, () => pmrem.fromScene(scene, blur));
  } finally {
    pmrem.dispose();
    scene.traverse((node) => {
      const mesh = node as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
    });
  }
  const texture = target.texture;
  const onDispose = () => {
    texture.removeEventListener("dispose", onDispose);
    target.dispose();
  };
  texture.addEventListener("dispose", onDispose);
  return texture;
}

export function bakeClayMatcap(renderer: THREE.WebGLRenderer, studio: THREE.Texture | null) {
  const size = CLAY.matcapSize;
  const quad = new THREE.PlaneGeometry(2, 2);
  const material = new THREE.MeshStandardMaterial({
    color: CLAY.color,
    metalness: 0,
    roughness: CLAY.roughness,
    envMap: studio,
  });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = insertAfter(
      insertAfter(shader.vertexShader, "#include <common>", "varying vec2 vOct;"),
      "#include <begin_vertex>",
      "vOct = uv * 2.0 - 1.0;",
    );
    shader.fragmentShader = insertAfter(
      insertAfter(shader.fragmentShader, "#include <common>", `varying vec2 vOct;\n${OCTAHEDRAL_GLSL}`),
      "#include <normal_fragment_maps>",
      "normal = octDecode( vOct );",
    );
  };
  material.customProgramCacheKey = () => "clay-matcap-bake";
  const scene = new THREE.Scene();
  scene.add(new THREE.Mesh(quad, material));
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
  camera.position.set(0, 0, 1);
  camera.updateMatrixWorld();
  const target = new THREE.WebGLRenderTarget(size, size, { type: THREE.HalfFloatType, depthBuffer: false });
  const read = (color: THREE.ColorRepresentation) => {
    material.color.set(color);
    renderer.setRenderTarget(target);
    renderer.clear();
    renderer.render(scene, camera);
    const pixels = new Uint16Array(size * size * 4);
    renderer.readRenderTargetPixels(target, 0, 0, size, size, pixels);
    return pixels;
  };
  let grey: Uint16Array;
  let black: Uint16Array;
  try {
    [grey, black] = withBakeState(renderer, () => [read(CLAY.color), read(0x000000)]);
  } finally {
    target.dispose();
    quad.dispose();
    material.dispose();
  }

  const data = new Uint16Array(size * size * 4);
  const half = THREE.DataUtils;
  for (let i = 0; i < size * size; i++) {
    const g = half.fromHalfFloat(grey[i * 4 + 1]!);
    const b = half.fromHalfFloat(black[i * 4 + 1]!);
    data[i * 4] = half.toHalfFloat(Math.max(0, g - b));
    data[i * 4 + 1] = half.toHalfFloat(b);
    data[i * 4 + 3] = half.toHalfFloat(1);
  }
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.HalfFloatType);
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

export function createClayMatcapMaterial(
  matcap: THREE.Texture,
  source: THREE.Material | undefined,
  open: THREE.Texture | null,
) {
  const standard = source instanceof THREE.MeshStandardMaterial ? source : null;
  const material = new THREE.MeshMatcapMaterial({
    matcap,
    color: 0xffffff,
    side: THREE.DoubleSide,
    normalMap: standard?.normalMap ?? null,
  });
  if (standard) material.normalScale.copy(standard.normalScale);
  material.onBeforeCompile = (shader) => {
    if (open) shader.uniforms.uClayOpen = { value: open };
    shader.vertexShader = patchClayMatcapVertex(shader.vertexShader, !!open);
    shader.fragmentShader = patchClayMatcapFragment(shader.fragmentShader);
  };
  material.customProgramCacheKey = () => `clay-matcap-${open ? "baked" : "unbaked"}`;
  return material;
}
