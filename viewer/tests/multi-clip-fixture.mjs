// SPDX-License-Identifier: Apache-2.0
import { panel } from './fixture.mjs'

// Two adjacent links, one independent part, and a full take that claims
// every node. The same mesh has different initial weights on each link.
export const takes = [
  ['All joints',4,[0],[1],[2]],
  ['Arm',1,[0]],
  ['Arm alternative',2,[0,'rotation']],
  ['Wrist',3,[1]],
  ['Hand',2,[1],[2]],
  ['Pedal',2,[2]],
]

export function clips(definitions=takes) {
  return panel({maps:false,edit(j,p,w) {
    p.targets=[{ POSITION:w.accessor(new Float32Array([0,0,0, 0,0,0, 0,.3,0, 0,.3,0]),'VEC3',
      {min:[0,0,0],max:[0,.3,0]}) }]
    j.meshes[0].extras={targetNames:['eyeLookUpLeft']}
    j.nodes=[
      {mesh:0,weights:[.125],children:[1]},
      {mesh:0,weights:[.25],translation:[2.5,0,0]},
      {mesh:0,weights:[.375],translation:[-2.5,0,0]},
    ]
    j.scenes[0].nodes.push(2)
    const data=(values,type='SCALAR',range={})=>{
      const id=w.accessor(new Float32Array(values),type,range)
      delete j.bufferViews[j.accessors[id].bufferView].target
      return id
    }
    j.animations=definitions.map(([name,duration,...tracks])=>{
      const input=data(duration?[0,duration]:[0],'SCALAR',{min:[0],max:[duration]})
      const channels=[],samplers=[]
      for (const [node,path='translation',end=1] of tracks) {
        const x=j.nodes[node].translation?.[0]??0
        const [type,start,finish]=path==='weights'?['SCALAR',[0],[end]]:
          path==='rotation'?['VEC4',[0,0,0,1],[0,0,1,0]]:['VEC3',[x,0,0],[x,end,0]]
        const output=data(duration?[...start,...finish]:finish,type)
        const sampler=samplers.push({input,output})-1
        channels.push({sampler,target:{node,path}})
      }
      return {name,channels,samplers}
    })
  }})
}
