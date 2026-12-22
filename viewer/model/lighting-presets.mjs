// SPDX-License-Identifier: Apache-2.0
// Complete v1 snapshots for Settings → Import. No asset or profile identifiers.
const light = (azimuth,elevation,distance,intensity,size,color='#ffffff') =>
  ({azimuth,elevation,distance,intensity,size,color,shadow:1})

function preset(lighting, studio, material, contrast, saturation, background) {
  return JSON.stringify({
    version:1, lighting,
    material:{normalStrength:1,roughnessScale:1,metallicScale:1,specularGain:1,
      scatterMix:.85,scatterRadius:.35,corneaCoat:1,...material},
    studio:{...studio,floor:false},
    toneMapping:'neutral', contrast, saturation,
    wireframeColor:null, wireframeOpacity:.72, wireframeWidth:1, wireframeAdaptive:true,
    background, lut:null,
  },null,2)+'\n'
}

export const lightingPresets = {
  'portrait-soft.json':preset({
    exposure:.19, ambient:.12,
    key:light(34,19,7.6,53,28,'#fff8f1'),
    fill:light(-33,4,7,11.5,29,'#e2efff'),
    rim:light(-132,19,6.6,18,22,'#dceaff'),
  }, {environment:'off',power:1,reflections:.7},
  {normalStrength:1.04,scatterMix:.67},1.05,.95,'#1c2026'),
  'portrait-fast.json':preset({
    exposure:0, ambient:0,
    key:light(15,7,7.6,52,21),
    fill:{...light(-30,0,7,17.5,10),shadow:0},
    rim:{...light(-144,17,6.6,8,10),shadow:0},
  }, {environment:'off',power:1,reflections:.7}, {scatterMix:0},1,1,null),
  'product-dark.json':preset({
    exposure:.15, ambient:0,
    key:light(35,27,7.6,47,23),
    fill:light(-31,5,7,10,10),
    rim:light(-144,17,6.6,15.5,10),
  }, {environment:'dark',power:1.16,reflections:.85}, {},1.03,.98,'#17191f'),
}
