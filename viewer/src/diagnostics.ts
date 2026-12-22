// SPDX-License-Identifier: Apache-2.0
import { DoubleSide, FrontSide, Matrix3, RedFormat, ShaderMaterial } from 'three'
import { channels, type Channel } from './api'
import { diagnostic } from './material'
import type { Draw, Scene } from './scene'
import type { Slots } from './surface'
import type { Resources } from './resources'

const vertexShader = `
#include <common>
#include <skinning_pars_vertex>
uniform mat3 sourceMatrix;
uniform mat3 baseMatrix;
uniform bool sourceUV1;
uniform bool baseUV1;
varying vec3 P;
varying vec3 N;
varying vec4 T;
varying vec3 weightColor;
varying vec3 vertexTint;
varying vec2 coord;
varying vec2 baseCoord;
varying float alpha;
#ifdef KF_WEIGHTS
  attribute vec3 jointColor;
#endif
#ifdef KF_ALPHA
  attribute vec4 color;
#elif defined(KF_RGB)
  attribute vec3 color;
#endif
void main(){
  #include <beginnormal_vertex>
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <defaultnormal_vertex>
  #include <begin_vertex>
  #include <skinning_vertex>
  #include <project_vertex>
  P = mvPosition.xyz;
  N = transformedNormal;
  T = vec4(0.);
  #ifdef USE_TANGENT
    T = vec4(transformedTangent,tangent.w * sign(determinant(mat3(modelMatrix))));
  #endif
  vec2 second = uv;
  #ifdef USE_UV1
    second = uv1;
  #endif
  coord = (sourceMatrix * vec3(sourceUV1 ? second : uv,1.)).xy;
  baseCoord = (baseMatrix * vec3(baseUV1 ? second : uv,1.)).xy;
  weightColor = vec3(.34);
  vertexTint = vec3(1.);
  #if defined(KF_ALPHA) || defined(KF_RGB)
    vertexTint = color.rgb;
  #endif
  #ifdef KF_WEIGHTS
    weightColor = jointColor;
  #endif
  alpha = 1.;
  #ifdef KF_ALPHA
    alpha = color.a;
  #endif
  gl_PointSize = 2.;
}
`

const fragmentShader = `
uniform mat4 modelViewMatrix;
uniform sampler2D base;
uniform vec3 baseTint;
uniform sampler2D source;
uniform bool hasMap;
uniform bool hasBase;
uniform bool portrait;
uniform bool specularRed;
uniform bool scalar;
uniform int channel;
uniform vec2 normalScale;
uniform float cutoff;
uniform float opacity;
uniform int alphaMode;
varying vec3 P;
varying vec3 N;
varying vec4 T;
varying vec2 coord;
varying vec2 baseCoord;
varying vec3 weightColor;
varying vec3 vertexTint;
varying float alpha;
vec3 encodeColor(vec3 c){
  return linearToOutputTexel(vec4(c,1.)).rgb;
}
vec3 mappedNormal(vec3 n, vec3 sampleRGB) {
  vec3 t = T.xyz;
  float signB = T.w;
  if (dot(t,t) < 1e-18) {
    vec2 a = dFdx(coord), b = dFdy(coord);
    float det = a.x * b.y - a.y * b.x;
    if (abs(det) < 1e-18) return n;
    vec3 dx = dFdx(P), dy = dFdy(P);
    t = (dx * b.y - dy * a.y) / det;
    signB = sign(dot(cross(n,t),(dy * a.x - dx * b.x) / det));
  }
  t -= n * dot(n,t);
  if (dot(t,t) < 1e-18) return n;
  t = normalize(t);
  return normalize(mat3(t,cross(n,t)*signB,n)*((sampleRGB*2.-1.)*vec3(normalScale,1.)));
}
void main() {
  float a = alpha * opacity;
  if (hasBase) a *= texture2D(base,baseCoord).a;
  if (alphaMode == 1 && a < cutoff) discard;
  vec3 n = dot(N,N) > 1e-18 ? normalize(N) : vec3(0.,0.,1.);
  if (!gl_FrontFacing) n = -n;
  vec3 result = vec3(.51,.54,.58) * (.84+.16*n.y);
  if (channel == -1) {
    vec2 grid = floor(coord * 16.);
    result = mix(vec3(.16,.29,.45),vec3(.85,.89,.93),mod(grid.x+grid.y,2.));
  } else if (channel == -2) result = weightColor;
  else if (channel == -3) result = encodeColor(baseTint * vertexTint * (hasBase ? texture2D(base,baseCoord).rgb : vec3(1.)));
  else if (channel == -4) result = .5 + .5*n;
  else if (hasMap) {
    vec4 raw = texture2D(source,coord);
    if (channel == 1 || channel == 5 || channel == 8) result = encodeColor(raw.rgb);
    if (channel == 2) result = .5+.5*normalize(transpose(mat3(modelViewMatrix))*mappedNormal(n,raw.rgb));
    if (channel == 3) result = vec3(scalar ? raw.r : raw.g);
    if (channel == 4) result = vec3(scalar || specularRed ? raw.r : raw.a);
    if (channel == 6) result = vec3(raw.b);
    if (channel == 7) result = vec3(raw.r);
    if (channel == 9 || channel == 12) result = raw.rgb;
    if (channel == 10) result = vec3(raw.r);
    if (channel == 11) result = vec3(raw.g);
  }
  if (portrait && (channel == 3 || channel == 4))
    result = hasMap ? encodeColor(result) : vec3(.137,.153,.184);
  gl_FragColor = vec4(result,alphaMode == 2 ? a : 1.);
}
`

export type Diagnostic = Channel | 'checker' | 'weights' | 'unlit' | 'normals'
export function inspectSurface(draw:Draw, scene:Scene, slots:Slots, hasWeights:boolean, pool:Resources) {
  const { material:m, mesh } = draw
  const portrait = draw.surface !== 'surface'
  const first = slots[0]?.[1]
  const defines: Record<string,number> = {}
  if (mesh.attributes[2]) defines.USE_TANGENT = 1
  if (mesh.attributes[4]) defines.USE_UV1 = 1
  if (hasWeights) defines.KF_WEIGHTS = 1
  if (mesh.attributes[5]) defines[mesh.sizes[5] === 4 ? 'KF_ALPHA' : 'KF_RGB'] = 1
  const invert = scene.normalY < 0 || !scene.normalY && portrait && !mesh.attributes[2]
  const mat = pool.own(new ShaderMaterial({
    vertexShader, fragmentShader, defines,
    uniforms:{
      base:{value:first ?? null}, hasBase:{value:!!first}, baseTint:{value:m.base.slice(0,3)},
      baseMatrix:{value:first?.matrix ?? new Matrix3()}, baseUV1:{value:first?.channel === 1},
      alphaMode:{value:m.alpha === 'BLEND' ? 2 : m.alpha === 'MASK' ? 1 : 0},
      opacity:{value:m.base[3]}, cutoff:{value:m.cutoff},
      source:{value:null}, hasMap:{value:false}, sourceMatrix:{value:new Matrix3()}, sourceUV1:{value:false},
      channel:{value:0}, scalar:{value:false}, portrait:{value:portrait}, specularRed:{value:draw.specularRed},
      normalScale:{value:[m.surface[2],m.surface[2]*(invert ? -1 : 1)]},
    },
    side:m.doubleSided ? DoubleSide : FrontSide, transparent:m.alpha === 'BLEND', depthWrite:m.alpha !== 'BLEND',
  }))
  return (channel: Diagnostic) => {
    const id = channel === 'checker' ? -1 : channel === 'weights' ? -2 :
      channel === 'unlit' ? -3 : channel === 'normals' ? -4 : diagnostic(channel)
    const source = id > 0 ? slots[channels[id-1][2]]?.[1] : undefined
    const u = mat.uniforms
    // Coating can be a separate, nearly transparent eye shell. Display the
    // raw map at full opacity so it can also be inspected on that shell.
    u.alphaMode.value = id >= 10 ? 0 : m.alpha === 'BLEND' ? 2 : m.alpha === 'MASK' ? 1 : 0
    u.scalar.value = source?.format === RedFormat
    u.source.value = source ?? null
    u.hasMap.value = !!source && (channel !== 'metallic' || m.surface[0] > 0)
    u.sourceUV1.value = source?.channel === 1
    if (source) u.sourceMatrix.value.copy(source.matrix)
    else u.sourceMatrix.value.identity()
    u.channel.value = id
    return mat
  }
}
