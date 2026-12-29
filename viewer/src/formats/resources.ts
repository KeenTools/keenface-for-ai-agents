// SPDX-License-Identifier: Apache-2.0
import { LoadingManager } from 'three'
import { limits, ViewerError } from '../api'
import { size } from '../images'
import { budget, bytes, dataBytes, Files, imageType, requireInput } from './files'
import { FBXTextures } from './fbx-textures'

// Each import owns its manager, URL allowlist and completion barrier. No changes
// to the host's default manager, base URL, global fetch or Three.js cache.
export class Resources {
  readonly manager = new LoadingManager()
  private readonly ready = new Promise<void>(resolve => { this.manager.onLoad = resolve })
  readonly fbx?: FBXTextures
  private readonly images = new Map<File, Blob>()
  private readonly local = new Map<Blob, string>()
  private readonly urls = new Set<string>()
  private pixels = 0
  private count = 0
  private embedded = 0
  private error?: ViewerError

  constructor(private readonly files: Files, format?: string) {
    if (format === 'fbx') this.fbx = new FBXTextures(this.manager, files)
    this.manager.itemStart('model')
    this.manager.onError = () => { this.error ??= new ViewerError('image') }
    this.manager.setURLModifier(url => {
      try {
        this.files.signal.throwIfAborted()
        // Only the two packaged formats can create their own object URLs.
        if (url.startsWith('blob:') && this.embedded) {
          this.urls.add(url)
          return url
        }
        if (/^data:image\/(?:jpeg|png|webp|avif);base64,/i.test(url)) {
          this.inspect(dataBytes(url))
          return url
        }
        const blob = this.images.get(files.resolve(url))
        requireInput(blob, 'image')
        let address = this.local.get(blob)
        if (!address) {
          address = URL.createObjectURL(blob)
          this.local.set(blob, address)
          this.urls.add(address)
        }
        return address
      } catch (error) {
        this.error ??= error instanceof ViewerError ? error : new ViewerError('external')
        // USD starts some loads inside Promise callbacks. Let the manager finish
        // normally even on rejection, without passing untrusted input to an img.
        return 'data:,'
      }
    })
  }

  private inspect(data: Uint8Array<ArrayBuffer>) {
    const type = imageType(data)
    const [width, height] = size(data, type)
    requireInput(width && height, 'image')
    budget(Math.max(width, height), limits.dimension)
    this.pixels = budget(this.pixels + width * height, limits.pixels)
    budget(++this.count, limits.images)
    return type
  }

  readonly embeddedImage = (data: Uint8Array<ArrayBuffer>) => {
    this.inspect(data)
    this.embedded++
  }

  async prepare() {
    for (const file of this.files.matching(/\.(?:png|jpe?g|webp|avif)$/i)) {
      const data = await bytes(file, this.files.signal)
      if (this.fbx) this.fbx.add(file, data)
      else this.images.set(file, new Blob([file], { type: this.inspect(data) }))
    }
  }

  async finish() {
    this.manager.itemEnd('model')
    const { signal } = this.files
    signal.throwIfAborted()
    const abort = () => this.manager.onLoad?.()
    signal.addEventListener('abort', abort, { once: true })
    try {
      await this.ready
      signal.throwIfAborted()
      if (this.error) throw this.error
    } finally {
      signal.removeEventListener('abort', abort)
    }
  }

  dispose() {
    this.fbx?.dispose()
    for (const url of this.urls) URL.revokeObjectURL(url)
    this.urls.clear()
  }
}
