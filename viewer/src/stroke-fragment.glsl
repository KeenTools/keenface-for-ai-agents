#version 300 es
// SPDX-License-Identifier: Apache-2.0
precision highp float;
uniform bool iris;
uniform bool overlay;
uniform vec4 stroke;
flat in vec2 a;
flat in vec2 b;
in vec4 tint;
out vec4 outColor;

void main() {
  vec2 v = b-a, s = gl_FragCoord.xy-a;
  float t = clamp(dot(s,v)/max(dot(v,v),.00001),0.,1.);
  float d = length(s-t*v);
  float ratio = smoothstep(.7,3.5,length(v));
  float halfWidth = mix(.86,overlay ? .78 : .74,ratio);
  float fade = mix(2.,.88,ratio);
  if (iris) {
    halfWidth = mix(.35,.68,ratio);
    fade = .68;
  }
  halfWidth *= stroke.x;
  fade *= min(1.,stroke.x);
  float coverage = 1. - smoothstep(halfWidth-fade,halfWidth+fade,d);
  // Avoid a bright knot where several round end caps meet.
  coverage *= .75 + .25*smoothstep(.0,.55,min(length(s),length(s-v)));
  outColor = vec4(tint.rgb,tint.a*coverage);
}
