// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 KeenTools. Adapted for the standalone Three.js viewer.
import * as THREE from "three";
import { available } from "../resources";
import { FullScreenQuad } from "three/examples/jsm/postprocessing/Pass.js";

import { SPOT_SPREAD_DECLARATIONS, insertAfter, spreadSpotHighlights } from "./spotSize";

// The diffusion profile uses the dipole model of Jensen et al. (2001).
// Evaluate it once, then blur the light pass in two depth-aware passes.
export const SKIN_SCATTER = {
  headWidthMm: 165,
  scattering: [0.74, 0.88, 1.01] as const,
  absorption: [0.032, 0.17, 0.48] as const,
  ior: 1.3,
  reach: 8,
  taps: 12,
  resolution: 0.5,
  kernelTexels: 256,
} as const;

const LIGHT_PASS_LAYER = 6;

function dipole(r: number, absorption: number, scattering: number, ior: number) {
  const extinction = absorption + scattering;
  const albedo = scattering / extinction;
  const effective = Math.sqrt(3 * absorption * extinction);
  const fresnel = -1.44 / (ior * ior) + 0.71 / ior + 0.668 + 0.0636 * ior;
  const boundary = (1 + fresnel) / (1 - fresnel);
  const real = 1 / extinction;
  const virtual = real * (1 + (4 / 3) * boundary);
  const source = (z: number) => {
    const d = Math.hypot(r, z);
    return (z * (effective * d + 1) * Math.exp(-effective * d)) / (d * d * d);
  };
  return (albedo / (4 * Math.PI)) * (source(real) + source(virtual));
}

let cachedKernelData: Uint16Array | null = null;

function getKernelData() {
  if (cachedKernelData) return cachedKernelData;
  const { scattering, absorption, ior, reach, kernelTexels } = SKIN_SCATTER;
  const steps = 256;
  const dy = (2 * reach) / steps;
  const values = new Float32Array(kernelTexels * 3);
  for (let n = 0; n < kernelTexels; n++) {
    const x = (n / (kernelTexels - 1)) * reach;
    for (let c = 0; c < 3; c++) {
      let sum = 0;
      for (let s = 0; s < steps; s++) {
        const y = -reach + (s + 0.5) * dy;
        sum += dipole(Math.hypot(x, y), absorption[c]!, scattering[c]!, ior) * dy;
      }
      values[n * 3 + c] = sum;
    }
  }
  const data = new Uint16Array(kernelTexels * 4);
  for (let c = 0; c < 3; c++) {
    const peak = values[c]!;
    for (let n = 0; n < kernelTexels; n++) data[n * 4 + c] = THREE.DataUtils.toHalfFloat(values[n * 3 + c]! / peak);
  }
  for (let n = 0; n < kernelTexels; n++) data[n * 4 + 3] = THREE.DataUtils.toHalfFloat(1);
  cachedKernelData = data;
  return data;
}

function createKernelTexture() {
  const { kernelTexels } = SKIN_SCATTER;
  const texture = new THREE.DataTexture(getKernelData(), kernelTexels, 1, THREE.RGBAFormat, THREE.HalfFloatType);
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.needsUpdate = true;
  return texture;
}

function createTaps() {
  const { taps, reach } = SKIN_SCATTER;
  const offsets = Array.from({ length: taps }, (_, i) => reach * ((i + 1) / taps) ** 1.5);
  const at = (i: number) => (i < 0 ? 0 : i < taps ? offsets[i]! : 2 * offsets[taps - 1]! - offsets[taps - 2]!);
  const widths = offsets.map((_, i) => (at(i + 1) - at(i - 1)) / 2);
  return { offsets, widths, centre: offsets[0]! };
}

const QUAD_VERTEX =  `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const BLUR_FRAGMENT =  `
uniform sampler2D tLight;
uniform sampler2D tDepth;
uniform sampler2D tKernel;
uniform mat4 uProjection;
uniform mat4 uProjectionInverse;
uniform vec3 uAxis;
uniform float uUnitsPerMm;
uniform float uMmPerUnit;
uniform float uReach;
uniform float uCentre;
uniform float uOffsets[TAPS];
uniform float uWidths[TAPS];
varying vec2 vUv;

vec3 surfaceAt(vec2 uv) {
  float depth = textureLod(tDepth, uv, 0.0).r;
  vec4 p = uProjectionInverse * vec4(vec3(uv, depth) * 2.0 - 1.0, 1.0);
  return p.xyz / p.w;
}

vec3 profile(float mm) {
  float u = mm / uReach;
  float inReach = 1.0 - step(1.0, u);
  return textureLod(tKernel, vec2(min(u, 1.0) * KERNEL_SCALE + KERNEL_BIAS, 0.5), 0.0).rgb * inReach;
}

vec2 screenOf(vec3 p) {
  vec4 clip = uProjection * vec4(p, 1.0);
  return clip.xy / clip.w * 0.5 + 0.5;
}

void addTap(vec3 origin, vec3 offset, float width, inout vec3 sum, inout vec3 weights) {
  vec2 uv = screenOf(origin + offset);
  vec4 light = textureLod(tLight, uv, 0.0);
  float onHead = step(0.5, light.a) * step(0.0, uv.x) * step(0.0, uv.y) * step(uv.x, 1.0) * step(uv.y, 1.0);
  float mm = distance(surfaceAt(uv), origin) * uMmPerUnit;
  vec3 w = profile(mm) * (width * onHead);
  sum += light.rgb * w;
  weights += w;
}

void main() {
  vec4 centre = texture2D(tLight, vUv);
  if (centre.a < 0.5) {
    gl_FragColor = vec4(0.0);
    return;
  }
  vec3 origin = surfaceAt(vUv);
  vec3 weights = profile(0.0) * uCentre;
  vec3 sum = centre.rgb * weights;
  for (int i = 0; i < TAPS; i++) {
    vec3 offset = uAxis * (uOffsets[i] * uUnitsPerMm);
    addTap(origin, offset, uWidths[i], sum, weights);
    addTap(origin, -offset, uWidths[i], sum, weights);
  }
  gl_FragColor = vec4(sum / max(weights, vec3(1e-6)), 1.0);
}
`;

const SCATTER_VERTEX_DECLARATIONS = "varying vec4 vScatterClipPos;";
const SCATTER_VERTEX_ASSIGN = "\tvScatterClipPos = gl_Position;";
const SCATTER_DECLARATIONS = [
  "varying vec4 vScatterClipPos;",
  "uniform float uSkinPass;",
  "uniform float uScatterMix;",
  "uniform sampler2D uScatterMap;",
].join("\n");

// r188 splits the base color from the diffuse contribution consumed by
// Lambert. Both must be white in the irradiance pass, or the blur bakes in
// the albedo and the final pass multiplies it a second time.
const LIGHT_PASS_ALBEDO = [
  "\tif (uSkinPass > 1.5) {",
  "\t\tmaterial.diffuseColor = vec3(1.0);",
  "\t\tmaterial.diffuseContribution = vec3(1.0);",
  "\t}",
].join("\n");
const TOTAL_DIFFUSE = "vec3 totalDiffuse = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse;";
const SCATTERED_DIFFUSE = [
  "\tif (uSkinPass > 0.5 && uSkinPass < 1.5) {",
  "\t\tvec2 scatterUv = (vScatterClipPos.xy / vScatterClipPos.w) * 0.5 + 0.5;",
  "\t\tvec4 scattered = texture2D(uScatterMap, scatterUv);",
  "\t\tvec3 spread = scattered.rgb / max(scattered.a, 1e-4) * material.diffuseContribution;",
  "\t\tfloat covered = smoothstep(0.05, 0.5, scattered.a);",
  "\t\ttotalDiffuse = mix(totalDiffuse, spread, uScatterMix * covered);",
  "\t}",
].join("\n");
const LIGHT_PASS_OUTPUT = "\tif (uSkinPass > 1.5) gl_FragColor = vec4(totalDiffuse, 1.0);";

function patchShader(shader: { vertexShader: string; fragmentShader: string }) {
  let vertex = shader.vertexShader;
  vertex = insertAfter(vertex, "#include <common>", SCATTER_VERTEX_DECLARATIONS);
  vertex = insertAfter(vertex, "#include <project_vertex>", SCATTER_VERTEX_ASSIGN);
  let fragment = shader.fragmentShader;
  fragment = insertAfter(fragment, "#include <common>", `${SCATTER_DECLARATIONS}\n${SPOT_SPREAD_DECLARATIONS}`);
  fragment = insertAfter(fragment, "#include <lights_physical_fragment>", LIGHT_PASS_ALBEDO);
  fragment = spreadSpotHighlights(fragment);
  fragment = insertAfter(fragment, TOTAL_DIFFUSE, SCATTERED_DIFFUSE);
  fragment = insertAfter(fragment, "#include <opaque_fragment>", LIGHT_PASS_OUTPUT);
  shader.vertexShader = vertex;
  shader.fragmentShader = fragment;
}

function halfFloatTarget(depth: boolean) {
  return new THREE.WebGLRenderTarget(1, 1, {
    type: THREE.HalfFloatType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    generateMipmaps: false,
    depthBuffer: depth,
    depthTexture: depth ? new THREE.DepthTexture(1, 1, THREE.FloatType) : null,
  });
}

export function canScatter(renderer: THREE.WebGLRenderer) {
  return renderer.extensions.has("EXT_color_buffer_half_float") || renderer.extensions.has("EXT_color_buffer_float");
}

export function isScatterDrawn(asked: boolean, capable: boolean) {
  return asked && capable;
}

export type SkinScatterSettings = { scatter: boolean; radius: number; mix: number };

export const NEW_SKIN_SCATTER: SkinScatterSettings = { scatter: true, radius: 0.35, mix: 0.85 };

export const NEW_SKIN_SPECULAR_INTENSITY = 2;

export class SkinScatter {
  private settings: SkinScatterSettings;
  private taps = createTaps();
  private pass = { value: 0 };
  private mix = { value: 0 };
  private lightTarget = halfFloatTarget(true);
  private blurTargets = [halfFloatTarget(false), halfFloatTarget(false)] as const;
  private quad = new FullScreenQuad();
  private blur: THREE.ShaderMaterial;
  private kernel = createKernelTexture();
  private headBox = new THREE.Box3();
  private restoreMaterial: () => void;
  private allowed = true;
  private failed = false;
  private restoreShadows: (() => void) | null = null;

  constructor(
    material: THREE.MeshPhysicalMaterial,
    private head: THREE.Mesh,
    settings: SkinScatterSettings,
    spotTan: { value: number[] },
  ) {
    this.settings = settings;
    if (!head.geometry.boundingBox) head.geometry.computeBoundingBox();
    this.headBox.copy(head.geometry.boundingBox!);
    head.layers.enable(LIGHT_PASS_LAYER);

    const texels = SKIN_SCATTER.kernelTexels;
    this.blur = new THREE.ShaderMaterial({
      defines: {
        TAPS: SKIN_SCATTER.taps,
        KERNEL_SCALE: ((texels - 1) / texels).toFixed(6),
        KERNEL_BIAS: (0.5 / texels).toFixed(6),
      },
      uniforms: {
        tLight: { value: null },
        tDepth: { value: this.lightTarget.depthTexture },
        tKernel: { value: this.kernel },
        uProjection: { value: new THREE.Matrix4() },
        uProjectionInverse: { value: new THREE.Matrix4() },
        uAxis: { value: new THREE.Vector3() },
        uUnitsPerMm: { value: 1 },
        uMmPerUnit: { value: 1 },
        uReach: { value: 1 },
        uCentre: { value: 1 },
        uOffsets: { value: [...this.taps.offsets] },
        uWidths: { value: [...this.taps.widths] },
      },
      vertexShader: QUAD_VERTEX,
      fragmentShader: BLUR_FRAGMENT,
      depthTest: false,
      depthWrite: false,
    });
    this.update(settings);

    const uniforms = {
      uSkinPass: this.pass,
      uScatterMix: this.mix,
      uScatterMap: { value: this.blurTargets[1].texture },
      uSpotTan: spotTan,
    };
    const skinCompile = material.onBeforeCompile;
    const skinKey = material.customProgramCacheKey;
    material.onBeforeCompile = (shader, renderer) => {
      skinCompile.call(material, shader, renderer);
      Object.assign(shader.uniforms, uniforms);
      patchShader(shader);
    };
    material.customProgramCacheKey = () => `${skinKey.call(material)}-skin-scatter-new`;
    material.needsUpdate = true;
    this.restoreMaterial = () => {
      material.onBeforeCompile = skinCompile;
      material.customProgramCacheKey = skinKey;
      material.needsUpdate = true;
    };
  }

  update(settings: SkinScatterSettings) {
    this.settings = settings;
    const u = this.blur.uniforms;
    u.uReach!.value = SKIN_SCATTER.reach * settings.radius;
    u.uCentre!.value = this.taps.centre * settings.radius;
    u.uOffsets!.value = this.taps.offsets.map((o) => o * settings.radius);
    u.uWidths!.value = this.taps.widths.map((w) => w * settings.radius);
    this.mix.value = settings.mix;
    if (!settings.scatter) this.pass.value = 0;
  }

  setAllowed(allowed: boolean) {
    this.allowed = allowed;
  }

  prepare(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera) {
    this.restoreShadows?.();
    if (this.failed || !this.settings.scatter || !this.allowed) {
      this.pass.value = 0;
      return;
    }
    const currentViewport = renderer.getCurrentViewport(new THREE.Vector4());
    const size =
      currentViewport.z > 0 && currentViewport.w > 0
        ? new THREE.Vector2(currentViewport.z, currentViewport.w)
        : renderer.getDrawingBufferSize(new THREE.Vector2());
    const w = Math.max(1, Math.ceil(size.x * SKIN_SCATTER.resolution));
    const h = Math.max(1, Math.ceil(size.y * SKIN_SCATTER.resolution));
    if (this.lightTarget.width !== w || this.lightTarget.height !== h) {
      this.lightTarget.setSize(w, h);
      for (const target of this.blurTargets) target.setSize(w, h);
      if (![this.lightTarget, ...this.blurTargets].every(target => available(renderer, target))) {
        // Editing a material must not revive a rejected framebuffer.
        this.failed = true;
        this.pass.value = 0;
        this.lightTarget.dispose();
        for (const target of this.blurTargets) target.dispose();
        return;
      }
    }

    this.head.updateWorldMatrix(true, false);
    const widthUnits = (this.headBox.max.x - this.headBox.min.x) * this.head.matrixWorld.getMaxScaleOnAxis();
    const mmPerUnit = SKIN_SCATTER.headWidthMm / Math.max(widthUnits, 1e-6);
    const u = this.blur.uniforms;
    u.uMmPerUnit!.value = mmPerUnit;
    u.uUnitsPerMm!.value = 1 / mmPerUnit;

    const previousTarget = renderer.getRenderTarget();
    const previousClear = renderer.getClearColor(new THREE.Color());
    const previousAlpha = renderer.getClearAlpha();
    const previousMask = camera.layers.mask;
    const previousShadows = renderer.shadowMap.autoUpdate;
    const previousBackground = scene.background;
    const previousScissorTest = renderer.getScissorTest();
    const previousScissor = renderer.getScissor(new THREE.Vector4());
    const previousViewport = renderer.getViewport(new THREE.Vector4());
    renderer.setScissorTest(false);
    camera.updateMatrixWorld();
    scene.traverse((object) => {
      if ((object as THREE.Light).isLight) object.layers.enable(LIGHT_PASS_LAYER);
    });

    let shadowsRendered = false;
    const headBeforeRender = this.head.onBeforeRender;
    this.head.onBeforeRender = (...args) => {
      if (!shadowsRendered && previousShadows) {
        shadowsRendered = true;
        const lightPassMask = camera.layers.mask;
        camera.layers.mask = previousMask;
        const casters: THREE.Light[] = [];
        scene.traverseVisible((object) => {
          const light = object as THREE.Light;
          if (light.isLight && light.castShadow && light.layers.test(camera.layers)) casters.push(light);
        });
        renderer.shadowMap.needsUpdate = true;
        renderer.shadowMap.render(casters, scene, camera);
        camera.layers.mask = lightPassMask;
      }
      headBeforeRender.apply(this.head, args);
    };

    this.pass.value = 2;
    renderer.setRenderTarget(this.lightTarget);
    renderer.setClearColor(0x000000, 0);
    renderer.clear();
    camera.layers.set(LIGHT_PASS_LAYER);
    renderer.shadowMap.autoUpdate = false;
    scene.background = null;
    try {
      renderer.render(scene, camera);
    } finally {
      this.head.onBeforeRender = headBeforeRender;
      scene.background = previousBackground;
      camera.layers.mask = previousMask;
      renderer.shadowMap.autoUpdate = previousShadows;
    }
    if (shadowsRendered) this.reuseShadowsForNextRender(renderer, scene, previousShadows);

    const projection = camera as THREE.PerspectiveCamera;
    u.uProjection!.value.copy(projection.projectionMatrix);
    u.uProjectionInverse!.value.copy(projection.projectionMatrixInverse);
    this.quad.material = this.blur;
    const passes = [
      [this.lightTarget, this.blurTargets[0], new THREE.Vector3(1, 0, 0)],
      [this.blurTargets[0], this.blurTargets[1], new THREE.Vector3(0, 1, 0)],
    ] as const;
    for (const [from, to, axis] of passes) {
      u.tLight!.value = from.texture;
      u.uAxis!.value.copy(axis);
      renderer.setRenderTarget(to);
      this.quad.render(renderer);
    }

    this.pass.value = 1;
    renderer.setRenderTarget(previousTarget);
    if (previousTarget === null) {
      renderer.setViewport(previousViewport);
      renderer.setScissor(previousScissor);
    }
    renderer.setScissorTest(previousScissorTest);
    renderer.setClearColor(previousClear, previousAlpha);
  }

  private reuseShadowsForNextRender(renderer: THREE.WebGLRenderer, scene: THREE.Scene, previousShadows: boolean) {
    renderer.shadowMap.autoUpdate = false;
    const sceneAfterRender = scene.onAfterRender;
    const restoreShadows = () => {
      if (this.restoreShadows !== restoreShadows) return;
      this.restoreShadows = null;
      scene.onAfterRender = sceneAfterRender;
      renderer.shadowMap.autoUpdate = previousShadows;
    };
    this.restoreShadows = restoreShadows;
    scene.onAfterRender = (...args) => {
      restoreShadows();
      sceneAfterRender.apply(scene, args);
    };
  }

  dispose() {
    this.restoreShadows?.();
    this.restoreMaterial();
    this.head.layers.disable(LIGHT_PASS_LAYER);
    this.lightTarget.dispose();
    for (const target of this.blurTargets) target.dispose();
    this.blur.dispose();
    this.kernel.dispose();
    this.quad.dispose();
  }
}
