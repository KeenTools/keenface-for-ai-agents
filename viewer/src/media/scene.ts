// SPDX-License-Identifier: Apache-2.0
import {
  BoxGeometry, CylinderGeometry, DirectionalLight, DoubleSide,
  EquirectangularReflectionMapping, HemisphereLight, Mesh,
  MeshBasicMaterial, MeshStandardMaterial, PlaneGeometry, RepeatWrapping, Scene,
  SphereGeometry, type PerspectiveCamera, type Texture,
} from 'three'
import type { MediaAppearance, MediaFile, MediaInfo, MediaMap, MediaMaps } from '../media'
import { studioMap } from '../environment'
import type { SplatSpace } from './camera'
import { check, filename, fileSize, fileLimit, imageLimit, mapNames, read } from './files'
import { decodeImage, disposeImage, type ImageBudget } from './images'

export interface Content {
  scene: Scene
  info: MediaInfo
  readonly visible?: number
  space?: SplatSpace
  update(settings:MediaAppearance): void
  prepare?(camera:PerspectiveCamera,width:number,height:number): void
  suspend?(): void
  dispose(): void
}

export function info(name:string, bytes:number, kind:MediaInfo['kind'], format:string,
  width:number, height:number, maps:MediaMap[] = [], count=0, visible=count):MediaInfo {
  return Object.freeze({name:name.slice(0,256), bytes, kind, format, width, height,
    maps:Object.freeze(maps), count, visible, previewOnly:visible<count})
}

export async function panorama(input:ArrayBuffer, name:string, budget:ImageBudget,
  signal:AbortSignal):Promise<Content> {
  const {texture,width,height,format} = await decodeImage(input,true,false,budget,signal)
  const scene = new Scene()
  const geometry = new SphereGeometry(4,96,48).scale(-1,1,1)
  const material = new MeshBasicMaterial({map:texture, toneMapped:false})
  const sky = new Mesh(geometry,material)
  sky.rotation.y = -Math.PI/2
  scene.add(sky)
  material.toneMapped = format==='hdr' || format==='exr'
  return {
    scene, info:info(name,input.byteLength,'panorama',format,width,height),
    update({exposure}) {
      if (!material.toneMapped) material.color.setScalar(exposure)
    },
    dispose() {
      disposeImage(texture)
      geometry.dispose()
      material.dispose()
    },
  }
}

function shape(name:MediaAppearance['shape']) {
  switch (name) {
    case 'box': return new BoxGeometry(1.34,1.34,1.34)
    case 'cylinder': return new CylinderGeometry(.72,.72,1.56,96)
    case 'plane': return new PlaneGeometry(1.84,1.84)
    case 'sphere': return new SphereGeometry(1,96,64)
  }
}

export async function material(maps:MediaMaps, name:string | undefined, budget:ImageBudget,
  signal:AbortSignal):Promise<Content> {
  check(maps && typeof maps==='object' && !Array.isArray(maps),'input')
  const names = Object.keys(maps) as MediaMap[]
  check(names.length && names.every(key=>mapNames.includes(key)) && names.some(key=>key!=='environment'),'input')
  const files = names.map(key => [key,maps[key]] as [MediaMap,MediaFile])
  let bytes = 0, width = 0, height = 0
  for (const [,file] of files) {
    const size = fileSize(file)
    bytes += size
    check(size<=imageLimit && bytes<=fileLimit,'limit')
  }
  const textures: Partial<Record<MediaMap,Texture>> = {}
  function release() { for (const texture of Object.values(textures)) disposeImage(texture) }
  try {
    for (const [key,file] of files) {
      const raw = await read(file,signal)
      const environment = key==='environment'
      const image = await decodeImage(raw,environment || key==='baseColor' || key==='emissive',environment,budget,signal)
      const texture = textures[key] = image.texture
      if (!environment) {
        texture.wrapS = texture.wrapT = RepeatWrapping
        if (!width || key==='baseColor') { width = image.width; height = image.height }
      }
    }
    const scene = new Scene()
    const env = textures.environment ??= studioMap()
    env.mapping = EquirectangularReflectionMapping
    scene.environment = env
    const light = new DirectionalLight(0xfff8ee,2.1)
    light.position.set(-2,3,4)
    scene.add(light,new HemisphereLight(0xffffff,0x53566b,.65))
    const surface = new MeshStandardMaterial({
      map:textures.baseColor ?? null,
      roughnessMap:textures.roughness ?? textures.orm ?? null,
      metalnessMap:textures.metallic ?? textures.orm ?? null,
      normalMap:textures.normal ?? null,
      aoMap:textures.occlusion ?? textures.orm ?? null,
      emissiveMap:textures.emissive ?? null,
      emissive:textures.emissive ? 0xffffff : 0,
      bumpMap:textures.height ?? null, bumpScale:.045,
      alphaMap:textures.opacity ?? null, transparent:!!textures.opacity,
    })
    let current: MediaAppearance['shape'] = 'sphere'
    const mesh = new Mesh(shape(current),surface)
    scene.add(mesh)
    const title = name ?? (filename(maps.baseColor ?? files[0][1]) || 'Material')
    return {
      scene, info:info(title,bytes,'material','maps',width,height,names),
      update(settings) {
        if (settings.shape!==current) {
          mesh.geometry.dispose()
          current = settings.shape
          mesh.geometry = shape(current)
          mesh.rotation.set(current==='plane'?0:.16,current==='box'?-.42:0,0)
          surface.side = current==='plane' ? DoubleSide : 0
          surface.needsUpdate = true
        }
        for (const key of names) if (key!=='environment') textures[key]!.repeat.setScalar(settings.tiling)
        surface.metalness = settings.metallic
        surface.roughness = settings.roughness
        surface.aoMapIntensity = settings.occlusion
        scene.environmentIntensity = settings.environment
      },
      dispose() {
        mesh.geometry.dispose()
        surface.dispose()
        release()
      },
    }
  } catch (error) {
    release()
    throw error
  }
}
