// SPDX-License-Identifier: Apache-2.0
import {
  Mesh, NearestFilter, OrthographicCamera, PlaneGeometry, RedFormat, Scene,
  ShaderMaterial, Texture, WebGLRenderTarget, type WebGLRenderer,
} from 'three'
import { get, viewBytes, type Parsed } from './gltf'
import { available, Resources } from './resources'
import { withBakeState } from './pbr/bakeRendererState'

// Look for exact duplicate image payloads (common for pairs of eyes).
// The small sampled key is only a filter. Always check every byte before
// sharing. A key collision merely replaces one candidate for the next image.
export function identicalImages(file:Parsed) {
  const candidates = new Map<string,{index:number; bytes:Uint8Array}>()
  return (index:number) => {
    const {bufferView,mimeType} = get(file.json.images,index)
    const bytes = viewBytes(file,bufferView)
    let key = mimeType + '/' + bytes.length + '/'
    for (let i=0; i<32; i++) key += String.fromCharCode(bytes[Math.floor(i*bytes.length/32)])
    const previous = candidates.get(key)
    if (previous) {
      let i = 0
      while (i < bytes.length && previous.bytes[i] === bytes[i]) i++
      if (i === bytes.length) return previous.index
    }
    candidates.set(key,{index,bytes})
    return index
  }
}

// Include mip levels down to one texel. This estimates retained model maps,
// excluding driver padding, temporary upload surfaces, geometry and shadows.
export function mipPixels(w:number,h:number) {
  let total = 0
  for (;;) {
    total += w*h
    if (w === 1 && h === 1) return total
    w = Math.max(1,w>>1)
    h = Math.max(1,h>>1)
  }
}

// Keep a single shader for each upload batch. Read unmodified data texels
// on the GPU so transparent pixels never pass through a 2D canvas.
export function scalarMaps() {
  const resources = new Resources()
  const program = resources.own(new ShaderMaterial({
    depthTest:false, depthWrite:false,
    uniforms:{source:{value:null}, component:{value:0}},
    vertexShader:'void main() { gl_Position = vec4(position.xy,0.,1.); }',
    fragmentShader:`
      uniform sampler2D source;
      uniform int component;
      void main() {
        vec4 rgba = texelFetch(source,ivec2(gl_FragCoord.xy),0);
        gl_FragColor = vec4(rgba[component],0.,0.,1.);
      }`,
  }))
  const quad = new Mesh(resources.own(new PlaneGeometry(2,2)),program)
  quad.frustumCulled = false
  const scene = new Scene()
  scene.add(quad)
  const camera = new OrthographicCamera(-1,1,1,-1,0,2)

  function convert(renderer:WebGLRenderer, source:Texture, output:Texture, w:number,h:number,component:number) {
    const gl = renderer.getContext()
    const target = new WebGLRenderTarget(w,h,{
      format:RedFormat,depthBuffer:false,generateMipmaps:true,anisotropy:output.anisotropy,
      magFilter:output.magFilter,minFilter:output.minFilter,wrapS:output.wrapS,wrapT:output.wrapT,
    })
    let keep = false
    try {
      if (!available(renderer,target)) return
      source.flipY = false
      source.generateMipmaps = false
      source.minFilter = source.magFilter = NearestFilter
      source.needsUpdate = true
      program.uniforms.source.value = source
      program.uniforms.component.value = component
      withBakeState(renderer,() => {
        renderer.setRenderTarget(target)
        renderer.render(scene,camera)
      })
      if (gl.getError() !== gl.NO_ERROR) return
      target.texture.channel = output.channel
      target.texture.matrixAutoUpdate = false
      target.texture.matrix.copy(output.matrix)
      keep = true
      return target
    } catch { return }
    finally {
      program.uniforms.source.value = null
      source.dispose()
      if (!keep) {
        target.dispose()
        for (let i=0; i<8 && gl.getError() !== gl.NO_ERROR; i++) { /* Fall back to the full map. */ }
      }
    }
  }
  return {convert,dispose:()=>resources.dispose()}
}
