// SPDX-License-Identifier: Apache-2.0
import {
  BufferAttribute, BufferGeometry, Color, DetachedBindMode, Line, LineLoop, LineSegments,
  Matrix3, Matrix4, Mesh, Points, SkinnedMesh, Vector3, type Material, type Skeleton,
} from 'three'
import { check, get } from './gltf'
import { influences, skinGeometry, type Geometry } from './geometry'
import { poseFrame } from './pose-frame'
import { addRanges, morphRanges, safeWeights } from './morph-ranges'
import type { Rig } from './animation'
import { fitEyeMotion } from './pbr/eyeMotion'
import type { Resources } from './resources'
import type { Draw, Scene } from './scene'

function triangles(data: Geometry) {
  if (data.mode < 5) return data.indices
  const indices = new Uint32Array(data.triangles * 3)
  const vertex = (i: number) => data.indices ? data.indices[i] : i
  for (let i=0; i<data.triangles; i++) {
    const reverse = data.mode === 5 && i%2
    indices[3*i] = vertex(data.mode === 6 ? 0 : reverse ? i+1 : i)
    indices[3*i+1] = vertex(reverse ? i : i+1)
    indices[3*i+2] = vertex(i+2)
  }
  return indices
}

const attrs = ['position','normal','tangent','uv','uv1','color']
const semantics = ['POSITION','NORMAL','TANGENT'] as const
type Weights = ReturnType<typeof influences>

function weightColors(sets: Weights, count: number) {
  const values = new Float32Array(count * 3)
  const palette: Color[] = []
  for (let i = 0; i < count; i++) {
    let r = 0, g = 0, b = 0, total = 0
    // Blend in linear RGB across all sets. Repeated joint IDs contribute
    // their combined weight, independent of how the exporter split them.
    for (const {joints, weights} of sets) for (let k=i*4; k<i*4+4; k++) {
      const weight = weights[k]
      if (weight <= 0) continue
      const joint = joints[k]
      const color = palette[joint] ??= new Color().setHSL((joint * .618 + .54) % 1, .9, .57)
      r += weight * color.r
      g += weight * color.g
      b += weight * color.b
      total += weight
    }
    if (total > 0) {
      values[3*i] = r / total
      values[3*i+1] = g / total
      values[3*i+2] = b / total
    } else {
      values.fill(.34, 3*i, 3*i+3)
    }
  }
  return new BufferAttribute(values, 3)
}

// Read only the active scene. Keep a single set of vertex buffers even for
// many expressions. Inactive channels cost no work on a camera-only frame.
function deformation(scene: Scene, draw: Draw, rig: Rig, buffer: BufferGeometry, skin?: Skeleton) {
  const { reader } = scene, { mesh, definition } = draw
  const { count } = mesh
  const { weights } = rig.entries.get(draw.node)!
  const targets = definition.targets ?? []
  check(targets.length === weights.length)
  const sets = skin ? influences(reader, definition, count) : []
  const cpu = !!skin && (sets.length > 1 || !mesh.triangles)
  if (skin) {
    buffer.setAttribute('jointColor', weightColors(sets, count))
    if (!cpu) {
      buffer.setAttribute('skinIndex',new BufferAttribute(sets[0].joints, 4))
      buffer.setAttribute('skinWeight',new BufferAttribute(sets[0].weights, 4))
    }
  }
  // Exporters often reference the same zero accessor for dozens of inactive
  // targets. Validate it once per vertex count and skip it on every pose.
  const empty = new Set<number>()
  function readDelta(id:number|undefined) {
    if (id===undefined || empty.has(id)) return
    const data = reader.read(id,3,count)
    for (let i=0;i<data.length;i++) if (data[i]) return data
    empty.add(id)
  }
  const sources = semantics.map((key,i) => {
    if (!mesh.attributes[i] || (!skin && !targets.length)) return
    const base = reader.read(definition.attributes[key],mesh.sizes[i],count)
    const changes = targets.map(t => readDelta(t[key]))
    const stride=mesh.sizes[i]
    const ranges=stride===3 ? morphRanges(base,changes) : undefined
    return { base, changes, stride, ranges, output:mesh.attributes[i]!, attribute:buffer.getAttribute(attrs[i]) }
  })
  const palette = cpu ? skin!.bones.map(() => new Matrix4()) : []
  const inverse = new Matrix4().fromArray(scene.fit)
  if (cpu && draw.mirrored) inverse.elements[0] *= -1
  inverse.invert()
  const [positions,normals,tangents] = sources
  const frame = targets.length && mesh.triangles && normals
    ? poseFrame(mesh,buffer.getIndex()?.array,reader,draw.material.slots[1]?.uv ?? 0) : undefined
  let reference:Float32Array|undefined
  let previous: number[] | undefined
  function apply() {
    const before = previous
    if (!cpu && before && before.length === weights.length && weights.every((value,i) => value === before[i])) return
    const sparse=(positions?.ranges || normals?.ranges) && safeWeights(weights)
    for (const source of sources) {
      if (!source) continue
      const {output,base,changes,stride,attribute} = source
      output.set(base)
      for (let i=0; i<weights.length; i++) {
        const delta = changes[i], weight = weights[i]
        if (!weight || !delta) continue
        const range=sparse && source.ranges?.[i]
        if (range) addRanges(output,delta,weight,range)
        else if (stride === 3) {
          for (let j=0; j<delta.length; j++) output[j] += weight*delta[j]
        } else for (let j=0; j<count; j++) {
          for (let k=0; k<3; k++) output[j*stride+k] += weight*delta[j*3+k]
        }
      }
      attribute.needsUpdate = true
    }
    if (frame && positions && normals) {
      let missingNormals=false, missingTangents=false, mixed=false
      for (let i=0; i<weights.length; i++) {
        if (!weights[i] || !positions.changes[i]) continue
        if (!normals.changes[i]) missingNormals=true
        else mixed=true
        if (tangents && !tangents.changes[i]) missingTangents=true
      }
      if (missingNormals) {
        if (mixed) {
          // Use the surface with the authored targets already applied as
          // the reference for the remaining position-only displacements.
          if (!reference) {
            reader.reserve(positions.base.length)
            reference = new Float32Array(positions.base.length)
          }
          reference.set(positions.base)
          for (let i=0; i<weights.length; i++) {
            const delta=positions.changes[i], weight=weights[i]
            if (!weight || !delta || !normals.changes[i]) continue
            const range=sparse && positions.ranges?.[i]
            if (range) addRanges(reference,delta,weight,range)
            else for (let j=0; j<delta.length; j++) reference[j]+=weight*delta[j]
          }
        }
        frame.normals(mixed ? reference! : positions.base,normals.base)
      }
      if (missingTangents) frame.tangents()
    }
    if (cpu) {
      const transforms = palette.map((matrix,i) =>
        matrix.multiplyMatrices(inverse, skin!.bones[i].matrixWorld).multiply(skin!.boneInverses[i]).elements)
      skinGeometry(sets,transforms,mesh.points,mesh.attributes[1],mesh.attributes[2])
    }
    if (!mesh.attributes[1] && mesh.triangles) buffer.computeVertexNormals()
    previous = weights.slice()
  }
  return { apply, gpu: !!skin && !cpu, positions:sources[0], normals:sources[1], tangents:sources[2],
    refresh() {
      // Eye following can install new arrays after the original scan.
      for (const source of sources) if (source) source.ranges=undefined
      previous=undefined
      apply()
    } }
}

export function buildObject(scene: Scene, draw: Draw, index: number, rig: Rig, material: Material,
    pool: Resources, shared: Map<Geometry, BufferGeometry>) {
  const { node, mesh } = draw
  const { node:parent } = rig.entries.get(node)!
  const skinID = get(scene.reader.file.json.nodes, node).skin
  const skin = skinID === undefined ? undefined : rig.skeleton(skinID)
  const dynamic = !!skin || !!draw.definition.targets?.length
  let buffer = dynamic ? undefined : shared.get(mesh)
  if (!buffer) {
    buffer = pool.own(new BufferGeometry())
    mesh.attributes.forEach((data,i) => {
      if (data) buffer!.setAttribute(attrs[i],new BufferAttribute(data,mesh.sizes[i]))
    })
    const ix = triangles(mesh)
    if (ix) buffer.setIndex(new BufferAttribute(ix, 1))
    if (mesh.triangles && !mesh.attributes[1]) buffer.computeVertexNormals()
    if (!dynamic) shared.set(mesh, buffer)
  }
  const deform = dynamic ? deformation(scene,draw,rig,buffer,skin) : undefined
  const base = new Matrix4().fromArray(draw.model)
  const local = parent.matrixWorld.clone().invert().multiply(base)
  const object = deform?.gpu ? new SkinnedMesh(buffer, material) :
    mesh.mode === 0 ? new Points(buffer, material) : mesh.mode === 1 ? new LineSegments(buffer, material) :
    mesh.mode === 2 ? new LineLoop(buffer, material) : mesh.mode === 3 ? new Line(buffer, material) :
    new Mesh(buffer, material)
  if (skin && draw.mirrored) base.elements[0] *= -1
  if (object instanceof SkinnedMesh) {
    // A glTF skin is already in joint world space. Keep the fitted root outside
    // the bind transform so each part can also be inspected in isolation.
    object.bindMode = DetachedBindMode
    object.bind(skin!, new Matrix4())
    object.normalizeSkinWeights()
    // Preserve the fitted bind transform when the host changes the offset.
    object.updateMatrixWorld = function(force) {
      Mesh.prototype.updateMatrixWorld.call(this,force)
      this.bindMatrixInverse.copy(base).invert()
    }
  }
  object.matrixAutoUpdate = false
  object.frustumCulled = false
  const direction = rig.offset(draw.center,index)
  let revision = -1
  function sync(explode: number) {
    const changed = revision !== rig.revision
    if (changed) {
      deform?.apply()
      revision = rig.revision
    }
    if (skin) object.matrix.copy(base)
    else object.matrix.multiplyMatrices(parent.matrixWorld,local)
    object.matrix.elements[12] += direction.x * explode
    object.matrix.elements[13] += direction.y * explode
    object.matrix.elements[14] += direction.z * explode
    object.matrixWorldNeedsUpdate = true
    return changed
  }
  sync(0)
  return {object, sync, deform, skin}
}

type Part = Draw & ReturnType<typeof buildObject>

function corresponding(a:Geometry, b:Geometry) {
  function equal(left?:ArrayLike<number>,right?:ArrayLike<number>) {
    if (!left || !right || left.length !== right.length) return false
    for (let i=0;i<left.length;i++) if (left[i]!==right[i]) return false
    return true
  }
  // An equal vertex count alone says nothing about correspondence. Require
  // both the same triangle stream and matching authored texture coordinates.
  return a.mode===b.mode && a.count===b.count && equal(a.indices,b.indices) &&
    equal(a.attributes[3],b.attributes[3])
}

// Empty shell targets occur on portrait exports that animate only the inner
// eye. Preserve every authored delta. Rebuild only matching eye-look slots in
// memory, leaving shared GLB accessors and the source geometry untouched.
export function followEyes(parts:Part[], rig:Rig, reader:Scene['reader']) {
  const eyes = parts.filter(p=>p.surface==='eye')
  const point = new Vector3(), moved = new Vector3()
  for (const shell of parts) {
    if (shell.surface!=='cornea' || !shell.deform?.positions) continue
    const output = shell.deform.positions
    const center = new Vector3().fromArray(shell.center)
    let eye:Part|undefined, distance=Infinity
    for (const part of eyes) {
      if (part.skin !== shell.skin) continue
      const d = center.distanceToSquared(point.fromArray(part.center))
      if (d<distance) { eye=part; distance=d }
    }
    const input = eye?.deform?.positions
    if (!eye || !input || input.base.length < 9) continue
    const toShell = new Matrix4().fromArray(shell.model)
    const fromEye = new Matrix4().fromArray(eye.model)
    if (!toShell.determinant() || !fromEye.determinant()) continue
    const sameSpace = toShell.equals(fromEye)
    toShell.invert().multiply(fromEye)
    const linear = new Matrix3().setFromMatrix4(toShell)
    const toEye = toShell.clone().invert()
    const match = corresponding(eye.mesh,shell.mesh)
    const {names} = rig.entries.get(shell.node)!
    const eyeNames = rig.entries.get(eye.node)!.names
    let changed = false
    for (let i=0;i<names.length;i++) {
      if (!/^eyeLook/i.test(names[i]) || output.changes[i]) continue
      const slot = shell.node===eye.node ? i : eyeNames.indexOf(names[i])
      const delta = input.changes[slot]
      if (!delta) continue
      if (shell.node !== eye.node) rig.followWeight(eye.node,slot,shell.node,i)
      changed = true
      const motion = toShell.clone().multiply(fitEyeMotion(input.base,delta)).multiply(toEye)
      if (match && sameSpace) output.changes[i] = delta
      else {
        reader.reserve(output.base.length)
        const change = new Float32Array(output.base.length)
        for (let j=0;j<change.length;j+=3) {
          if (match) moved.fromArray(delta,j).applyMatrix3(linear)
          else {
            point.fromArray(output.base,j)
            moved.copy(point).applyMatrix4(motion).sub(point)
          }
          moved.toArray(change,j)
        }
        output.changes[i] = change
      }
      // Normals turn in the inverse-transpose frame. Tangent handedness is
      // stored separately in the untouched fourth component of the base.
      const normalMatrix = new Matrix3().getNormalMatrix(motion)
      for (const source of [shell.deform.normals,shell.deform.tangents]) {
        if (!source || source.changes[i]) continue
        reader.reserve(output.base.length)
        const change = new Float32Array(output.base.length)
        for (let j=0;j<shell.mesh.count;j++) {
          point.fromArray(source.base,j*source.stride)
          if (source===shell.deform.normals) moved.copy(point).applyMatrix3(normalMatrix).normalize()
          else moved.copy(point).transformDirection(motion)
          moved.sub(point).toArray(change,j*3)
        }
        source.changes[i] = change
      }
    }
    if (changed) shell.deform.refresh()
  }
}
