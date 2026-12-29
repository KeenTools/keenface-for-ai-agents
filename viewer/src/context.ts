// SPDX-License-Identifier: Apache-2.0
import { WebGLRenderer } from 'three'

// In r188 the four placeholder textures and three scratch framebuffers in
// WebGLState / WebGLRenderer live for the lifetime of the WebGL context.
// Hosts can reuse their canvas after destroy(). Record just those synchronous
// allocations on this instance and restore the exact original descriptors
// before returning control to the host. Never modify a shared prototype.
export function createEngine(canvas:HTMLCanvasElement, gl:WebGL2RenderingContext, alpha=true) {
  const textures = new Set<WebGLTexture>(), buffers = new Set<WebGLFramebuffer>()
  const ownTexture = Object.getOwnPropertyDescriptor(gl,'createTexture')
  const ownBuffer = Object.getOwnPropertyDescriptor(gl,'createFramebuffer')
  const createTexture = gl.createTexture.bind(gl), createBuffer = gl.createFramebuffer.bind(gl)
  function release() {
    if (!gl.isContextLost()) {
      for (const texture of textures) gl.deleteTexture(texture)
      for (const buffer of buffers) gl.deleteFramebuffer(buffer)
    }
    textures.clear()
    buffers.clear()
  }
  const track = Object.isExtensible(gl) && (!ownTexture || ownTexture.configurable) && (!ownBuffer || ownBuffer.configurable)
  try {
    if (track) {
      Object.defineProperty(gl,'createTexture',{configurable:true,value() {
        const texture = createTexture()
        if (texture) textures.add(texture)
        return texture
      }})
      Object.defineProperty(gl,'createFramebuffer',{configurable:true,value() {
        const buffer = createBuffer()
        if (buffer) buffers.add(buffer)
        return buffer
      }})
    }
    const engine = new WebGLRenderer({canvas,context:gl,alpha,antialias:gl.getContextAttributes()?.antialias ?? false})
    const dispose = engine.dispose.bind(engine)
    engine.dispose = () => {
      try {
        dispose()
        // r188 clears its material properties before disposing the PMREM
        // environment generator. Its convolution programs can outlive
        // renderer.dispose() when the host reuses the context.
        if (!gl.isContextLost()) for (const program of engine.info.programs ?? []) {
          if (program.program) program.destroy()
        }
      } finally { release() }
    }
    return engine
  } catch (error) {
    release()
    throw error
  } finally {
    if (track) {
      if (ownTexture) Object.defineProperty(gl,'createTexture',ownTexture)
      else Reflect.deleteProperty(gl,'createTexture')
      if (ownBuffer) Object.defineProperty(gl,'createFramebuffer',ownBuffer)
      else Reflect.deleteProperty(gl,'createFramebuffer')
    }
  }
}
