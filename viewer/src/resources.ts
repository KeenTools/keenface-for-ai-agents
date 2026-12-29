// SPDX-License-Identifier: Apache-2.0
import type { WebGLRenderer, WebGLRenderTarget } from 'three'
import { check } from './gltf'

// Separate lifetimes for an in-flight load, each mounted model and its renderer.
export class Resources {
  private readonly cleanup: (() => void)[] = []
  keep<T>(resource: T | null, release: (r: T) => void) {
    check(resource, 'memory')
    this.cleanup.push(() => release(resource))
    return resource
  }
  own<T extends {dispose():void}>(resource: T) {
    return this.keep(resource, value => value.dispose())
  }
  dispose() {
    while (this.cleanup.length) this.cleanup.pop()!()
  }
}

// Check optional targets before drawing into them. Some drivers advertise
// a texture format and still reject that attachment at the requested size.
export function available(renderer:WebGLRenderer, target:WebGLRenderTarget) {
  const previous = renderer.getRenderTarget()
  const gl = renderer.getContext() as WebGL2RenderingContext
  try {
    renderer.setRenderTarget(target)
    return gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE && gl.getError() === gl.NO_ERROR
  } catch { return false }
  finally {
    renderer.setRenderTarget(previous)
    for (let i=0; i<8 && gl.getError() !== gl.NO_ERROR; i++) { /* drain secondary errors */ }
  }
}

export function checkGPU(gl: WebGL2RenderingContext) {
  check(!gl.isContextLost(), 'lost')
  check(gl.getError() === gl.NO_ERROR, 'memory')
}
