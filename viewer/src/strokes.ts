// SPDX-License-Identifier: Apache-2.0
import {
  BufferAttribute, BufferGeometry, DoubleSide, GLSL3, InstancedBufferGeometry, InstancedInterleavedBuffer,
  InterleavedBufferAttribute, LineBasicMaterial, LineSegments, Matrix4, Mesh, MeshBasicMaterial,
  RawShaderMaterial, Scene as Layer, SkinnedMesh, SRGBColorSpace, Vector3, type Camera,
} from 'three'
import { limits, type WireReport } from './api'
import { featureColors } from './features'
import type { Geometry } from './geometry'
import type { buildObject } from './objects'
import type { Display, Pose } from './port'
import type { Resources } from './resources'
import type { Draw, Scene } from './scene'
import type { Slots } from './surface'
import { maxTopologyTriangles, wireTopology } from './topology'
import vertex from './stroke-vertex.glsl'
import fragment from './stroke-fragment.glsl'

type Part = Draw & ReturnType<typeof buildObject> & {slots:Slots}
type Style = { width:number; height:number; overlay:boolean; line:number; opacity:number; far:number; color:number[] }
const vertexShader = vertex.replace('#version 300 es','')
const fragmentShader = fragment.replace('#version 300 es','')

export function depth(part:Part, pool:Resources) {
  const { material:m, mesh } = part
  return pool.own(new MeshBasicMaterial({
    side:DoubleSide, colorWrite:false, polygonOffset:true, polygonOffsetFactor:.76, polygonOffsetUnits:2,
    color:0xffffff, opacity:m.base[3], vertexColors:!!mesh.attributes[5],
    map:m.alpha === 'MASK' ? part.slots[0]?.[1] ?? null : null, alphaTest:m.alpha === 'MASK' ? m.cutoff : 0,
  }))
}

// Overlay topology and feature classifications are independent of when in
// a clip the user first opens Wireframe. Only the drawn endpoints move.
function referenceMesh({mesh,deform}:Part):Geometry {
  if (!deform?.positions) return mesh
  const attributes=mesh.attributes.slice()
  const points=attributes[0]=deform.positions.base
  if (deform.normals) attributes[1]=deform.normals.base
  return {...mesh,attributes,points}
}

// Use the very same joint matrices that Three just uploaded for the depth
// pass. All GPU skins are bound with an identity bind matrix in buildObject.
// Avoid two object-space matrix transforms per influence per endpoint.
export function skinWire(object:SkinnedMesh, points:Float32Array, out:Float32Array) {
  const joints=object.geometry.getAttribute('skinIndex').array
  const weights=object.geometry.getAttribute('skinWeight').array
  const bones=object.skeleton.boneMatrices!, m=object.bindMatrixInverse.elements
  for (let i=0,k=0; i<points.length; i+=3,k+=4) {
    const x=points[i],y=points[i+1],z=points[i+2]
    let a=0,b=0,c=0
    for (let j=k; j<k+4; j++) {
      const w=weights[j]
      if (!w) continue
      const p=16*joints[j]
      a+=w*(x*bones[p]+y*bones[p+4]+z*bones[p+8]+bones[p+12])
      b+=w*(x*bones[p+1]+y*bones[p+5]+z*bones[p+9]+bones[p+13])
      c+=w*(x*bones[p+2]+y*bones[p+6]+z*bones[p+10]+bones[p+14])
    }
    out[i]=a*m[0]+b*m[4]+c*m[8]+m[12]
    out[i+1]=a*m[1]+b*m[5]+c*m[9]+m[13]
    out[i+2]=a*m[2]+b*m[6]+c*m[10]+m[14]
  }
}

function segments(layer:Layer, pool:Resources, part:Part, lines:Uint32Array, expand:boolean, eyes?:number[][]) {
  const {mesh,object,material:m} = part
  const skinned = object instanceof SkinnedMesh ? object : null
  const positions = skinned ? new Float32Array(mesh.points.length) : mesh.points
  let sync:(style:Style, camera:Camera, changed:boolean) => void
  let child:Mesh | LineSegments
  if (expand) {
    const geometry = pool.own(new InstancedBufferGeometry())
    const colors = eyes && featureColors(referenceMesh(part),lines,eyes)
    const raw = lines.length === mesh.triangles * 6 ? 16 : 0
    const values = new Float32Array(lines.length / 2 * 7)
    const streams = new InstancedInterleavedBuffer(values, 7)
    geometry.setAttribute('from', new InterleavedBufferAttribute(streams,3,0))
    geometry.setAttribute('to', new InterleavedBufferAttribute(streams,3,3))
    geometry.setAttribute('group', new InterleavedBufferAttribute(streams,1,6))
    geometry.instanceCount = lines.length / 2
    geometry.setIndex([0,1,2,2,1,3])
    const material = pool.own(new RawShaderMaterial({
      vertexShader, fragmentShader, glslVersion:GLSL3, side:DoubleSide, transparent:true,
      forceSinglePass:true, depthWrite:false,
      uniforms:{
        wireColor:{value:[0,0,0,0]}, mvp:{value:new Matrix4()}, iris:{value:part.surface==='eye'},
        screen:{value:[1,1]}, stroke:{value:[1,1,0,0]}, overlay:{value:false},
      },
    }))
    child = new Mesh(geometry,material)
    sync = ({width,height,overlay,opacity,line,far,color}, camera, changed) => {
      if (changed) {
        for (let i=0, at=0; i<lines.length; i+=2,at+=7) {
          const a = lines[i]*3, b = lines[i+1]*3
          for (let j=0; j<3; j++) {
            values[at+j] = positions[a+j]
            values[at+3+j] = positions[b+j]
          }
          values[at+6] = raw + (colors ? colors[lines[i]]*4 + colors[lines[i+1]] : 0)
        }
        streams.needsUpdate = true
      }
      const u = material.uniforms
      u.mvp.value.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse).multiply(object.matrixWorld)
      u.wireColor.value = color
      u.screen.value = [width,height]
      u.overlay.value = overlay
      const footprint = Math.max(.625,line), coverage = line/footprint
      const lift = Math.max(0,(opacity-.72)/.28)
      u.stroke.value = [footprint,coverage*(opacity-lift)/.72,coverage*lift,1-far]
    }
  } else {
    const geometry = pool.own(new BufferGeometry())
    const position = new BufferAttribute(positions,3)
    geometry.setAttribute('position',position)
    for (const name of ['uv','uv1','color']) {
      const attr = object.geometry.getAttribute(name)
      if (attr) geometry.setAttribute(name,new BufferAttribute(attr.array,attr.itemSize))
    }
    geometry.setIndex(new BufferAttribute(lines,1))
    const material = pool.own(new LineBasicMaterial({
      transparent:true, depthWrite:false, map:m.alpha==='OPAQUE' ? null : part.slots[0]?.[1] ?? null,
      alphaTest:m.alpha === 'MASK' ? m.cutoff : 0, vertexColors:!!mesh.attributes[5],
    }))
    material.onBeforeCompile = shader => {
      shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>',`
        #ifdef USE_MAP
          diffuseColor.a *= texture2D(map,vMapUv).a;
        #endif`)
        .replace('#include <color_fragment>',`
        #ifdef USE_COLOR_ALPHA
          diffuseColor.a *= vColor.a;
        #endif`)
        .replace('#include <alphatest_fragment>','')
        .replace('#include <opaque_fragment>',`
          #include <opaque_fragment>
          #ifdef USE_ALPHATEST
            if (diffuseColor.a < alphaTest*opacity) discard;
          #endif`)
    }
    child = new LineSegments(geometry,material)
    sync = ({overlay,line,opacity,color,far,height},camera,changed) => {
      if (changed) position.needsUpdate = true
      const gray = overlay ? .133 : .72
      const [r,g,b] = color[3] ? color : [gray,gray,gray]
      material.color.setRGB(r,g,b,SRGBColorSpace)
      // Native lines repeat every shared edge. Fade dense grids using the
      // number of lines per projected pixel so a distant mesh stays legible.
      const distance = Math.abs(positionAtCenter.fromArray(part.center).applyMatrix4(camera.matrixWorldInverse).z)
      const span = Math.max(.001,camera.projectionMatrix.elements[5]*height*.5*Math.max(...part.span))
      const density = lines.length*.5*distance/(span*Math.sqrt(2*mesh.triangles))
      const alpha = (line>1 ? 1-(1-opacity)**line : opacity*line) * (m.alpha==='BLEND' ? m.base[3] : 1)
      material.opacity = alpha/(1+3*far*(1-far)*Math.max(0,density-1))
      child.matrix.copy(object.matrixWorld)
      child.matrixWorldNeedsUpdate = true
    }
  }
  child.frustumCulled = child.matrixAutoUpdate = false
  layer.add(child)
  let last = -1
  const positionAtCenter = new Vector3()
  return (style:Style, camera:Camera, revision:number) => {
    child.visible = object.visible && style.opacity > 0
    if (!child.visible) return
    const changed = revision !== last
    if (changed && skinned) skinWire(skinned,mesh.points,positions)
    sync(style,camera,changed)
    last = revision
  }
}

export function strokes(scene:Scene, parts:Part[], pool:Resources, compatibility:boolean) {
  const layer = new Layer()
  const report = {inferred:0, provided:0, fallback:false}
  const cache = new Map<Geometry,Uint32Array>()
  const draw:ReturnType<typeof segments>[] = []
  // Software rasterizers can take seconds per frame expanding a portrait
  // into instanced quads. Keep the same edges and use native one-pixel lines.
  const expand = !compatibility && scene.triangles * 3 * 28 <= limits.wireBytes
  const eyes = parts.filter(p => p.surface === 'eye').map(p => new Vector3().fromArray(p.center))
  let budget = maxTopologyTriangles * 2
  for (const part of parts) {
    const {mesh,hint,surface,model} = part
    if (!mesh.triangles || surface === 'cornea') continue
    let lines = cache.get(mesh)
    if (!lines) {
      const pairs = scene.wireframe === 'triangles' ? 'triangles' : hint?.quadPairs
      const limited = mesh.triangles > budget || mesh.triangles > maxTopologyTriangles
      if (!limited && pairs !== 'triangles') budget -= mesh.triangles
      const result = wireTopology(referenceMesh(part),limited ? 'triangles' : pairs,surface !== 'surface')
      if (result.source === 'invalid' || limited && pairs !== 'triangles') report.fallback = true
      if (result.source === 'inferred' || result.source === 'provided') report[result.source] += result.pairs
      lines = result.lines
      cache.set(mesh,lines)
    }
    const inverse = new Matrix4().fromArray(model).invert()
    const anchors = surface === 'skin' ? eyes.map(v => v.clone().applyMatrix4(inverse).toArray()) : undefined
    draw.push(segments(layer,pool,part,lines,expand && part.material.alpha === 'OPAQUE',anchors))
  }
  return {
    layer, report:Object.freeze(report) as WireReport,
    update(camera:Camera,pose:Pose,{wire,settings}:Display,width:number,height:number,revision:number) {
      const {wireframeOpacity:base,wireframeWidth,wireframeAdaptive} = settings
      const zoom = wireframeAdaptive ? pose.relativeZoom : 1
      const far = Math.min(1,zoom), near = Math.max(0,1-1/zoom)
      const opacity = base*far*(1+(1-base)*near)
      const line = Math.min(4,wireframeWidth*Math.sqrt(far)*(1+.25*near))
      const style = {width,height,overlay:!!pose.overlay,opacity,line,far,color:wire ?? [0,0,0,0]}
      for (const update of draw) update(style,camera,revision)
    },
  }
}
