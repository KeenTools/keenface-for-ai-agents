// SPDX-License-Identifier: Apache-2.0
import {
  DepthTexture, LessEqualCompare, LinearFilter, Mesh, NearestFilter, OrthographicCamera, PlaneGeometry, Scene,
  ShaderMaterial, WebGLRenderTarget, type WebGLRenderer,
} from 'three'
import { withBakeState } from './pbr/bakeRendererState'
import { Resources, available } from './resources'

export function shadowTarget(size:number, hardware=true) {
  const depth = new DepthTexture(size,size)
  depth.compareFunction = hardware ? LessEqualCompare : null
  depth.minFilter = depth.magFilter = hardware ? LinearFilter : NearestFilter
  return new WebGLRenderTarget(size,size,{depthTexture:depth})
}

// Some drivers report a complete framebuffer but return zero from every
// hardware depth comparison. Draw a plane at depth .5 and compare on both
// sides of it. On failure test raw depth with the same comparison used by
// Three's BasicShadowMap. A device can support one path but not the other.
export function depthComparison(renderer:WebGLRenderer, hardware=true) {
  const resources = new Resources()
  const gl = renderer.getContext()
  try {
    return withBakeState(renderer,() => {
      const target = resources.own(shadowTarget(4,hardware))
      const readout = resources.own(new WebGLRenderTarget(1,1,{depthBuffer:false}))
      if (!available(renderer,target) || !available(renderer,readout)) return false
      const geometry = resources.own(new PlaneGeometry(2,2))
      const vertexShader = 'void main() { gl_Position = vec4(position.xy,0.,1.); }'
      const write = resources.own(new ShaderMaterial({
        vertexShader, fragmentShader:'void main() { gl_FragColor = vec4(1.); }',
      }))
      const read = resources.own(new ShaderMaterial({
        vertexShader, depthTest:false, depthWrite:false,
        uniforms:{depthSample:{value:target.depthTexture}},
        fragmentShader:hardware ? `
          uniform highp sampler2DShadow depthSample;
          void main() {
            float lit = texture(depthSample,vec3(.5,.5,.25));
            float dark = texture(depthSample,vec3(.5,.5,.75));
            gl_FragColor = vec4(lit,dark,1.,1.);
          }` : `
          uniform highp sampler2D depthSample;
          void main() {
            float z = textureLod(depthSample,vec2(.5,.5),0.).r;
            gl_FragColor = vec4(step(.25,z),step(.75,z),1.,1.);
          }`,
      }))
      const quad = new Mesh(geometry,write)
      quad.frustumCulled = false
      const camera = new OrthographicCamera(-1,1,1,-1,0,2)
      const scene = new Scene()
      scene.add(quad)
      renderer.setRenderTarget(target)
      renderer.clear()
      renderer.render(scene,camera)
      quad.material = read
      renderer.setRenderTarget(readout)
      renderer.render(scene,camera)
      const pixel = new Uint8Array(4)
      renderer.readRenderTargetPixels(readout,0,0,1,1,pixel)
      return gl.getError() === gl.NO_ERROR && pixel[0] > 250 && pixel[1] < 5 && pixel[2] > 250
    })
  } catch { return false }
  finally {
    resources.dispose()
    for (let i=0; i<8 && gl.getError() !== gl.NO_ERROR; i++) { /* Clear errors from the optional probe. */ }
  }
}

// Firefox on Android can report only a generic renderer. Do not equate
// privacy masking with low performance. In auto mode, time a small offscreen
// pass after shader compilation. Two slow completions out of three indicate
// that even a fraction of a portrait would consume half a 60 Hz frame budget.
export function slowLighting(renderer: WebGLRenderer) {
  const resources = new Resources()
  try {
    return withBakeState(renderer,() => {
      const target = resources.own(new WebGLRenderTarget(256,256,{depthBuffer:false}))
      if (!available(renderer,target)) return false
      const geometry = resources.own(new PlaneGeometry(2,2))
      const material = resources.own(new ShaderMaterial({
        depthTest:false,
        vertexShader:'void main(){ gl_Position=vec4(position.xy,0.,1.); }',
        fragmentShader:`
          void main(){
            vec4 value=gl_FragCoord.xyyx*.01;
            for(int i=0;i<96;i++) value=fract(value*value.wxyz+vec4(.45,.32,.49,.79));
            gl_FragColor=value;
          }`,
      }))
      const quad = new Mesh(geometry,material)
      quad.frustumCulled = false
      const camera = new OrthographicCamera(-1,1,1,-1,0,2)
      const scene = new Scene()
      scene.add(quad)
      const pixel = new Uint8Array(4)
      renderer.setRenderTarget(target)
      let slow = 0
      for (let i=0; i<4; i++) {
        const start = performance.now()
        renderer.render(scene,camera)
        renderer.readRenderTargetPixels(target,0,0,1,1,pixel)
        if (i && performance.now()-start >= 8) slow++
      }
      return slow >= 2 && renderer.getContext().getError()===0
    })
  } catch { return false }
  finally { resources.dispose() }
}
