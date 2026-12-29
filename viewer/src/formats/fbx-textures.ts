// SPDX-License-Identifier: Apache-2.0
import { constrainedDevice } from '../device'
import { Loader, Texture, type LoadingManager, type Material } from 'three'
import { limits, ViewerError } from '../api'
import { size } from '../images'
import { budget, dataBytes, type Files, imageType, requireInput } from './files'

interface Picture {
  blob: Blob
  width: number
  height: number
  textures: Texture[]
}

// A browser may allocate the original raster internally even when asked to
// resize a JPEG. Wait for in-flight work from cancelled imports too.
let pending = Promise.resolve()

// FBXLoader asks its manager for a handler by extension, synchronously. Return
// a distinct texture per sampler but defer image allocation until we know
// which texture sources survived material conversion. No global loader changes.
export class FBXTextures extends Loader<Texture> {
  private readonly images = new Map<File | string, Picture>()
  private readonly sources = new Map<Texture['source'], Picture>()
  private readonly bitmaps: ImageBitmap[] = []
  private pixels = 0
  private bytes = 0

  constructor(manager: LoadingManager, private readonly files: Files) {
    super(manager)
    manager.addHandler(/^\./, this)
  }

  add(key: File | string, data: Uint8Array<ArrayBuffer>) {
    const type = imageType(data)
    const [width, height] = size(data, type)
    requireInput(width && height, 'image')
    budget(Math.max(width, height), limits.dimension)
    budget(this.images.size + 1, limits.images)
    // Bound the amount of source data before decoding even a single map.
    this.pixels = budget(this.pixels + width * height, 2 * limits.pixels)
    this.bytes = budget(this.bytes + data.byteLength)
    const blob = new Blob([typeof key === 'string' ? data : key], { type })
    this.images.set(key, { blob, width, height, textures: [] })
  }

  readonly embedded = (data: Uint8Array<ArrayBuffer>) => {
    const marker = '!' + this.images.size
    this.add(marker, data)
    return marker
  }

  override load(url: string) {
    this.files.signal.throwIfAborted()
    let key: File | string
    if (/^data:image\/(?:jpeg|png|webp|avif);base64,/i.test(url)) {
      const marker = /^data:[^,]+,(!\d+)$/.exec(url)?.[1]
      key = marker ?? url
      if (!marker && !this.images.has(key)) this.add(key, dataBytes(url))
    } else key = this.files.resolve(url)
    const picture = this.images.get(key)
    requireInput(picture, 'image')
    const texture = new Texture()
    this.sources.set(texture.source, picture)
    return texture
  }

  async decode(materials: Iterable<Material>) {
    const used = new Set<Picture>()
    for (const material of materials) for (const value of Object.values(material)) {
      if (!(value instanceof Texture)) continue
      const picture = this.sources.get(value.source)
      if (picture) {
        picture.textures.push(value)
        used.add(picture)
      }
    }
    if (!used.size) return false
    const mobile = constrainedDevice()
    // Reserve room for GLTFExporter's temporary canvases and the existing model.
    // Reduce a common longest edge until the entire working set fits.
    let edge = mobile ? 2048 : 4096
    const maxPixels = (mobile ? 8 : 32) * 1024 ** 2
    const dimensions = ({ width, height }: Picture) => {
      const scale = Math.min(1, edge / Math.max(width, height))
      return [Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))]
    }
    for (;;) {
      let total = 0
      for (const picture of used) {
        const [width, height] = dimensions(picture)
        total += width * height
      }
      if (total <= maxPixels) break
      edge /= 2
    }
    const { signal } = this.files
    let resized = false
    const work = pending.then(async () => {
      for (const picture of used) {
        signal.throwIfAborted()
        const [width, height] = dimensions(picture)
        const shrink = width !== picture.width || height !== picture.height
        let bitmap: ImageBitmap
        try {
          bitmap = await createImageBitmap(picture.blob, {
            colorSpaceConversion: 'none', premultiplyAlpha: 'none',
            ...(shrink && { resizeWidth: width, resizeHeight: height, resizeQuality: 'high' as const }),
          })
        } catch { throw new ViewerError('image') }
        this.bitmaps.push(bitmap)
        signal.throwIfAborted()
        requireInput(bitmap.width === width && bitmap.height === height, 'image')
        for (const texture of picture.textures) texture.image = bitmap
        if (shrink) resized = true
      }
    })
    // Release failed or cancelled allocations before a queued import starts.
    // Successful imports retain their bitmaps only until GLTFExporter finishes.
    pending = work.catch(() => this.dispose())
    await work
    return resized
  }

  dispose() {
    for (const bitmap of this.bitmaps) bitmap.close()
    this.bitmaps.length = 0
  }
}
