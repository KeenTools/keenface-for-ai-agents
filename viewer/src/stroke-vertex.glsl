#version 300 es
// SPDX-License-Identifier: Apache-2.0
precision highp float;
layout(location=0) in vec3 from;
layout(location=1) in vec3 to;
layout(location=2) in float group;
uniform mat4 mvp;
uniform vec2 screen;
uniform bool iris;
uniform bool overlay;
uniform vec4 wireColor;
uniform vec4 stroke; // width, alpha scale, alpha offset, distant edge fade
flat out vec2 a;
flat out vec2 b;
out vec4 tint;

vec4 ink(float id) {
  if (id == 1.) return vec4(.83,0.,.98,.74);
  if (id == 2.) return overlay ? vec4(.02,.13,1.,.73) : vec4(0.,.53,.79,.72);
  if (iris) return overlay ? vec4(.31,.31,.31,.66) : vec4(.84,.84,.84,.78);
  return overlay ? vec4(.133,.133,.133,.71) : vec4(.72);
}

void main() {
  vec4 p = mvp * vec4(from,1.);
  vec4 q = mvp * vec4(to,1.);
  // Clip before dividing by w. A calibrated camera can cross a segment.
  float u = p.z+p.w, v = q.z+q.w;
  if (max(u,v)<0.) { gl_Position = vec4(0.,0.,-2.,1.); return; }
  if (u<0.) p = mix(p,q,u/(u-v));
  if (v<0.) q = mix(q,p,v/(v-u));
  a = (p.xy/p.w + 1.) * .5*screen;
  b = (q.xy/q.w + 1.) * .5*screen;
  float span = length(b-a);
  vec2 dir = (b-a)/max(.00001,span);
  float side = (gl_VertexID & 1) == 0 ? -1. : 1.;
  bool end = gl_VertexID >= 2;
  float pad = min(1.6*stroke.x,stroke.x+.6);
  float cap = (end ? 1. : -1.) * .055*pad;
  vec2 offset = cap*dir + side*pad*vec2(-dir.y,dir.x);
  gl_Position = end ? q : p;
  gl_Position.xy += offset * 2. * gl_Position.w/screen;
  // Extrapolate the depth slope through the caps as well. Holding each
  // endpoint depth constant clips foreshortened edges at the surface.
  float slope = (q.z/q.w - p.z/p.w)/max(.25,span);
  gl_Position.z += (cap*clamp(slope,-.00015,.00015)-.000003)*gl_Position.w;
  tint = ink(end ? mod(group,4.) : mod(floor(group*.25),4.));
  // Subpixel segments otherwise stack their caps into a solid patch.
  tint.a = (tint.a*stroke.y+stroke.z)*mix(1.,smoothstep(0.,1.5,span),stroke.w);
  // An unmerged triangle grid also stacks both copies of each side
  // and its diagonals. Leave resolved edges and the home view alone.
  if (group>=16.) tint.a *= 1.-.75*smoothstep(0.,.5,stroke.w)*(1.-smoothstep(1.,5.,span));
  if (wireColor.a > 0.) tint.rgb = wireColor.rgb;
}
