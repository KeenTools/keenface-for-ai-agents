// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 KeenTools. Adapted for the standalone Three.js viewer.
import * as THREE from "three";
import { available } from "../resources";
import { withBakeState } from "./bakeRendererState";
import { CLAY } from "./clayLook";
import {
  listOcclusionDirections,
  planAccumulation,
  planDeltaLayers,
  readOpenness,
} from "./clayOcclusionLayout";

const GATHER_VERTEX = `
uniform mat4 uModel;
uniform mat3 uNormal;
uniform float uBase;
uniform vec2 uSize;
out vec3 vWorld;
out vec3 vNormal;
void main() {
  float id = float(gl_VertexID) + uBase;
  vec2 pixel = vec2(mod(id, uSize.x), floor(id / uSize.x)) + 0.5;
  gl_Position = vec4(pixel / uSize * 2.0 - 1.0, 0.0, 1.0);
  gl_PointSize = 1.0;
  vWorld = (uModel * vec4(position, 1.0)).xyz;
  vNormal = normalize(uNormal * normal);
}
`;

const GATHER_FRAGMENT = `
uniform sampler2D uDepth;
uniform mat4 uShadow;
uniform vec3 uDir;
uniform float uDepthRange;
uniform float uBias;
in vec3 vWorld;
in vec3 vNormal;
out vec4 outColor;
void main() {
  float c = dot(vNormal, uDir);
  if (c <= 0.0) { outColor = vec4(0.0); return; }
  vec4 s = uShadow * vec4(vWorld + vNormal * uBias, 1.0);
  vec3 p = s.xyz / s.w * 0.5 + 0.5;
  float gap = (p.z - texture(uDepth, p.xy).r) * uDepthRange;
  outColor = vec4(c * (1.0 - step(uBias, gap)), c, 0.0, 0.0);
}
`;

type Part = {
  mesh: THREE.Mesh;
  count: number;
  base: number;
  position: THREE.BufferAttribute;
  normal: THREE.BufferAttribute;
  open: THREE.DataTexture;
};

export class ClayOcclusion {
  private parts: Part[];
  private directions = listOcclusionDirections();
  private depthScene = new THREE.Scene();
  private depthMaterial = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, colorWrite: false });
  private depthTarget: THREE.WebGLRenderTarget;
  private camera: THREE.OrthographicCamera;
  private accumulation: THREE.WebGLRenderTarget;
  private gatherScene = new THREE.Scene();
  private gatherCamera = new THREE.Camera();
  private shared: Record<string, THREE.IUniform>;
  private sphere = new THREE.Sphere();
  private pixels: Uint16Array;
  private neutralBaked = false;
  private disposed = false;
  constructor(meshes: THREE.Mesh[]) {
    const o = CLAY.occlusion;
    const box = new THREE.Box3();
    for (const mesh of meshes) {
      mesh.updateWorldMatrix(true, false);
      box.expandByObject(mesh);
    }
    box.getBoundingSphere(this.sphere);
    const R = this.sphere.radius;

    this.depthTarget = new THREE.WebGLRenderTarget(o.resolution, o.resolution, {
      depthTexture: new THREE.DepthTexture(o.resolution, o.resolution, THREE.FloatType),
    });
    this.camera = new THREE.OrthographicCamera(-R, R, R, -R, 0.01 * R, 4 * R);

    const counts = meshes.map((mesh) => mesh.geometry.attributes.position!.count);
    const { width, height, bases } = planAccumulation(counts);
    this.accumulation = new THREE.WebGLRenderTarget(width, height, { type: THREE.HalfFloatType, depthBuffer: false });
    this.pixels = new Uint16Array(width * height * 4);
    const texel = (2 * R) / o.resolution;
    this.shared = {
      uDepth: { value: this.depthTarget.depthTexture },
      uShadow: { value: new THREE.Matrix4() },
      uDir: { value: new THREE.Vector3() },
      uDepthRange: { value: this.camera.far - this.camera.near },
      uBias: { value: 1.5 * texel },
      uSize: { value: new THREE.Vector2(width, height) },
    };

    this.parts = meshes.map((mesh, i) => {
      const source = mesh.geometry;
      const count = counts[i]!;
      const base = bases[i]!;
      const position = new THREE.BufferAttribute(new Float32Array(count * 3), 3);
      const normal = new THREE.BufferAttribute(new Float32Array(count * 3), 3);

      const pose = new THREE.BufferGeometry();
      pose.setAttribute("position", position);
      pose.setIndex(source.index);
      const occluder = new THREE.Mesh(pose, this.depthMaterial);
      occluder.frustumCulled = false;
      occluder.matrixAutoUpdate = false;
      occluder.matrix.copy(mesh.matrixWorld);
      occluder.matrixWorld.copy(mesh.matrixWorld);
      this.depthScene.add(occluder);

      const points = new THREE.BufferGeometry();
      points.setAttribute("position", position);
      points.setAttribute("normal", normal);
      const material = new THREE.ShaderMaterial({
        uniforms: {
          ...this.shared,
          uModel: { value: mesh.matrixWorld.clone() },
          uNormal: { value: new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld) },
          uBase: { value: base },
        },
        vertexShader: GATHER_VERTEX,
        fragmentShader: GATHER_FRAGMENT,
        glslVersion: THREE.GLSL3,
        blending: THREE.CustomBlending,
        blendEquation: THREE.AddEquation,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneFactor,
        depthTest: false,
        depthWrite: false,
      });
      const cloud = new THREE.Points(points, material);
      cloud.frustumCulled = false;
      this.gatherScene.add(cloud);

      const openLayout = planDeltaLayers(count, 1);
      const open = new THREE.DataTexture(
        new Float32Array(openLayout.layerSize).fill(1),
        openLayout.width,
        openLayout.height,
        THREE.RedFormat,
        THREE.FloatType,
      );
      open.needsUpdate = true;
      return { mesh, count, base, position, normal, open };
    });
  }

  get openness() {
    return this.parts.map((part) => part.open);
  }

  bakeNeutral(renderer: THREE.WebGLRenderer) {
    if (this.neutralBaked || this.disposed) return;
    if (!available(renderer, this.accumulation) || !available(renderer, this.depthTarget))
      throw new Error("Cannot allocate the clay occlusion targets");
    this.pose();
    this.render(renderer, 0, this.directions.length, true);
    this.read(renderer, (part, open) => {
      (part.open.image.data as Float32Array).set(open);
      part.open.needsUpdate = true;
    });
    this.neutralBaked = true;
  }

  private pose() {
    for (const part of this.parts) {
      const geometry = part.mesh.geometry;
      const base = { position: geometry.attributes.position!, normal: geometry.attributes.normal! };
      for (const key of ["position", "normal"] as const) {
        const out = part[key].array as Float32Array;
        const from = base[key];
        for (let v = 0; v < part.count; v++) {
          for (let axis = 0; axis < 3; axis++) out[3 * v + axis] = from.getComponent(v, axis);
          if (key === "normal") {
            const length = Math.hypot(out[3 * v]!, out[3 * v + 1]!, out[3 * v + 2]!) || 1;
            for (let axis = 0; axis < 3; axis++) out[3 * v + axis]! /= length;
          }
        }
        part[key].needsUpdate = true;
      }
    }
  }

  private render(renderer: THREE.WebGLRenderer, from: number, to: number, clear: boolean) {
    withBakeState(renderer, () => {
      if (clear) {
        renderer.setRenderTarget(this.accumulation);
        renderer.clear();
      }
      const { center, radius } = this.sphere;
      for (let i = from; i < to; i++) {
        const dir = this.directions[i]!;
        const pole = Math.abs(dir.y) > 0.99;
        this.camera.position.copy(center).addScaledVector(dir, 2 * radius);
        this.camera.up.set(pole ? 1 : 0, pole ? 0 : 1, 0);
        this.camera.lookAt(center);
        this.camera.updateMatrixWorld();
        renderer.setRenderTarget(this.depthTarget);
        renderer.clear();
        renderer.render(this.depthScene, this.camera);

        this.shared.uShadow!.value.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
        this.shared.uDir!.value.copy(dir);
        renderer.setRenderTarget(this.accumulation);
        renderer.render(this.gatherScene, this.gatherCamera);
      }
    });
  }

  private read(renderer: THREE.WebGLRenderer, take: (part: Part, open: Float32Array) => void) {
    const { width, height } = this.accumulation;
    renderer.readRenderTargetPixels(this.accumulation, 0, 0, width, height, this.pixels);
    for (const part of this.parts) take(part, readOpenness(this.pixels, part.base, part.count));
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.depthTarget.dispose();
    this.accumulation.dispose();
    this.depthMaterial.dispose();
    for (const scene of [this.depthScene, this.gatherScene]) {
      scene.traverse((node) => {
        const object = node as THREE.Mesh;
        if (!object.geometry) return;
        object.geometry.setIndex(null);
        object.geometry.dispose();
        if (object.material !== this.depthMaterial) (object.material as THREE.Material).dispose();
      });
    }
    for (const { open } of this.parts) open.dispose();
  }
}
