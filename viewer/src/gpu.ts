// SPDX-License-Identifier: Apache-2.0
import {
  AmbientLight, BasicShadowMap, Mesh, MeshDepthMaterial, MeshMatcapMaterial, MeshPhysicalMaterial, PerspectiveCamera, RedFormat, Scene as World,
  NeutralToneMapping, SpotLight, type BufferGeometry, type Material, type WebGLRenderer, WebGLRenderTarget,
} from 'three'
import { studio } from './clay'
import { shadowTarget } from './depth-check'
import { environment } from './environment'
import { channels, type Channel } from './api'
import { animation, label } from './animation'
import type { Inspection, InspectionPatch, Lighting, MaterialSettings, Mode, Part, UVLayout } from './api'
import { inspectSurface } from './diagnostics'
import type { Geometry } from './geometry'
import { check, get, type Parsed } from './gltf'
import type { Decoder } from './images'
import { instances } from './instances'
import { fields, lights } from './lighting'
import { buildObject, followEyes } from './objects'
import { canScatter, NEW_SKIN_SCATTER, SkinScatter } from './pbr/skinScatter'
import { collectSpotSpread, createSpotSpreadUniform } from './pbr/spotSize'
import type { Display, Pose } from './port'
import { swatch } from './previews'
import { available, checkGPU, type Resources } from './resources'
import type { Scene } from './scene'
import { depth, strokes } from './strokes'
import { grading, original, portrait, tuning } from './surface'
import { uploadTextures } from './textures'

const initial = { explode:0, turntable:0, weights:false, skeleton:false, checker:false, wireOverlay:false }
export const noInspection: Inspection = Object.freeze({...initial,hasSkeleton:false,hasWeights:false})

export async function upload(renderer:WebGLRenderer, pool:Resources, file:Parsed, scene:Scene,
    signal:AbortSignal, decoder:Decoder, maxSize:number, mobile:boolean, canShadow:boolean, compatibility:boolean) {
  const {slots:loaded, textures, pixels, uploadedPixels, uploadedTextures, textureBytes} = await uploadTextures(renderer,pool,file,scene,signal,decoder,maxSize)
  signal.throwIfAborted()
  const gl = renderer.getContext() as WebGL2RenderingContext
  const world = new World(), camera = new PerspectiveCamera()
  camera.matrixAutoUpdate = false
  world.add(camera)
  const rig = animation(scene,pool)
  world.add(rig.root)
  if (rig.helper) world.add(rig.helper.layer)
  const spot = createSpotSpreadUniform()
  const grade = grading()
  const shared = new Map<Geometry,BufferGeometry>()
  const stageScale = scene.profile === 'portrait' && Math.max(...scene.size) >= 2.5 &&
    Math.max(...scene.size) <= 4.5 ? Math.max(...scene.size)/2 : 1.75
  const lampSet = [0,1,2].map(() => {
    const lamp = new SpotLight()
    lamp.decay = 1.25
    lamp.penumbra = .2
    lamp.angle = Math.PI/3
    lamp.shadow.mapSize.setScalar(mobile ? 512 : 1024)
    lamp.shadow.bias = -.00012
    lamp.shadow.normalBias = scene.profile === 'portrait' ? .0075/stageScale : .002
    camera.add(lamp,lamp.target)
    return pool.own(lamp)
  })
  const ambient = new AmbientLight()
  camera.add(ambient)
  let glass: WebGLRenderTarget | undefined
  let scattering: SkinScatter | undefined
  let face: Mesh | undefined
  let lines: ReturnType<typeof strokes> | undefined
  let clay:ReturnType<typeof studio> | undefined
  const capable = !compatibility && canScatter(renderer)
  if (scene.triangles && !compatibility && !capable)
    scene.warnings.push('Floating-point render targets are unavailable. Skin diffusion and studio reflections are disabled.')
  const studioLighting = environment(world,pool,scene.size[1]*scene.scale,capable)
  const descriptions: Part[] = []
  const parts = scene.draws.map((draw,index) => {
    const {mesh, definition, material:m} = draw
    const node = get(file.json.nodes,draw.node)
    const source = get(file.json.meshes,node.mesh!)
    const description = definition.material === undefined ? undefined : get(file.json.materials,definition.material)
    const uvSets = [0,1].filter(i => mesh.attributes[3+i])
    descriptions.push(Object.freeze({
      name:label(node.name,label(source.name,label(description?.name,'Part ' + (index+1)))),
      material:label(description?.name,'') || undefined, visible:true, vertices:mesh.count,
      triangles:mesh.triangles, uvSets:Object.freeze(uvSets),
    }))
    const slots = m.slots.map(slot => slot ? loaded.get(slot)! : null)
    const raw = original(scene,draw,slots,pool,compatibility)
    const binding = buildObject(scene,draw,index,rig,raw,pool,shared)
    const {object} = binding
    world.add(object)
    // The refraction pass belongs to this scene and its camera. Three.js
    // drops its weak reference on replacement without disposing the target.
    object.onBeforeRender = renderer => {
      if (glass) return
      const target = renderer.getRenderTarget()
      if (target && target.samples >= 4 && !target.resolveDepthBuffer && target.texture.generateMipmaps)
        glass = pool.own(target)
    }
    const standard = object instanceof Mesh ? portrait(draw,raw,object,spot,pool) : raw
    // Points and lines keep their own display transform in Clay.
    if (!mesh.triangles) standard.toneMapped = false
    object.castShadow = !!mesh.triangles && m.alpha !== 'BLEND'
    object.receiveShadow = !!mesh.triangles
    // A cached depth program can otherwise retain a disposed model's map
    // across a textured-to-untextured replacement.
    if (object.castShadow) object.customDepthMaterial = pool.own(new MeshDepthMaterial())
    object.renderOrder = draw.surface === 'cornea' ? 2 : 0
    if (!scattering && draw.surface === 'skin' && object instanceof Mesh && standard instanceof MeshPhysicalMaterial) {
      face = object
      scattering = pool.own(new SkinScatter(standard,object,{...NEW_SKIN_SCATTER,scatter:capable},spot))
    }
    grade.apply(standard,m.unlit,standard === raw && (draw.specularRed || slots[3]?.[1].format === RedFormat))
    let basicClay:MeshMatcapMaterial | undefined
    let hidden:Material | undefined, inspect: ReturnType<typeof inspectSurface> | undefined
    const mask = () => hidden ??= depth({...draw,...binding,slots},pool)
    function material(mode:Mode, view:Inspection):Material {
      if (mode === 'wireframe') return mask()
      if (view.checker || view.weights || (mode !== 'textured' && mode !== 'solid')) {
        inspect ??= inspectSurface(draw,scene,slots,!!binding.skin,pool)
        return inspect(view.weights ? 'weights' : view.checker ? 'checker' : mode as Parameters<typeof inspect>[0])
      }
      if (mode === 'textured' || !mesh.triangles) return standard
      if (compatibility) return basicClay ??= pool.own(new MeshMatcapMaterial({side:raw.side,color:0xdfdfdf}))
      return clay?.materials.get(object as Mesh) ?? raw
    }
    return {...draw,...binding,slots,raw,depth:mask,select:material,tune:tuning(standard,draw.surface)}
  })
  followEyes(parts,rig,scene.reader)
  const multiDraw = parts.length>=8 && scene.profile==='object' && renderer.capabilities.maxVertexTextures>=2 &&
    renderer.extensions.has('WEBGL_multi_draw')
  const batch = instances(world,parts,pool,multiDraw ? (mobile ? 8 : 16)*1024**2 : 0)
  const opaque = parts.filter(p => p.material.alpha !== 'BLEND')
  const blend = parts.filter(p => p.material.alpha === 'BLEND')
  let inspection = Object.freeze({...initial,hasSkeleton:!!rig.helper,hasWeights:parts.some(p => p.skin)})
  let wireFailed = false, wireUploaded = false
  function prepareWire() {
    check(!wireFailed,'memory')
    lines ??= strokes(scene,parts,pool,compatibility)
  }
  function setInspection(patch:InspectionPatch) {
    try { fields(patch,initial,'settings') } catch { check(false,'inspection') }
    const next = {...inspection,...patch}
    check(Number.isFinite(next.explode) && next.explode >= 0 && next.explode <= 1 &&
      Number.isFinite(next.turntable) && Math.abs(next.turntable) <= 360 &&
      [next.weights,next.skeleton,next.checker,next.wireOverlay].every(v => typeof v === 'boolean') &&
      (!next.skeleton || next.hasSkeleton) && (!next.weights || next.hasWeights) &&
      (!next.checker || descriptions.some(p => p.uvSets.length)) &&
      (!next.wireOverlay || scene.modes.includes('wireframe')), 'inspection')
    if (patch.checker) next.weights = false
    if (patch.weights) next.checker = false
    if (next.wireOverlay) prepareWire()
    inspection = Object.freeze(next)
  }
  function setPartVisible(index:number,visible:boolean) {
    check(Number.isInteger(index) && parts[index] && typeof visible === 'boolean','inspection')
    if (descriptions[index].visible !== visible)
      descriptions[index] = Object.freeze({...descriptions[index],visible})
  }
  const uvGroups = new Map<string,number>()
  function getUV(index:number, uvSet:number, preview=false, channel?:Channel): UVLayout | null {
    if (!Number.isInteger(index) || !parts[index] || !descriptions[index].uvSets.includes(uvSet)) return null
    const {object,mesh,slots} = parts[index]
    const uv = mesh.attributes[3+uvSet]!.slice()
    const maps = channels.filter(([name,,slot]) => name !== 'normal' && slots[slot]?.[1].channel === uvSet &&
      (name !== 'metallic' || parts[index].material.surface[0] > 0))
    const map = channel === undefined ? maps[0] : maps.find(([key]) => key === channel)
    const layout: UVLayout = {uv,channels:Object.freeze(maps.map(([key]) => key))}
    const ix = object.geometry.getIndex()
    if (mesh.triangles && ix) layout.indices = new Uint32Array(ix.array)
    if (map) {
      const [name,,slot,component] = map
      // Separate glTF images can share a GPU allocation. Conversely one image
      // can use several texture objects. Match the authored image and placement.
      const {source,matrix} = parts[index].material.slots[slot]!
      const key = source + '/' + matrix.join('/')
      if (!uvGroups.has(key)) uvGroups.set(key,uvGroups.size)
      const [a,b,,c,d,,e,f] = matrix
      if (a!==1 || b || c || d!==1 || e || f) layout.transform=Object.freeze([a,b,c,d,e,f] as const)
      if (preview) {
        const part = name === 'specular' && parts[index].specularRed ? 'R' : component
        layout.preview = swatch(gl,new Map(),slots[slot]!,part,512)
      }
      return {...layout,textureGroup:uvGroups.get(key)!}
    }
    return layout
  }
  function shadows(light:SpotLight) {
    if (light.shadow.map) return
    const size = light.shadow.mapSize.x
    const target = shadowTarget(size,renderer.shadowMap.type!==BasicShadowMap)
    if (available(renderer,target)) light.shadow.map = target
    else {
      target.dispose()
      canShadow = false
    }
  }
  function stage(lighting:Lighting, pose:Pose, active:boolean, power:number) {
    const offset = pose.offset ?? [0,0,pose.distance]
    const lamps = lights(lighting)
    for (let i=0; i<lampSet.length; i++) {
      const lamp = lampSet[i], {color,position,spread,shadow} = lamps[i]
      lamp.target.position.set(-offset[0],-offset[1],-offset[2])
      lamp.position.fromArray(position).divideScalar(stageScale).add(lamp.target.position)
      lamp.color.fromArray(color)
      lamp.intensity = power / stageScale**lamp.decay
      lamp.userData.size = Math.atan(spread)*360/Math.PI
      const distance = lamp.position.distanceTo(lamp.target.position)
      lamp.shadow.camera.near = Math.max(.02,distance-2)
      lamp.shadow.camera.far = distance+2
      lamp.shadow.camera.updateProjectionMatrix()
      lamp.shadow.focus = Math.min(1,Math.asin(Math.min(1,1.8/distance))/lamp.angle)
      lamp.shadow.intensity = shadow
      lamp.shadow.radius = Math.max(.5,lamp.userData.size*.3*lamp.shadow.mapSize.x/2048)
      lamp.castShadow = active && power > 0 && shadow > 0 && color.some(c => c > 0)
      if (canShadow && lamp.castShadow) shadows(lamp)
    }
    if (!canShadow) for (const lamp of lampSet) lamp.castShadow = false
    ambient.intensity = Math.PI * lighting.ambient * power
    collectSpotSpread(world,camera,spot.value)
  }
  let appearance:MaterialSettings | undefined
  function draw(mode:Mode,pose:Pose,lighting:Lighting,display:Display,reduced:boolean) {
    if (display.material && appearance !== display.material) {
      appearance = display.material
      for (const part of parts) part.tune?.(appearance)
      scattering?.update({scatter:capable && appearance.scatterMix>0,
        radius:appearance.scatterRadius,mix:appearance.scatterMix})
    }
    camera.matrix.fromArray(pose.view).invert()
    camera.matrixWorldNeedsUpdate = true
    camera.projectionMatrix.fromArray(pose.projection)
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert()
    camera.updateMatrixWorld(true)
    const material = mode === 'textured' && !inspection.checker && !inspection.weights
    const wire = mode === 'wireframe'
    const values = grade.values
    values.grade.value = display.grade ?? [0,0,0,0]
    grade.setTable(display.table)
    values.domainMin.value = display.min ?? [0,0,0]
    values.domainMax.value = display.max ?? [1,1,1]
    values.kfExposure.value = 2 ** lighting.exposure
    rig.root.updateMatrixWorld()
    rig.helper?.update(inspection.skeleton,rig.revision)
    const reflectFloor = studioLighting(material ? display.studio : undefined, !pose.overlay)
    stage(lighting,pose,material,display.studio?.power ?? 1)
    for (let i=0; i<parts.length; i++) {
      const part = parts[i]
      part.object.visible = descriptions[i].visible &&
        (part.surface !== 'cornea' || material || mode.startsWith('clearcoat'))
      if (!part.object.visible) continue
      part.sync(inspection.explode)
    }
    batch(material && !inspection.wireOverlay,rig.revision,inspection.explode)
    if (!compatibility && mode === 'solid' && !inspection.checker && !inspection.weights && scene.triangles) {
      clay ??= studio(renderer,world,camera,parts.flatMap(part =>
        part.object instanceof Mesh && part.surface !== 'cornea' ? [{...part,object:part.object}] : []),
        capable,pool,rig.clips.length>0 || parts.some(p=>!!p.skin),scene)
      clay.prepare(display.material?.normalStrength ?? 1,rig,inspection.explode)
    }
    for (const part of parts) if (part.object.visible) part.object.material = part.select(mode,inspection)
    reflectFloor?.(renderer,camera,mobile)
    if (material && scattering && face?.visible) {
      scattering.setAllowed(!reduced)
      scattering.prepare(renderer,world,camera)
    }
    // Clay is lit in linear space. Apply the same neutral highlight roll-off
    // as the portrait material, without grading texture diagnostics or wires.
    const tone = renderer.toneMapping
    if (mode === 'solid' && !inspection.checker && !inspection.weights && !compatibility)
      renderer.toneMapping = NeutralToneMapping
    try { renderer.render(world,camera) }
    finally { renderer.toneMapping = tone }
    if (wire || inspection.wireOverlay) {
      prepareWire()
      lines!.update(camera,pose,display,gl.drawingBufferWidth,gl.drawingBufferHeight,rig.revision)
      renderer.autoClear = false
      try {
        renderer.render(lines!.layer,camera)
        if (!wireUploaded) checkGPU(gl)
        wireUploaded = true
      } catch {
        wireFailed = true
        // Discard any secondary errors left by the aborted allocation.
        for (let i=0; i<8 && gl.getError() !== gl.NO_ERROR; i++) { /* drain */ }
        if (inspection.wireOverlay) setInspection({wireOverlay:false})
        check(false,'memory')
      } finally { renderer.autoClear = true }
    }
    return pose.bounds
  }
  checkGPU(gl)
  return {
    pool, rig, opaque, blend, pixels, textures, uploadedPixels, uploadedTextures, textureBytes, draw, prepareWire, getUV, setInspection, setPartVisible,
    snapshot() {
      const {hasSkeleton,hasWeights,...view} = inspection
      return {pose:rig.snapshot(),visible:descriptions.map(d => d.visible),view}
    },
    get inspection() { return inspection },
    get parts() { return Object.freeze(descriptions.slice()) },
    get wire() { return lines?.report ?? null },
    dispose() { world.clear(); pool.dispose() },
  }
}

export type GPUScene = Awaited<ReturnType<typeof upload>>
