// SPDX-License-Identifier: Apache-2.0
import { constrainedDevice } from './device'
import { createEngine } from './context'
import { depthComparison, slowLighting } from './depth-check'
import { BasicShadowMap, PCFShadowMap, type WebGLRenderer, type Data3DTexture } from 'three'
import { check, limits, ViewerError, type Parsed } from './gltf'
import type { Lighting, Mode, RenderQuality } from './api'
import { upload, type GPUScene } from './gpu'
import { checkGPU, Resources } from './resources'
import { Decoder } from './images'
import { previews } from './previews'
import type { Display, Pose } from './port'
import type { Scene } from './scene'

export class Renderer {
  private readonly decoder:Decoder
  private readonly engine:WebGLRenderer
  private readonly gl:WebGL2RenderingContext
  private readonly maxSize:number
  private readonly mobile:boolean
  private shadows?:boolean
  private shaderError = false
  private width = 0
  private height = 0
  private probeLighting:boolean
  private simple:boolean
  get compatibility() { return this.simple }
  constructor(canvas:HTMLCanvasElement, imageConcurrency?:1|2, maxSize?:number, quality:RenderQuality='auto', antialias=true) {
    check(['auto','full','compatibility'].includes(quality),'input')
    this.decoder = new Decoder(imageConcurrency)
    this.mobile = constrainedDevice()
    check(maxSize === undefined || Number.isInteger(maxSize) && maxSize >= 1 && maxSize <= limits.dimension,'input')
    check(typeof antialias==='boolean','input')
    const gl = canvas.getContext('webgl2',{alpha:true,antialias,depth:true,preserveDrawingBuffer:false})
    check(gl,'gpu')
    check(!gl.isContextLost(),'lost')
    this.gl = gl
    // Android's software GLES translator can lose its context compiling
    // physical materials. Check only for that path, without keeping any
    // device identifiers. Real mobile GPUs still get the portrait stack.
    const automatic = quality==='auto' && /Android/i.test(navigator.userAgent)
    const debug = automatic && gl.getExtension('WEBGL_debug_renderer_info')
    const name = debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : ''
    this.simple = quality==='compatibility' || /SwiftShader|llvmpipe|Software Rasterizer/i.test(name)
    this.probeLighting = automatic && (!name || /Generic Renderer|^WebGL$|^Mozilla$/i.test(name))
    try {
      const renderer = this.engine = createEngine(canvas,gl)
      // Three normally only logs a failed link. Finish the render so Three
      // can release the shaders, then reject the frame without logging source.
      renderer.debug.onShaderError = () => { this.shaderError = true }
      renderer.shadowMap.enabled = true
      renderer.shadowMap.type = PCFShadowMap
      renderer.setClearColor(0x000000,0)
      renderer.transmissionResolutionScale = this.mobile ? .5 : 1
      this.maxSize = Math.min(renderer.capabilities.maxTextureSize,maxSize ?? (this.mobile ? 2048 : limits.dimension))
    } catch { throw new ViewerError('gpu') }
  }
  get constrained() { return this.mobile }
  prepareTable(texture:Data3DTexture) {
    try {
      this.engine.initTexture(texture)
      checkGPU(this.gl)
      check((this.engine.properties.get(texture) as {__webglTexture?:WebGLTexture}).__webglTexture,'memory')
    } catch (e) {
      texture.dispose()
      if (e instanceof ViewerError) throw e
      throw new ViewerError('memory')
    }
  }
  async prepare(file:Parsed, scene:Scene, signal:AbortSignal) {
    const pool = new Resources()
    const cancel = () => pool.dispose()
    signal.addEventListener('abort',cancel,{once:true})
    try {
      if (this.probeLighting) {
        this.probeLighting = false
        this.simple = slowLighting(this.engine)
      }
      if (this.compatibility) {
        scene.warnings.push('Compatibility mode uses simple lighting without shadows, skin diffusion or refraction.')
      } else if (scene.triangles) {
        if (this.shadows === undefined) {
          this.shadows = depthComparison(this.engine)
          if (!this.shadows && depthComparison(this.engine,false)) {
            this.engine.shadowMap.type = BasicShadowMap
            this.shadows = true
          }
        }
        if (!this.shadows) scene.warnings.push('Shadow comparison failed on this device. Rendering without shadows.')
        else if (this.engine.shadowMap.type === BasicShadowMap)
          scene.warnings.push('Filtered shadow comparison failed on this device. Using basic shadows.')
      }
      return await upload(this.engine,pool,file,scene,signal,this.decoder,this.maxSize,this.mobile,!!this.shadows,this.compatibility)
    } catch (e) {
      pool.dispose()
      throw e
    } finally { signal.removeEventListener('abort',cancel) }
  }
  resize(width:number,height:number) {
    const canvas = this.engine.domElement
    if (this.width !== width || this.height !== height || canvas.width !== width || canvas.height !== height) {
      this.engine.setSize(width,height,false)
      this.width = width
      this.height = height
    }
  }
  draw(scene:GPUScene,mode:Mode,pose:Pose,rig:Lighting,display:Display,reduced = false,validate = false) {
    this.shaderError = false
    try {
      const bounds = scene.draw(mode,pose,rig,display,reduced)
      check(!this.shaderError,'shader')
      // Buffer allocation and program linking are lazy. Synchronize only on
      // a model's first visible frame, never in the movement loop.
      if (validate) checkGPU(this.gl)
      return bounds
    } catch (error) {
      if (!this.shaderError) throw error
      for (let i=0; i<8 && this.gl.getError() !== this.gl.NO_ERROR; i++) { /* discard invalid draws */ }
      throw new ViewerError('shader')
    }
  }
  previews(scene:GPUScene) {
    try { return previews(this.gl,scene) }
    catch { return {tiles:new Map(),sources:new Map()} }
  }
  dispose(release = false) {
    this.engine.dispose()
    if (release && !this.gl.isContextLost()) this.engine.forceContextLoss()
  }
}
