// SPDX-License-Identifier: Apache-2.0
import { BatchedMesh, InstancedMesh, Mesh, type BufferAttribute, type BufferGeometry, type Matrix4, type Scene } from 'three'
import type { buildObject } from './objects'
import type { Resources } from './resources'
import type { Draw } from './scene'

// Three's instance normal transform assumes orthogonal axes and a positive
// determinant. Nested non-uniform scales can introduce shear during a clip.
function supported(matrix: Matrix4) {
  const m = matrix.elements
  for (const [a,b] of axes) {
    const dot = m[a]*m[b]+m[a+1]*m[b+1]+m[a+2]*m[b+2]
    const x = m[a]**2+m[a+1]**2+m[a+2]**2
    const y = m[b]**2+m[b+1]**2+m[b+2]**2
    if (dot*dot > 1e-12*x*y) return false
  }
  return matrix.determinant() > 0
}
const axes = [[0,4],[4,8],[8,0]]

type Part = Draw & ReturnType<typeof buildObject>
type Member = {object:Mesh, mesh:Draw['mesh']}
const fields = [['position',0],['normal',1],['uv',3]] as const

// Batch only distinct rigid triangle primitives with the same authored
// material and the same three float attributes. The ordinary surface shader
// changes Three's fragment stage only. Other passes use the original meshes.
function distinct(world:Scene, parts:Part[], groups:Map<BufferGeometry,Mesh[]>, pool:Resources, budget:number) {
  const layouts=[new Map<Draw['material'],Member[]>(),new Map<Draw['material'],Member[]>()]
  for (const {object,deform,surface,material,mesh} of parts) {
    if (deform || surface!=='surface' || material.alpha!=='OPAQUE' || mesh.mode!==4 ||
        !(object instanceof Mesh) || groups.get(object.geometry)?.length!==1 || !supported(object.matrix)) continue
    const [,normal,tangent,uv,uv1,color]=mesh.attributes
    if (!normal || !uv || tangent || uv1 || color) continue
    const layout=layouts[mesh.indices?1:0]
    let members=layout.get(material)
    if (!members) layout.set(material,members=[])
    members.push({object,mesh})
  }
  const result:{batch:BatchedMesh,members:Member[]}[]=[]
  const candidates=layouts.flatMap(layout=>Array.from(layout.values())).sort((a,b)=>b.length-a.length)
  for (const members of candidates) {
    if (members.length<8) break
    const vertices=members.reduce((n,p)=>n+p.mesh.count,0)
    const indices=members.reduce((n,p)=>n+(p.mesh.indices?.length??0),0)
    // Bound the combined buffer even when a later diagnostic or wire pass
    // needs every original GPU buffer too. Include the instance data textures.
    // Three rounds the matrix texture width up to a multiple of four.
    const count=members.length
    const matrixSide=4*Math.ceil(Math.sqrt(count*4)/4)
    const indirectSide=Math.ceil(Math.sqrt(count))
    // Include all five 32-bit command arrays allocated by BatchedMesh.
    const bytes=vertices*32+indices*(vertices>65535?4:2)+matrixSide**2*16+indirectSide**2*4+count*20
    if (bytes>budget) continue
    const first=members[0].object
    if (Array.isArray(first.material)) continue
    let batch:BatchedMesh|undefined
    try {
      batch=new BatchedMesh(members.length,vertices,indices,first.material)
      for (const {object} of members) batch.addInstance(batch.addGeometry(object.geometry))
    } catch (error) {
      batch?.dispose()
      if (error instanceof RangeError) continue
      throw error
    }
    budget-=bytes
    // The originals still need local index buffers for the UV and wire
    // tools, but can address the same immutable attribute storage as the batch.
    for (let i=0;i<members.length;i++) {
      const {object,mesh}=members[i]
      const {vertexStart,vertexCount}=batch.getGeometryRangeAt(i)
      for (const [name,slot] of fields) {
        const attribute=object.geometry.getAttribute(name) as BufferAttribute
        const combined=batch.geometry.getAttribute(name).array as Float32Array<ArrayBuffer>
        const view=combined.subarray(vertexStart*attribute.itemSize,(vertexStart+vertexCount)*attribute.itemSize)
        attribute.array=mesh.attributes[slot]=view
        if (slot===0) mesh.points=view
      }
    }
    // Keep BatchedMesh's own onBeforeRender and onBeforeShadow. Both build
    // the draw list, including any parts hidden since the previous frame.
    const prepare=batch.onBeforeRender
    batch.onBeforeRender=function(...args) {
      prepare.apply(this,args)
      first.onBeforeRender.apply(this,args)
    }
    batch.visible=batch.frustumCulled=batch.perObjectFrustumCulled=batch.sortObjects=false
    batch.castShadow=first.castShadow
    batch.receiveShadow=first.receiveShadow
    batch.customDepthMaterial=first.customDepthMaterial
    world.add(pool.own(batch))
    result.push({batch,members})
  }
  return result
}

// buildObject shares a buffer only between rigid copies of a single glTF
// primitive. They have the same material and can share shadow draws as well.
export function instances(world: Scene, parts: Part[], pool: Resources, multiDrawBytes=0) {
  const groups = new Map<BufferGeometry,Mesh[]>()
  for (const {object,deform,surface,material} of parts) {
    if (deform || surface !== 'surface' || material.alpha === 'BLEND' || !(object instanceof Mesh)) continue
    const list = groups.get(object.geometry)
    if (list) list.push(object)
    else groups.set(object.geometry,[object])
  }
  const batches: {batch: InstancedMesh, objects: Mesh[]}[] = []
  for (const [geometry,objects] of groups) {
    if (objects.length < 2) continue
    const first = objects[0]
    const batch = pool.own(new InstancedMesh(geometry,first.material,objects.length))
    batch.frustumCulled = false
    batch.castShadow = first.castShadow
    batch.receiveShadow = first.receiveShadow
    batch.customDepthMaterial = first.customDepthMaterial
    batch.onBeforeRender = first.onBeforeRender
    world.add(batch)
    batches.push({batch,objects})
  }
  const combined=multiDrawBytes ? distinct(world,parts,groups,pool,multiDrawBytes) : []
  let revision=-1, previousExplode=-1
  // The host restores each object's visibility before this pass.
  // Leave unsupported transforms, diagnostics and line layers on their own path.
  return (enabled:boolean, pose:number, explode:number) => {
    const changed=revision!==pose || previousExplode!==explode
    for (const {batch,members} of combined) {
      batch.visible=false
      if (!enabled) continue
      for (let i=0;i<members.length;i++) {
        const {object}=members[i]
        const visible=object.visible && supported(object.matrix)
        if (visible) {
          if (changed || !batch.getVisibleAt(i)) batch.setMatrixAt(i,object.matrix)
          object.visible=false
          batch.visible=true
        }
        batch.setVisibleAt(i,visible)
      }
    }
    if (enabled) { revision=pose; previousExplode=explode }
    for (const {batch,objects} of batches) {
      batch.visible = false
      if (!enabled) continue
      batch.count = 0
      for (const object of objects) {
        if (!object.visible || !supported(object.matrix)) continue
        batch.setMatrixAt(batch.count++,object.matrix)
        object.visible = false
      }
      if (batch.count) {
        batch.visible = true
        batch.instanceMatrix.needsUpdate = true
      }
    }
  }
}
