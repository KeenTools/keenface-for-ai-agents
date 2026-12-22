// SPDX-License-Identifier: Apache-2.0
import {
  Color, DataTexture, EquirectangularReflectionMapping, LinearFilter, LinearMipmapLinearFilter,
  Matrix4, Mesh, MeshBasicMaterial, MeshLambertMaterial, MeshPhysicalMaterial, PerspectiveCamera,
  Plane, PlaneGeometry, Vector3, WebGLRenderTarget, type Material, type Object3D, type Scene,
  type WebGLRenderer,
} from 'three'
import type { StudioSettings } from './api'
import { available, type Resources } from './resources'

// A neutral studio gradient with two broad rectangular reflections. Generating
// it locally keeps reflective metals legible without an HDR asset or a request.
export function studioMap(bright = false) {
  const width=256, height=128
  const pixels = new Uint8Array(width*height*4)
  for (let y=0;y<height;y++) for (let x=0;x<width;x++) {
    const u=x/width, v=y/height, i=(y*width+x)*4
    const light = (u>.09 && u<.25 && v>.46 && v<.78) || (u>.68 && u<.75 && v>.26 && v<.84)
    const value = light ? 255 : (bright ? 68 + 115*v*v : 12 + 80*v*v) + 30*Math.exp(-300*(v-.5)**2)
    pixels[i] = value
    pixels[i+1] = Math.min(255,value*1.03)
    pixels[i+2] = Math.min(255,value*1.1)
    pixels[i+3] = 255
  }
  const texture = new DataTexture(pixels,width,height)
  texture.magFilter = texture.minFilter = LinearFilter
  texture.needsUpdate = true
  return texture
}

// Keep the floor out of diagnostics and registered photographs. A radial
// fade softens the transition to the host background, including transparent
// embeds. The plane sits below the original model's lowest fitted vertex.
function floorPlane(height:number,pool:Resources,world:Scene) {
  const reflection = {value:null as WebGLRenderTarget['texture'] | null}
  const mirror = {value:new Vector3()}
  const surface = pool.own(new MeshLambertMaterial({transparent:true,depthWrite:false,opacity:.88}))
  surface.onBeforeCompile = shader => {
    Object.assign(shader.uniforms,{kfReflection:reflection,kfMirror:mirror})
    shader.vertexShader = '#define USE_UV\n' + shader.vertexShader
    shader.fragmentShader = '#define USE_UV\nuniform sampler2D kfReflection;\nuniform vec3 kfMirror;\n' + shader.fragmentShader
      .replace('#include <opaque_fragment>', `
        if (kfMirror.z > 0.) {
          vec2 uv = gl_FragCoord.xy * kfMirror.xy;
          vec4 image = textureLod(kfReflection, vec2(uv.x, 1. - uv.y), 1.25);
          outgoingLight += kfMirror.z * (image.rgb - outgoingLight * image.a);
        }
        diffuseColor.a *= 1. - smoothstep(.16, .5, length(vUv - vec2(.5)));
        #include <opaque_fragment>
      `)
  }
  const plane = new Mesh(pool.own(new PlaneGeometry(7,7)),surface)
  plane.rotation.x = -Math.PI / 2
  plane.position.y = -height/2 - .004
  plane.receiveShadow = true
  plane.renderOrder = -1
  const prepare = floorReflection(plane,world,pool)
  let amount = 0
  function draw(renderer:WebGLRenderer,camera:PerspectiveCamera,mobile:boolean) {
    const texture = prepare(renderer,camera,mobile)
    if (!texture) return
    reflection.value = texture
    mirror.value.set(1/renderer.domElement.width,1/renderer.domElement.height,.42*amount)
  }
  return {plane, reflect(strength:number) {
    amount = strength
    mirror.value.z = 0
    return strength > 0 ? draw : undefined
  }}
}

function floorReflection(plane:Mesh,world:Scene,pool:Resources) {
  const flip = new Matrix4().makeScale(1,-1,1)
  const ground = flip.clone().setPosition(0,2*plane.position.y,0)
  const clip = [new Plane(new Vector3(0,1,0),-plane.position.y)]
  const view = new PerspectiveCamera()
  view.matrixAutoUpdate = false
  const previews = new Map<Material,Material>()
  const originals = new Map<Mesh,Material>()
  const hidden:Object3D[] = []
  const clear = new Color()
  let target:WebGLRenderTarget | undefined, failed = false
  return (renderer:WebGLRenderer,camera:PerspectiveCamera,mobile:boolean) => {
    if (failed || renderer.getRenderTarget() || camera.matrixWorld.elements[13] <= plane.position.y) return
    if (!target) {
      const size = mobile ? 128 : 256
      target = new WebGLRenderTarget(size,size,{generateMipmaps:true,minFilter:LinearMipmapLinearFilter})
      if (!available(renderer,target)) { failed = true; target.dispose(); return }
      pool.own(target)
    }
    // Reflect the camera across the floor, then flip its local Y to preserve
    // winding. Conjugate the projection too, including the off-axis pan terms.
    // A floor pixel now samples the same screen location with just Y reversed.
    view.matrix.copy(ground).multiply(camera.matrixWorld).multiply(flip)
    view.matrixWorldNeedsUpdate = true
    view.projectionMatrix.copy(flip).multiply(camera.projectionMatrix).multiply(flip)
    view.projectionMatrixInverse.copy(view.projectionMatrix).invert()
    const shadows = renderer.shadowMap.enabled, planes = renderer.clippingPlanes
    const alpha = renderer.getClearAlpha(), background = world.background
    renderer.getClearColor(clear)
    try {
      // Reuse the posed meshes and the camera's lights. Do not sample the
      // main view's skin buffer or run glass, helper and shadow passes again.
      for (const object of world.children) {
        if (!object.visible || object === camera) continue
        if (object instanceof Mesh && object !== plane && !object.material.transparent &&
            !(object.material instanceof MeshPhysicalMaterial && object.material.transmission)) {
          const source = object.material
          let preview = previews.get(source)
          if (!preview) {
            const {color,map,vertexColors,side,alphaTest,opacity} = source
            preview = pool.own(source instanceof MeshBasicMaterial ? source.clone() :
              new MeshLambertMaterial({color,map,vertexColors,side,alphaTest,opacity,
                emissive:source.emissive,emissiveMap:source.emissiveMap}))
            previews.set(source,preview)
          }
          originals.set(object,source)
          object.material = preview
        } else {
          hidden.push(object)
          object.visible = false
        }
      }
      if (!originals.size) return
      world.background = null
      renderer.shadowMap.enabled = false
      renderer.clippingPlanes = clip
      renderer.setRenderTarget(target)
      renderer.setClearColor(0,0)
      renderer.render(world,view)
      return target.texture
    } finally {
      for (const [object,material] of originals) object.material = material
      originals.clear()
      for (const object of hidden) object.visible = true
      hidden.length = 0
      renderer.setRenderTarget(null)
      renderer.setClearColor(clear,alpha)
      renderer.clippingPlanes = planes
      renderer.shadowMap.enabled = shadows
      world.background = background
    }
  }
}

export function environment(world:Scene,pool:Resources,height:number,reflections:boolean) {
  let floor:ReturnType<typeof floorPlane> | undefined
  // Two small generated maps at most. Each owns its prefiltered radiance
  // texture in Three.js, which is released on the source's dispose event.
  const maps = new Map<string,DataTexture>()
  return (studio:StudioSettings|undefined,showFloor:boolean) => {
    const bright = studio?.environment === 'light'
    if (showFloor && studio?.floor) {
      if (!floor) {
        floor = floorPlane(height,pool,world)
        world.add(floor.plane)
      }
      floor.plane.visible = true
      floor.plane.material.color.setHex(bright ? 0xb4b6bb : 0x48494c)
    } else if (floor) floor.plane.visible = false
    if (reflections && studio && studio.environment !== 'off' && studio.reflections > 0) {
      let map = maps.get(studio.environment)
      if (!map) {
        map = pool.own(studioMap(bright))
        map.mapping = EquirectangularReflectionMapping
        maps.set(studio.environment,map)
      }
      world.environment = map
      world.environmentIntensity = studio.reflections * studio.power
    } else world.environment = null
    if (floor?.plane.visible) return floor.reflect(reflections && studio?.power ? studio.reflections : 0)
  }
}
