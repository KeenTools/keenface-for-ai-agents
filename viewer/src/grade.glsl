// SPDX-License-Identifier: Apache-2.0
#ifdef KF_LUT
uniform highp sampler3D tableRGB;
uniform vec3 domainMin;
uniform vec3 domainMax;
#endif
uniform vec4 grade;
uniform float kfExposure;
vec3 srgb(vec3 c) {
  c = max(c, vec3(0));
  return mix(1.055 * pow(c, vec3(1.0/2.4)) - 0.055, 12.92 * c, lessThanEqual(c, vec3(0.0031308)));
}

// Independent evaluation of the public Khronos PBR Neutral equations.
// The black point takes the common dielectric reflection out of midtones.
vec3 display(vec3 linear) {
  vec3 c = max(linear * kfExposure,vec3(0));
  if (grade.x == 1.) return srgb(c/(1.+c));
  if (grade.x == 2.) return srgb(min(c,vec3(1)));
  float low = min(.08,min(c.r,min(c.g,c.b)));
  c -= low * (1.-low/.16);
  float peak = max(c.r,max(c.g,c.b));
  float extra = max(0.,peak-.76);
  float reduced = extra*extra/(.24+extra);
  float achromatic = .15*reduced;
  vec3 scaled = c * (1.-reduced/max(.0001,peak));
  return srgb((scaled+achromatic*(peak-reduced))/(1.+achromatic));
}

// 1D curves share a 256-column plane. Fetch both neighbors explicitly so
// filtering is continuous at the last column even on small mobile GPUs.
#ifdef KF_LUT
float sample1D(int i, int channel) {
  return texelFetch(tableRGB,ivec3(i%256,i/256,0),0)[channel];
}
#endif
vec3 correct(vec3 c) {
  if (grade.y != 0.) c = (c-.5)*(1.+grade.y)+.5;
  if (grade.z != 0.) c += grade.z*(c-dot(c,vec3(.2126,.7152,.0722)));
#ifdef KF_LUT
  vec3 t = clamp((c-domainMin)/(domainMax-domainMin),0.,1.);
  float last = abs(grade.w)-1.;
  if (grade.w > 0.) return texture(tableRGB,(t*last+.5)/grade.w).rgb;
  for (int j=0;j<3;j++) {
    float p = t[j]*last;
    int lo = int(p);
    c[j] = mix(sample1D(lo,j),sample1D(min(lo+1,int(last)),j),fract(p));
  }
#endif
  return c;
}
