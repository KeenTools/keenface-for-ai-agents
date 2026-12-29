// SPDX-License-Identifier: Apache-2.0
// Original single-stroke engraving alphabet, 6 x 8 design units.
// Each pair of digits is one point, spaces lift the tool.
const glyphs = {
  A:'003860 1454', B:'00085867655404 5463615000', C:'6758180701105061',
  D:'00084867614000', E:'68080060 0454', F:'000868 0454',
  H:'0008 6068 0464', I:'3830 1858 1050', K:'0008 0468 2460',
  L:'080060', M:'0008346860', N:'00086068', O:'105061675818070110',
  P:'00085867655404', R:'00085867655404 3460', S:'675818070514546361501001',
  T:'0868 3830', U:'080110506168', V:'083068', X:'0860 0068', Z:'08680060',
  0:'105061675818070110', 1:'173830 1050', 2:'0718586765140060',
  3:'0868345463514000', 4:'5058 480262', 5:'6808045463514000',
  6:'681807011050615304', 7:'086820', 8:'105061635414030110 145465675818070514',
  9:'00506167581807051464', ':':'3536 3233', '.':'3031', '-':'1454', '/':'0068',
}

export function engraving({ at, line }) {
  function letter(name,glyph,h,z,weight) {
    if (!glyphs[glyph]) return
    const k = h/8
    for (const path of glyphs[glyph].split(' ')) {
      const p = path.split('').map(Number)
      for (let i=2;i<p.length;i+=2) {
        line(name,(p[i-2]-3)*k,(p[i-1]-4)*k,(p[i]-3)*k,(p[i+1]-4)*k,z,h*weight)
      }
    }
  }
  function text(name,string,x,y,z,h,step=1.04,weight=.135) {
    for (let i=0;i<string.length;i++) {
      const offset = h*step*(i-(string.length-1)/2)
      at(x+offset,y,z,'front',0,()=>letter(name,string[i],h,0,weight))
    }
  }
  function arc(name,string,radius,z,h,flip=false,step=1.13) {
    for (let i=0;i<string.length;i++) {
      const angle = h*step*(i-(string.length-1)/2)/radius
      at(radius*Math.sin(angle),(flip?-1:1)*radius*Math.cos(angle),z,'front',
        flip?angle:-angle,()=>letter(name,string[i],h,0,.118))
    }
  }
  return { text, arc }
}
