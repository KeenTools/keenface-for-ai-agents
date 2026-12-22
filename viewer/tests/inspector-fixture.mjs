// SPDX-License-Identifier: Apache-2.0
import { panel } from './fixture.mjs'

// The file uses nonzero initial weights so a reset to all zeroes would fail.
export function animated() {
  return panel({maps:false,edit(j,p,w) {
    const delta = index => {
      const values = new Float32Array(12)
      values[index] = .25
      return {POSITION:w.accessor(values,'VEC3',{min:[0,0,0],max:[.25,0,0]})}
    }
    const samples = (values,extra) => {
      const id = w.accessor(new Float32Array(values),'SCALAR',extra)
      delete j.bufferViews[j.accessors[id].bufferView].target
      return id
    }
    p.targets = [delta(0),delta(3),delta(6)]
    j.meshes[0].weights = [.125,0,0]
    j.meshes[0].extras = {targetNames:['eyeBlinkLeft','mouthSmileLeft','<img src=x>']}
    const input = samples([0,2],{min:[0],max:[2]})
    j.animations = ['Blink','Smile'].map((name,i)=>({
      name,
      samplers:[{input,output:samples(i?[0,0,0,0,1,0]:[0,0,0,1,0,0]),interpolation:'LINEAR'}],
      channels:[{sampler:0,target:{node:0,path:'weights'}}],
    }))
  }})
}
