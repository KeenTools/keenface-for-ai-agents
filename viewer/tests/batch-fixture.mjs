// SPDX-License-Identifier: Apache-2.0
import { panel } from './fixture.mjs'

// Each tile has distinct geometry. Duplicating the material definitions
// gives a control scene with the same pixels and no multi-draw candidates.
export function tiles({count=12, separate=false, indexed=true, edit}={}) {
  return panel({edit(j,p,w) {
    j.materials[0].pbrMetallicRoughness.baseColorFactor=[1,1,1,1]
    j.meshes=[]
    j.nodes=[]
    j.scenes[0].nodes=[]
    for (let i=0;i<count;i++) {
      const primitive=structuredClone(p)
      const x=.68+.02*(i%5)
      const positions=[-x,-.8,0, x,-.8,0, x,.8,0]
      if (indexed) positions.push(-x,.8,0)
      else {
        delete primitive.indices
        primitive.attributes.NORMAL=w.accessor(new Float32Array([0,0,1, 0,0,1, 0,0,1]),'VEC3')
        primitive.attributes.TEXCOORD_0=w.accessor(new Float32Array([0,1, 1,1, 1,0]),'VEC2')
      }
      primitive.attributes.POSITION=w.accessor(new Float32Array(positions),'VEC3',{min:[-x,-.8,0],max:[x,.8,0]})
      if (separate && i) primitive.material=j.materials.push(structuredClone(j.materials[0]))-1
      j.meshes.push({primitives:[primitive]})
      j.nodes.push({mesh:i,translation:[2*(i%4)-3,2*Math.floor(i/4)-2,0],scale:[1,.92,1]})
      j.scenes[0].nodes.push(i)
    }
    const track=(data,type,attrs)=>{
      const id=w.accessor(new Float32Array(data),type,attrs)
      delete j.bufferViews[j.accessors[id].bufferView].target
      return id
    }
    const input=track([0,1],'SCALAR',{min:[0],max:[1]})
    j.animations=[{
      samplers:[
        {input,output:track([-3,-2,0, -2.95,-1.7,.6],'VEC3')},
        {input,output:track([0,0,0,1, 0,.6,0,.8],'VEC4')},
        {input,output:track([1,.92,1, -1,.92,1],'VEC3')},
      ],
      channels:['translation','rotation','scale'].map((path,node)=>({sampler:node,target:{node,path}})),
    }]
    edit?.(j,w)
  }})
}
