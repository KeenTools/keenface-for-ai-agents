// SPDX-License-Identifier: Apache-2.0
// An original parametric portrait. All positions, colors and motion are generated here.
import { readFileSync } from 'node:fs'
import { Writer, png } from './pack.mjs'

const { abs, sin, cos, sqrt, hypot, exp, PI } = Math
const tau = 2*PI
const mix = (a,b,t) => a+(b-a)*t
const clamp = t => Math.max(0,Math.min(1,t))
const smooth = (a,b,x) => {
  const t = clamp((x-a)/(b-a))
  return t*t*(3-2*t)
}
const blend = (a,b,t) => a.map((v,i) => mix(v,b[i],t))
const bell = (x,y) => exp(-x*x-y*y)
const linear = value => value <= .04045 ? value/12.92 : ((value+.055)/1.055)**2.4
const sub = (a,b) => [a[0]-b[0],a[1]-b[1],a[2]-b[2]]
const unit = a => {
  const length = hypot(...a)
  if (length < 1e-12) return [0,1,0]
  return a.map(x => x/length)
}
const cross = ([x,y,z],[u,v,w]) => [y*w-z*v,z*u-x*w,x*v-y*u]

// A grid has a shared seam when wrapped, and fans at the poles of a sphere.
// Recompute the normals in every pose, using both sides of each interior vertex.
function grid(cols,rows,sample,paint,{wrap = false, bottom = false, top = false, flip = false} = {}) {
  const faces = [], colors = [], stride = cols+1
  for (let y=0; y<=rows; y++) for (let x=0; x<=cols; x++) {
    if (paint) colors.push(...paint(x/cols,y/rows))
    if (x === cols || y === rows) continue
    const a = y*stride+x, b = a+stride
    if (!bottom || y) faces.push(a,a+1,b)
    if (!top || y < rows-1) faces.push(a+1,b+1,b)
  }
  if (flip) faces.reverse()
  function pose(key) {
    const points = [], normals = []
    for (let y=0; y<=rows; y++) for (let x=0; x<=cols; x++)
      points.push(sample(x/cols,y/rows,key))
    for (let y=0; y<=rows; y++) for (let x=0; x<=cols; x++) {
      const row = y*stride, k = row+x
      const t = Math.max(bottom ? 1 : 0,Math.min(y,top ? rows-1 : rows))*stride
      const left = x ? x-1 : wrap ? cols-1 : 0
      const right = x < cols ? x+1 : wrap ? 1 : cols
      const u = sub(points[t+right],points[t+left])
      const v = sub(points[y === rows ? k : k+stride],points[y ? k-stride : k])
      normals.push(...unit(flip ? cross(v,u) : cross(u,v)))
    }
    return { points:points.flat(), normals }
  }
  return { faces, colors, pose }
}

function bounds(data) {
  const min = [Infinity,Infinity,Infinity], max = min.map(x => -x)
  for (let i=0; i<data.length; i++) {
    const c = i%3
    min[c] = Math.min(min[c],data[i])
    max[c] = Math.max(max[c],data[i])
  }
  return {min,max}
}

// Sparse deltas keep the whole cranium out of a localized blink or smile.
function delta(w,base,pose,position) {
  const data = Float32Array.from(pose,(n,i) => abs(n-base[i]) > 1e-6 ? n-base[i] : 0)
  const indices = [], values = []
  for (let i=0; i<data.length; i+=3) if (data[i] || data[i+1] || data[i+2]) {
    indices.push(i/3)
    values.push(data[i],data[i+1],data[i+2])
  }
  const limits = position ? bounds(data) : {}
  if (!indices.length || indices.length*4 > data.length)
    return w.accessor(data,'VEC3',limits)
  return w.json.accessors.push({
    type:'VEC3', componentType:5126, count:data.length/3, ...limits,
    sparse:{ count:indices.length,
      indices:{componentType:5123,bufferView:w.view(new Uint16Array(indices))},
      values:{bufferView:w.view(new Float32Array(values))} },
  })-1
}

function part(w,name,material,patches,keys = []) {
  const {json} = w
  const indices = [], points = [], normals = [], colors = []
  const shapes = keys.map(() => ({points:[],normals:[]}))
  for (const patch of patches) {
    const offset = points.length/3, base = patch.pose('')
    for (const i of patch.faces) indices.push(offset+i)
    colors.push(...patch.colors)
    points.push(...base.points)
    normals.push(...base.normals)
    keys.forEach((key,i) => {
      const shape = patch.pose(key)
      shapes[i].points.push(...shape.points)
      shapes[i].normals.push(...shape.normals)
    })
  }
  const data = new Float32Array(points)
  const attributes = {
    POSITION:w.accessor(data,'VEC3',bounds(data)),
    NORMAL:w.accessor(new Float32Array(normals),'VEC3'),
  }
  if (colors.length === data.length)
    attributes.COLOR_0 = w.accessor(new Float32Array(colors.map(n => linear(n/255))),'VEC3')
  else if (colors.length)
    attributes.TEXCOORD_0 = w.accessor(new Float32Array(colors),'VEC2')
  const primitive = { attributes, material, indices:w.accessor(new Uint16Array(indices),'SCALAR',{},true) }
  const mesh = { name, primitives:[primitive] }
  if (keys.length) {
    mesh.extras = {targetNames:keys}
    mesh.weights = keys.map(() => 0)
    primitive.targets = shapes.map(shape => ({
      POSITION:delta(w,points,shape.points,true), NORMAL:delta(w,normals,shape.normals,false),
    }))
  }
  json.nodes[0].children.push(json.nodes.length)
  json.nodes.push({ name, mesh:json.meshes.push(mesh)-1 })
}

const uv = (u,v) => [u,1-v]
function sphere(center,size,paint,move = p => p,cols = 36,rows = 24) {
  return grid(cols,rows,(u,v,key) => {
    const a = tau*(u-.5), b = PI*(v-.5)
    const p = [sin(a)*cos(b),sin(b),cos(a)*cos(b)].map((x,i) => x*size[i])
    return move(p,key).map((x,i) => x+center[i])
  },paint,{wrap:true,bottom:true,top:true})
}

const sides = [-1,1]
const side = s => s < 0 ? 'Right' : 'Left'
const blink = sides.map(s => 'eyeBlink'+side(s))
const smile = sides.map(s => 'mouthSmile'+side(s))
const look = ['eyeLookLeft','eyeLookRight','eyeLookUp','eyeLookDown']
const jaw = 'jawOpen'
const eyeX = .301, eyeY = .045, eyeZ = .532, radius = .184

// Longitude is compressed around the features, so the eyelids and nose have
// finer topology than the back of the head, without introducing T junctions.
function section(y) {
  const scale = sqrt(Math.max(0,1-y*y))
  const lower = smooth(-.2,-1,y)
  const width = .79*scale*(1+.11*y-.105*lower)
  const depth = .79*scale*(1-.05*lower)
  const center = -.064+.395*lower
  return [width,depth,center]
}

function lid(x,y) {
  const u = (abs(x)-eyeX)/.159, h = y-eyeY-.015*u
  const v = h/(h > 0 ? .078 : .060)
  const z = eyeZ+sqrt(Math.max(0,radius*radius-(abs(x)-eyeX)**2-(y-eyeY)**2))
  return {d:abs(u)**1.62+v*v,z}
}

function sculpt(x,y,closed = false) {
  const ax = abs(x)
  const [width,depth,center] = section(y)
  const n = width ? x/width : 0
  let z = center+depth*sqrt(Math.max(0,1-n*n))*(1+.17*n*n)
  const bump = (cx,cy,w,h) => bell((ax-cx)/w,(y-cy)/h)
  z += .047*bump(.35,-.18,.21,.18) + .038*bump(.28,.205,.28,.085)
     + .063*bump(0,-.432,.26,.13) + .042*bump(0,-.827,.22,.135)
     - .036*bump(0,-.65,.21,.073) - .04*bump(.35,.07,.29,.12)
  // Nasal bridge, round tip, alae, nostrils and philtrum.
  z += .104*bump(0,-.112,.111,.27) + .119*bump(0,-.225,.112,.089)
     + .079*bump(.111,-.257,.064,.061) - .035*bump(.076,-.286,.035,.021)
     - .019*bump(0,-.368,.027,.063)
  const {d,z:globe} = lid(x,y)
  const rim = closed ? .019 : -.042+.062*smooth(.64,1.2,d)
  const socket = z-.091*smooth(1.65,.85,d)
  const orbital = Math.max(globe+rim,socket)+.009*clamp(1-abs(globe+rim-socket)/.036)**2
  const edge = smooth(.19,.168,hypot(ax-eyeX,y-eyeY))
  return mix(z,orbital,edge*smooth(5.1,2.75,d))
}

function cranium(u,v,key) {
  const a = tau*(u-.5), b = PI*(v-.5)
  const t = a-.57*sin(a), y = sin(b-.132*sin(2*b)-.035*sin(4*b))
  const [width,depth,center] = section(y)
  const x = width*sin(t), c = cos(t)
  const closed = key === 'eyeBlink'+side(x)
  // Move both sides of the eye aperture toward the lash line in a blink.
  // Leave a narrow strip at the seam so the normal field stays continuous.
  const uEye = (abs(x)-eyeX)/.159
  if (closed && c > .46 && abs(uEye) < 1) {
    const arc = sqrt(1-abs(uEye)**1.62), mid = eyeY+.015*uEye
    const edge = Math.max(mid-.060*arc,Math.min(y,mid+.078*arc))
    const shift = (mid-.017*arc-edge)*.97*smooth(.105,0,abs(y-edge))
    return [x,y+shift,sculpt(x,y+shift,true)]
  }
  const z = mix(center+depth*c,sculpt(x,y,closed),smooth(.05,.46,c))
  if (key === jaw) {
    const w = smooth(-.445,-.82,y)*smooth(-.44,.42,z)
    const hollow = .057*bell(x/.23,(y+.56)/.066)*smooth(.39,.58,z)
    return [x,y-.127*w,z-.053*w-hollow]
  }
  if (key === 'mouthSmile'+side(x)) {
    const w = bell((abs(x)-.27)/.17,(y+.38)/.18)*smooth(.45,.6,z)*smooth(0,.1,abs(x))
    return [x+Math.sign(x)*.033*w,y+.058*w,z+.018*w]
  }
  return [x,y,z]
}

function complexion(u,v) {
  const [x,y,z] = cranium(u,v,'')
  const ax = abs(x)
  let rgb = [224,167,146]
  if (z > .1) {
    const tint = (cx,cy,w,h,color,amount) => {
      rgb = blend(rgb,color,amount*bell((ax-cx)/w,(y-cy)/h))
    }
    tint(.07,.31,.52,.54,[255,204,154],.45)
    tint(.396,-.169,.178,.14,[210,88,84],.41)
    tint(0,-.22,.149,.097,[217,108,94],.5)
    tint(.315,.12,.19,.111,[128,68,60],.48)
    tint(.31,-.015,.17,.085,[175,85,77],.32)
    tint(.076,-.287,.033,.019,[84,32,28],.75)
    tint(.014,-.322,.11,.022,[108,47,38],.55)
    tint(0,-.49,.215,.085,[174,70,69],.52)
    tint(0,-.61,.156,.06,[162,78,59],.48)
    tint(0,-.795,.155,.098,[252,188,144],.4)
    if (y > -.245 && y < -.043 && ax < .53) {
      // A broken constellation of freckles across the bridge and cheeks.
      for (let i=0; i<32; i++) {
        const cx = .475*sin(i*57+.72), cy = -.132+.055*cos(i*71)-.02*sin(i*9)
        const r = .006+.004*cos(i*7)
        rgb = blend(rgb,[101,46,31],.45*bell((x-cx)/r,(y-cy)/r))
      }
    }
  }
  return rgb.map(Math.round)
}

// The same UV set also demonstrates glTF channel packing in the inspector.
// Red is ambient occlusion, green is roughness and skin is nonmetallic.
function skinFinish(u,v) {
  const [x,y,z] = cranium(u,v,'')
  const spot = (cx,cy,w,h) => bell((abs(x)-cx)/w,(y-cy)/h)
  const front = smooth(.08,.36,z)
  const shade = .39*spot(eyeX,.063,.17,.1)+.46*spot(.075,-.29,.061,.031)
    + .24*spot(0,-.585,.173,.045)+.21*spot(.235,.521,.31,.123)
  const sheen = .25*spot(0,-.208,.128,.159)+.19*spot(0,.274,.227,.221)
    + .26*spot(eyeX,.066,.153,.094)+.13*spot(.36,-.185,.173,.112)
  return [Math.round(255*clamp(1-front*shade)),Math.round(255*(.89-front*sheen)),0]
}

function iris(u,v) {
  const a = tau*(u-.5), b = PI*(v-.5)
  const x = sin(a)*cos(b), y = sin(b), r = hypot(x,y)
  const white = blend([255,251,238],[220,163,151],smooth(.48,1,r))
  if (cos(a) < 0 || r > .56) return white.map(Math.round)
  const angle = Math.atan2(y,x)
  const fiber = .06*sin(52*angle+sin(r*17))+.045*sin(85*angle+r*11)
  let color = blend([17,44,55],[39,160,148],clamp(.65-.78*y+fiber))
  color = blend(color,[233,168,65],clamp(.5*smooth(.42,.25,r)+fiber))
  color = blend(color,[23,34,41],smooth(.415,.487,r))
  color = blend(color,[10,18,29],smooth(.30,.274,r))
  color = blend(color,white,smooth(.49,.515,r))
  color = blend(color,[255,253,234],smooth(.073,.046,hypot(x+.147,y-.208)))
  color = blend(color,[204,248,255],smooth(.036,.012,hypot(x-.188,y+.189)))
  return color.map(Math.round)
}

function eyes(w,white,glass) {
  for (const s of sides) {
    const center = [s*eyeX,eyeY,eyeZ]
    const aim = ([x,y,z],key) => {
      const a = key === look[0] ? .38 : key === look[1] ? -.38 : 0
      const b = key === look[2] ? .25 : key === look[3] ? -.25 : 0
      return [x*cos(a)+z*sin(a),y*cos(b)+z*sin(b),z*cos(a)*cos(b)-x*sin(a)-y*sin(b)]
    }
    part(w,side(s)+' eye',white,[sphere(center,Array(3).fill(radius),uv,aim,48,32)],look)
    part(w,side(s)+' cornea',glass,[sphere(center,Array(3).fill(radius+.002))])
  }
}

// Sweep a tapered ellipse along a curve, with the long axis in the image plane.
function stroke(path,radii,paint,rows = 32,cols = 10) {
  return grid(cols,rows,(u,t,key) => {
    const p = path(t,key), a = tau*u
    const tangent = unit(sub(path(Math.min(1,t+.002),key),path(Math.max(0,t-.002),key)))
    const across = unit(cross([0,0,1],tangent)), normal = cross(tangent,across)
    const [width,height] = radii(t)
    return p.map((x,i) => x+across[i]*sin(a)*width+normal[i]*cos(a)*height)
  },paint,{wrap:true,flip:true})
}

function features(w,ink) {
  const lashes = [], brows = []
  for (const s of sides) {
    lashes.push(stroke((t,key) => {
      const d = -cos(PI*t), x = s*(eyeX+.162*d)
      const closed = key === 'eyeBlink'+side(s)
      const y = eyeY+.015*d+(closed ? -.017 : .078)*sqrt(1-abs(d)**1.62)
      return [x,y,Math.max(lid(x,y).z+.008,sculpt(x,y,closed)+.004)]
    },t => [.002+.012*sin(PI*t*.84)*sqrt(t),.007]))
    brows.push(stroke((t,key) => {
      const x = s*(.112+.414*t)
      const y = .209+.057*sin(t*PI)-.015*t*t+(key === 'browInnerUp' ? .105*(1-t) : 0)
      return [x,y,sculpt(x,y)+.009]
    },t => [.003+.057*(1-t)*sin(PI*t)**.44,.004+.011*sin(PI*t)]))
  }
  part(w,'Eyelashes',ink,lashes,blink)
  part(w,'Brows',ink,brows,['browInnerUp'])
}

function mouth(w,material) {
  // The lips, teeth and mouth lining share the same curved seam. Its opening
  // expands from the center, leaving both corners attached to the cheeks.
  function point(u,v,key,area) {
    const d = 2*u-1, h = (1-d*d)**.72
    const direction = key === smile[0] ? -1 : key === smile[1] ? 1 : 0
    const grin = direction ? smooth(-1,1,d*direction) : 0
    const open = key === jaw ? 1 : 0
    const x = d*.229+.049*direction*grin
    const y = -.492+.035*d*d+(.018+.028*d*d)*grin
    const gap = h*(.011+.144*open+.036*grin)
    const z = sculpt(.229*d,-.492+.035*d*d)+.008*grin
    if (area === 'inside') return [x,y+.006*h-(1-v)*gap,z+.007-.044*h*(1-v)*open]
    if (area === 'teeth') return [x,y+.006*h-h*(.001+.038*open+.028*grin)*(1-v),z+.009]
    const upper = area === 'upper'
    const size = upper ? .035+.014*bell((abs(d)-.29)/.22,0) : .057
    const offset = (upper ? 1 : -1)*size*h*v
    const roll = .011+.014*h+.016*h*sin(PI*v)-.044*v*v
    return [x,y+.006*h+offset-(upper ? 0 : gap),z+roll-(upper ? 0 : .044*open*h)]
  }
  const band = (name,paint,flip = false,rows = 8) =>
    grid(40,rows,(u,v,key) => point(u,v,key,name),paint,{flip})
  part(w,'Lips and teeth',material,[
    band('inside',(_u,v) => blend([100,32,40],[43,15,27],v),false,3),
    band('teeth',u => blend([255,246,214],[121,49,41],smooth(.48,.97,abs(2*u-1))),false,2),
    band('upper',(_u,v) => blend([121,34,41],[186,67,65],v)),
    band('lower',(_u,v) => blend([206,88,84],[166,52,55],v),true),
  ],[...smile,jaw])
}

function hair(w,material) {
  const auburn = (u,v) => blend([36,19,32],[114,45,34],
    clamp(.23+.53*v+.09*cos(tau*u)+.09*sin(11*tau*u)))
  const pieces = [grid(96,36,(u,v) => {
    const t = tau*(u-.5), c = cos(t)
    const b = mix(-.026+.63*c+.065*sin(3*t),PI/2,v)
    const edge = smooth(.068,0,v), back = smooth(.13,-1,c)
    const r = cos(b)*(1-(.24+.411*back)*edge)*(1+.024*sin(15*t+3*v)+.009*sin(25*t-4*v))
    return [.875*r*sin(t),1.136*sin(b)+.086*edge*back,-.115+.94*r*c]
  },auburn,{wrap:true,top:true})]
  const lock = (a,b,c,d,width,thickness) => {
    const curve = t => a.map((x,i) => x*(1-t)**3+3*b[i]*t*(1-t)**2+3*c[i]*t*t*(1-t)+d[i]*t**3)
    pieces.push(stroke(curve,t => {
      const r = .024+.976*sin(PI*t)**.66
      return [width*r,thickness*r]
    },(u,t) => auburn(u,.32+.61*sin(PI*t)),36,16))
  }
  // An off-center part splits the fringe into a long wave and a short sweep.
  lock([.49,.72,.3],[.08,1.37,.38],[-.84,1.09,.22],[-.716,.09,-.284],.189,.173)
  lock([.48,.744,.32],[.045,1.16,.761],[-.762,.667,.59],[-.766,.054,-.02],.189,.169)
  lock([.467,.74,.375],[.267,.973,.817],[-.374,.466,.838],[-.754,.244,.248],.132,.128)
  lock([.409,.71,.402],[.237,.891,.766],[-.062,.423,.851],[-.579,.36,.484],.083,.076)
  lock([.432,.753,.322],[.612,.836,.343],[.89,.409,.241],[.741,-.031,-.084],.134,.136)
  lock([.427,.728,.356],[.492,.608,.621],[.761,.446,.379],[.729,.017,.155],.111,.126)
  for (const s of sides)
    lock([.7*s,.47,.164],[.772*s,.44,.238],[.765*s,.02,.24],[.712*s,-.156,.233],.059,.064)
  part(w,'Swept hair',material,pieces)
}

function bust(w,skin,knit,gold) {
  const flesh = [], jewels = []
  for (const s of sides) {
    flesh.push(sphere([s*.75,-.088,.002],[.142,.232,.117],(u,v) => {
      const r = hypot(1.59*sin(PI*(v-.5)),1.57*cos(tau*u)*sin(PI*v))
      return blend([119,52,43],[192,112,83],smooth(.26,1.05,r))
    },([x,y,z]) => [x+s*(.22*y-.076*bell(y/.131,z/.067)),y,z+.28*s*x-.058*bell(x/.076,y/.133)],28,20))
    jewels.push(sphere([s*.746,-.265,.082],[.042,.042,.032],null,undefined,16,12))
    jewels.push(grid(10,36,(u,v) => {
      const r = .087+.014*cos(u*tau), a = tau*v
      return [s*.746+r*sin(a),-.355+.107/.087*r*cos(a),.068+.015*sin(u*tau)]
    },null,{wrap:true}))
  }
  flesh.push(grid(52,12,(u,v) => {
    const a = tau*u, r = .321+.086*(1-v)**3+.06*v*v
    return [r*sin(a),-1.305+.823*v,-.084+r*cos(a)]
  },(_u,v) => blend([174,88,57],[95,42,37],smooth(.34,.7,v)),{wrap:true}))
  part(w,'Ears and neck',skin,flesh)
  part(w,'Gold hoops',gold,jewels)
  const wool = (u,v) => blend([10,42,59],[36,123,128],.25+.54*v+.116*cos(56*tau*u))
  const rings = [
    [0,-1.51],[.88,-1.51],[.939,-1.464],[.882,-1.404],[.641,-1.31],
    [.494,-1.218],[.463,-1.181],[.473,-1.148],[.47,-1.04],[.435,-1.008],[.341,-1.016],
  ]
  part(w,'Ribbed collar',knit,[grid(224,rings.length-1,(u,v) => {
    const [r,y] = rings[Math.round(v*(rings.length-1))]
    const a = tau*u, size = r+.005*cos(56*a)*smooth(.12,.25,v)
    return [size*sin(a),y-.055-.043*cos(a)*v,-.066+size*cos(a)*mix(.63,.98,smooth(.13,.5,v))]
  },wool,{wrap:true,bottom:true})])
}

function animate(w) {
  function samples(values,limits) {
    const id = w.accessor(new Float32Array(values),'SCALAR',limits)
    delete w.json.bufferViews[w.json.accessors[id].bufferView].target
    return id
  }
  // One short seamless take, with independent eyelid and cheek timing.
  const beats = [
    // Time, gaze, blink, brow, left smile, right smile, open jaw
    [0,0,0,0,0,0,0], [.35,0,0,0,0,0,0], [.48,.87,0,.2,0,0,0],
    [.93,.87,0,.52,.18,.1,0], [1.035,.64,1,.6,.35,.23,0],
    [1.16,0,0,.56,.52,.4,.16], [1.69,0,0,.18,1,.92,.6],
    [2.28,0,0,.06,1,1,.39], [2.61,0,0,.24,.8,1,.12],
    [2.84,-.63,0,.32,.72,.95,.1], [3.36,-.63,0,.14,.53,.74,0],
    [3.45,-.27,1,.11,.44,.61,0], [3.61,0,0,.08,.28,.47,0], [4.1,0,0,0,0,0,0],
  ]
  const times = Float32Array.from(beats,b => b[0])
  const input = samples(times,{min:[0],max:[times.at(-1)]})
  const clip = {name:'A passing smile',channels:[],samplers:[]}
  const keys = beats.map(([,gaze,lid,brow,left,right,open]) => ({
    eyeLookLeft:clamp(gaze),eyeLookRight:clamp(-gaze),eyeBlinkLeft:lid,eyeBlinkRight:lid,
    browInnerUp:brow,mouthSmileLeft:left,mouthSmileRight:right,jawOpen:open,
  }))
  for (const node of w.json.nodes[0].children) {
    const names = w.json.meshes[w.json.nodes[node].mesh].extras?.targetNames
    if (!names) continue
    const output = samples(keys.flatMap(row => names.map(name => row[name] ?? 0)))
    const sampler = clip.samplers.push({input,output})-1
    clip.channels.push({sampler,target:{node,path:'weights'}})
  }
  w.json.animations = [clip]
}

export function expressionStudy() {
  const w = new Writer()
  w.json.asset.extras = {
    license:'Apache-2.0',
    licenseText:readFileSync(new URL('../LICENSE',import.meta.url),'utf8').replaceAll('\r\n','\n'),
  }
  w.json.nodes = [{name:'Expression study',children:[]}]
  w.json.meshes = []
  w.json.materials = []
  function material(name,roughnessFactor,texture,color = [255,255,255],metallicFactor = 0,alpha = 1) {
    const baseColorFactor = [...color.map(n => linear(n/255)),alpha]
    const pbrMetallicRoughness = {baseColorFactor,roughnessFactor,metallicFactor}
    if (texture) {
      const [width,height,paint] = texture
      const pixels = png(width,height,(x,y) => paint((x+.5)/width,1-(y+.5)/height),3)
      pbrMetallicRoughness.baseColorTexture = {index:w.texture(pixels)}
    }
    const alphaMode = alpha === 1 ? 'OPAQUE' : 'BLEND'
    return w.json.materials.push({name,pbrMetallicRoughness,alphaMode})-1
  }
  const face = material('Freckles',1,[1024,512,complexion])
  const index = w.texture(png(512,256,(x,y) => skinFinish((x+.5)/512,1-(y+.5)/256),3))
  w.json.materials[face].pbrMetallicRoughness.metallicRoughnessTexture = {index}
  w.json.materials[face].occlusionTexture = {index,strength:.52}
  part(w,'Face',face,[grid(176,128,cranium,uv,{wrap:true,bottom:true,top:true})],[...blink,...smile,jaw])
  eyes(w,material('Jade iris',.55,[512,256,iris]),material('Clear cornea',.045,null,undefined,0,.064))
  features(w,material('Umber',.68,null,[54,25,34]))
  mouth(w,material('Rose',.52))
  hair(w,material('Chestnut',.57))
  bust(w,material('Skin',.79),material('Wool',.88),material('Gold',.29,null,[255,190,84],.78))
  animate(w)
  return w.finish()
}
