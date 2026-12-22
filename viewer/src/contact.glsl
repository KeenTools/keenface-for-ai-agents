// SPDX-License-Identifier: Apache-2.0
uniform sampler2D screenDepth;
uniform float depthAO;
uniform mat4 projection;
float cavity(vec3 n,vec3 P) {
  if (depthAO==0.) return 0.0;
  vec2 size = vec2(textureSize(screenDepth,0));
  vec2 uv0 = gl_FragCoord.xy / size;
  vec2 lens = vec2(projection[0][0],projection[1][1]);
  vec2 delta = 0.5*lens / max(-P.z,0.1);
  float sum = 0.0;
  vec2 dir = vec2(0.6,0.8);
  // Spread a few more fixed taps across contact shadows on sparse surfaces.
  int steps = depthAO>1. ? 32 : 24;
  for (int i=0;i<steps;i++) {
    float f = (float(i)+1.0)/float(steps);
    float radius = depthAO>1. ? .20*f*sqrt(f) : .17*f*f;
    vec2 pos = uv0 + (0.005 + radius) * dir * delta;
    dir = mat2(-0.73737,0.67549,-0.67549,-0.73737)*dir;
    if (any(lessThan(pos,vec2(0))) || any(greaterThanEqual(pos,vec2(1)))) continue;
    float d = texture(screenDepth,pos).r;
    if (d >= 1.0) continue;
    float z = projection[3].z / (2.0*d - 1.0 + projection[2].z);
    vec2 ray = (2.0*(floor(pos*size)+0.5)/size - 1.0 + projection[2].xy)/lens;
    vec3 v = vec3(ray,-1.0)*z - P;
    float dist = length(v);
    float side = (dot(n,v) - 0.0007) / max(dist,0.001);
    sum += max(0.0,side-0.05) * (1.0-smoothstep(0.08,0.32,dist));
  }
  return clamp(depthAO * sum / float(steps),0.0,1.0);
}
