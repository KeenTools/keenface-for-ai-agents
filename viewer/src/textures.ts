// SPDX-License-Identifier: Apache-2.0
import {
  ClampToEdgeWrapping, DataTexture, LinearFilter, LinearMipmapLinearFilter, LinearMipmapNearestFilter,
  MirroredRepeatWrapping, NearestFilter, NearestMipmapLinearFilter, NearestMipmapNearestFilter,
  NoColorSpace, RepeatWrapping, SRGBColorSpace, Texture, type WebGLRenderer,
} from 'three'
import { check, limits, type Parsed } from './gltf'
import { imageSource, type Decoder } from './images'
import { identicalImages, mipPixels, scalarMaps } from './map-storage'
import type { Texture as Slot } from './material'
import type { Resources } from './resources'
import type { Scene } from './scene'

const wrap = (v:number) => v === 33071 ? ClampToEdgeWrapping : v === 33648 ? MirroredRepeatWrapping : RepeatWrapping
const filters = [NearestMipmapNearestFilter, LinearMipmapNearestFilter, NearestMipmapLinearFilter, LinearMipmapLinearFilter] as const
const filter = (value:number) => value === 9728 ? NearestFilter : value === 9729 ? LinearFilter : filters[value-9984]

export type LoadedTexture = readonly [WebGLTexture, Texture, number, number, number, number]

function configure(texture:Texture,slot:Slot,anisotropy:number) {
  texture.colorSpace = slot.color ? SRGBColorSpace : NoColorSpace
  texture.flipY = false
  texture.channel = slot.uv
  texture.wrapS = wrap(slot.wrapS)
  texture.wrapT = wrap(slot.wrapT)
  texture.minFilter = filter(slot.minFilter)
  texture.magFilter = slot.magFilter === 9728 ? NearestFilter : LinearFilter
  // Improve glancing views of a portrait without blurring nearest-neighbor art.
  texture.anisotropy = texture.minFilter === LinearMipmapLinearFilter &&
    texture.magFilter === LinearFilter ? anisotropy : 1
  texture.generateMipmaps = true
  texture.matrixAutoUpdate = false
  texture.matrix.fromArray(slot.matrix)
}

export async function uploadTextures(renderer: WebGLRenderer, pool: Resources, file: Parsed,
    scene: Scene, signal: AbortSignal, decoder: Decoder, maxSize: number) {
  const anisotropy = Math.min(8,renderer.capabilities.getMaxAnisotropy() || 1)
  const sources = new Map<number, Set<Slot>>()
  const components = new Map<Slot,number>()
  const handles = new Set<WebGLTexture>()
  let textureBytes = 0, uploadedPixels = 0
  const versions = new Set<string>()
  const slots = new Map<Slot, LoadedTexture>()
  for (const { material, specularRed } of scene.draws) for (const [i,slot] of material.slots.entries()) {
    if (!slot) continue
    const component = i === 2 && material.surface[0] === 0 ? 1 :
      i === 3 ? (specularRed ? 0 : 3) : i === 5 || i === 7 ? 0 : -1
    components.set(slot,components.has(slot) && components.get(slot) !== component ? -1 : component)
    let list = sources.get(slot.source)
    if (!list) sources.set(slot.source,list = new Set())
    list.add(slot)
  }
  let pixels = 0, encoded = 0
  const canonical = identicalImages(file)
  const groups = new Map<number, {image:ReturnType<typeof imageSource>; list:Set<Slot>}>()
  for (const [source,list] of sources) {
    const image = imageSource(file, source, maxSize)
    for (const slot of list) {
      // The renderer shares storage for a Source with identical sampler and
      // color-space settings. Different UV transforms need only a new wrapper.
      const key = [slot.textureKey,slot.minFilter,slot.magFilter,slot.wrapS,slot.wrapT].join('/')
      if (!versions.has(key)) pixels += image.width * image.height
      versions.add(key)
    }
    encoded += image.bytes
    check(pixels <= limits.pixels && encoded <= limits.file, 'limit')
    const id = canonical(source)
    if (id === source) groups.set(source,{image,list})
    else for (const slot of list) groups.get(id)!.list.add(slot)
  }
  const images = [...groups.values()]
  const gl = renderer.getContext() as WebGL2RenderingContext
  const fallback = images.some(({ image }) => image.straight) && await decoder.fallback(gl)
  signal.throwIfAborted()
  let cursor = 0, failure: unknown, scalar:ReturnType<typeof scalarMaps> | undefined
  async function work() {
    while (cursor < images.length && !failure) {
      const { image, list } = images[cursor++]
      try {
        await decoder.use(image,signal,fallback,bitmap => {
          if (failure) return
          const {width:w, height:h} = bitmap
          const create = () => 'pixels' in bitmap ? new DataTexture(bitmap.pixels,w,h) : new Texture(bitmap)
          function record(slot:Slot, texture:Texture, bytes:number) {
            const handle = (renderer.properties.get(texture) as { __webglTexture?: WebGLTexture }).__webglTexture
            check(handle, 'memory')
            if (!handles.has(handle)) {
              handles.add(handle)
              uploadedPixels += w*h
              textureBytes += mipPixels(w,h)*bytes
            }
            slots.set(slot,[handle,texture,w,h,image.width,image.height])
          }
          // Avoid the extra pass for small maps, packed data and sources
          // referenced with different transforms or channel conventions.
          if (w*h >= 256*256 && list.size === 1) {
            const [slot] = list
            const component = components.get(slot)!
            if (component >= 0) {
              const configured = new Texture()
              configure(configured,slot,anisotropy)
              scalar ??= scalarMaps()
              const target = scalar.convert(renderer,create(),configured,w,h,component)
              if (target) {
                pool.own(target)
                record(slot,target.texture,1)
                return
              }
            }
          }
          const base = create()
          let first = true
          for (const slot of list) {
            const texture = pool.own(first ? base : base.clone())
            first = false
            configure(texture,slot,anisotropy)
            texture.needsUpdate = true
            // Upload synchronously before closing the decoded bitmap. Mip
            // readers use the same GPU allocation as the material.
            renderer.initTexture(texture)
            record(slot,texture,4)
          }
        })
      } catch (e) { failure = e }
    }
  }
  try { await Promise.all(Array.from({ length:decoder.parallel }, work)) }
  finally { scalar?.dispose() }
  if (failure) throw failure
  return {slots, pixels, textures:versions.size, uploadedTextures:handles.size, uploadedPixels, textureBytes}
}
