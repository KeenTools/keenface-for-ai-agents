// SPDX-License-Identifier: Apache-2.0
import * as vec3 from 'gl-matrix/vec3'
import {
  DepthTexture, DoubleSide, Matrix4, Mesh, MeshMatcapMaterial, WebGLRenderTarget,
  type Material, type PerspectiveCamera, type Scene, type Texture, type WebGLRenderer,
} from 'three'
import { available, checkGPU, type Resources } from './resources'
import type { Rig } from './animation'
import type { Draw } from './scene'
import { withBakeState } from './pbr/bakeRendererState'
import { bakeClayMatcap, createClayMatcapMaterial, createClayStudio } from './pbr/clayMatcap'
import { ClayOcclusion } from './pbr/clayOcclusion'
import { normalScale, solid, type Slots } from './surface'
import contact from './contact.glsl'

function source(layers:Draw[]) {
  if (!layers.length || layers.length>24 ||
      layers.some(d=>d.material.alpha!=='OPAQUE' || !d.mesh.attributes[1]) ||
      layers.reduce((n,d)=>n+Math.max(d.mesh.count,d.mesh.triangles),0)>=160000) return 'depth'
  const a=vec3.create(), b=vec3.create(), c=vec3.create()
  let area = 0
  for (const layer of layers) {
    const {indices,points,triangles,mode,attributes} = layer.mesh
    const normals = attributes[1]!
    const vertex = (p:vec3,k:number) => {
      const i = 3*(indices ? indices[k] : k)
      vec3.set(p,points[i],points[i+1],points[i+2])
      vec3.transformMat4(p,p,layer.model)
      return i
    }
    // a holds the geometric normal. Compare in fitted space, including
    // nonuniform and reflected instances. Skip smoothly curved surfaces.
    const flat = (i:number, twice:number) => {
      vec3.set(b,normals[i],normals[i+1],normals[i+2])
      vec3.transformMat3(b,b,layer.normal)
      return Math.abs(vec3.dot(a,b)) > .999*twice*vec3.length(b)
    }
    for (let i=0;i<triangles;i++) {
      const k = mode===4 ? 3*i : i
      const x = vertex(a,mode===6 ? 0 : k), y = vertex(b,k+1), z = vertex(c,k+2)
      const longest = Math.max(vec3.squaredDistance(a,b),vec3.squaredDistance(b,c),vec3.squaredDistance(c,a))
      // The longest scene dimension is 2. Test edges over 1/16 of it,
      // length/altitude over 16 and total area over 1% of its square.
      if (longest<=1/64) continue
      vec3.subtract(b,b,a)
      vec3.subtract(c,c,a)
      const twice = vec3.length(vec3.cross(a,b,c))
      if (longest<=16*twice || !twice || !flat(x,twice) || !flat(y,twice) || !flat(z,twice)) continue
      area += twice
      if (area>.08) return 'sparse'
    }
  }
  return 'vertices'
}

type Layer = Draw & { object:Mesh; slots:Slots; raw:Material; depth:()=>Material }

// Static surfaces can share a one-time per-vertex bake. Widely spaced
// triangles and changing poses need contact rebuilt from the current depth.
export function studio(renderer:WebGLRenderer, world:Scene, camera:PerspectiveCamera,
    layers:Layer[], capable:boolean, pool:Resources, animated:boolean, scene:import('./scene').Scene) {
  const gl = renderer.getContext() as WebGL2RenderingContext
  const open = new Map<Mesh,Texture>()
  let texture:Texture | null = null
  let target:WebGLRenderTarget | undefined
  const uniforms = {
    projection:{value:new Matrix4()}, screenDepth:{value:null as DepthTexture | null}, depthAO:{value:0},
  }
  if (capable) {
    try {
      const dome = createClayStudio(renderer)
      try { texture = pool.own(bakeClayMatcap(renderer,dome)) }
      finally { dome.dispose() }
      checkGPU(gl)
    } catch { texture = null }
  }
  let kind = animated ? 'depth' : undefined
  function bakeRestPose() {
    const bake = new ClayOcclusion(layers.map(p => p.object))
    try {
      bake.bakeNeutral(renderer)
      checkGPU(gl)
      bake.openness.forEach((value,i) => open.set(layers[i].object,pool.own(value.clone())))
    } catch { open.clear(); kind = 'depth' }
    finally { bake.dispose() }
  }
  function makeMaterial(layer:Layer,screen:boolean,detail:((strength:number)=>void)[]) {
    const {object,raw,slots}=layer
    const mat = texture
      ? createClayMatcapMaterial(texture,raw,screen ? null : open.get(object) ?? null)
      : new MeshMatcapMaterial({side:DoubleSide,color:0xdfdfdf,normalMap:slots[1]?.[1] ?? null})
    const material = pool.own(solid(raw,mat,slots[0]?.[1] ?? null))
    if (mat.normalMap) {
      // The raw material may already have the host's normal strength applied
      // when the user enters Clay. Use the original glTF scale exactly once.
      const base = normalScale(layer,scene,layer.material.surface[2])
      detail.push(strength=>mat.normalScale.copy(base).multiplyScalar(strength))
    }
    if (screen) {
      const compile = material.onBeforeCompile, key = material.customProgramCacheKey()
      material.customProgramCacheKey = () => key + '-contact'
      material.onBeforeCompile = function(shader,renderer) {
        compile.call(material,shader,renderer)
        Object.assign(shader.uniforms,uniforms)
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>','#include <common>\n'+contact+'\n')
          .replace('#include <opaque_fragment>', 'outgoingLight *= 1. - .82 * cavity(normal,-vViewPosition);\n#include <opaque_fragment>')
      }
    }
    return material
  }
  function variant(screen:boolean) {
    const detail:((strength:number)=>void)[] = []
    const materials = new Map<Mesh,Material>()
    for (const layer of layers) materials.set(layer.object,makeMaterial(layer,screen,detail))
    return {materials,detail}
  }
  // A file can have dozens of shape keys and still display a static head.
  // Bake only in the original pose. A live edit needs fresh depth, and a
  // reset can reuse the original bake without repeating the lighting passes.
  let baked:ReturnType<typeof variant> | undefined, live:typeof baked
  let active:ReturnType<typeof variant>
  let revision = 0, deformed = false
  let failed = false
  function prepare(strength:number,rig:Rig,explode:number) {
    if (kind !== 'depth' && revision !== rig.revision) {
      revision = rig.revision
      deformed = false
      for (const {weights,initial} of rig.entries.values()) {
        if (weights.some((value,i)=>value!==initial[i])) { deformed = true; break }
      }
    }
    // The draw buffers contain the current pose. Classifying a flattened
    // expression on first entry would permanently change the rest shading.
    const rest = kind !== 'depth' && !deformed && !explode && layers.every(p=>p.object.visible)
    if (rest && !kind) {
      kind = source(layers)
      // Sparse surfaces use the depth texture even without a float matcap.
      if (kind === 'vertices') {
        if (texture) bakeRestPose()
        else kind = 'depth'
      }
    }
    const screen = !rest || !open.size
    active = screen ? (live ??= variant(true)) : (baked ??= variant(false))
    for (const update of active.detail) update(strength)
    if (!screen || failed) return
    const width = gl.drawingBufferWidth, height = gl.drawingBufferHeight
    const resized = !target || width !== target.width || height !== target.height
    target ??= pool.own(new WebGLRenderTarget(width,height,{depthTexture:new DepthTexture(width,height)}))
    target.setSize(width,height)
    try {
      if (resized && !available(renderer,target)) throw new Error()
      const before = camera.layers.mask
      try {
        camera.layers.set(5)
        for (const part of layers) {
          if (part.material.alpha === 'BLEND') continue
          part.object.layers.enable(5)
          part.object.material = part.depth()
        }
        withBakeState(renderer,() => {
          renderer.setRenderTarget(target!)
          renderer.clear()
          renderer.render(world,camera)
        })
      } finally {
        camera.layers.mask = before
        for (const {object} of layers) object.layers.disable(5)
      }
      if (resized) checkGPU(gl)
      uniforms.projection.value.copy(camera.projectionMatrix)
      uniforms.screenDepth.value = target.depthTexture
      uniforms.depthAO.value = rest && kind === 'sparse' ? 2 : 1
    } catch {
      target.dispose()
      for (let i=0; i<8 && gl.getError()!==gl.NO_ERROR; i++) { /* drain secondary errors */ }
      uniforms.depthAO.value = 0
      uniforms.screenDepth.value = null
      failed = true
    }
  }
  return {get materials() { return active.materials },prepare}
}
