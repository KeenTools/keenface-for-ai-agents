// SPDX-License-Identifier: Apache-2.0
import { ViewerError, type ModelImporter, type ModelInput } from './api.js'
import { unpack } from './formats/archive'
import { exportScene } from './formats/export'
import { bytes, extension, Files, requireInput } from './formats/files'
import { packGltf } from './formats/gltf'

const models = ['glb', 'gltf', 'obj', 'fbx', 'stl', 'ply', 'bvh', 'vox', 'dae', '3mf', 'usd', 'usda', 'usdc', 'usdz']

export interface DracoAccessor {
  readonly count: number
  readonly type: string
  readonly componentType: number
  readonly normalized: boolean
}

export interface DracoRequest {
  /** An independent copy that the decoder can transfer to its worker. */
  readonly bytes: Uint8Array<ArrayBuffer>
  readonly attributes: Readonly<Record<string, DracoAccessor & { readonly id: number }>>
  readonly indices?: DracoAccessor
  readonly mode: number
  readonly signal: AbortSignal
}

export interface DracoResult {
  /** One packed typed array per requested semantic, in the declared component type. */
  attributes: Record<string, Int8Array | Uint8Array | Int16Array | Uint16Array | Uint32Array | Float32Array>
  indices?: Uint8Array | Uint16Array | Uint32Array
}

export interface KTX2Request {
  readonly bytes: Uint8Array<ArrayBuffer>
  readonly width: number
  readonly height: number
  readonly signal: AbortSignal
}

/** Callbacks run locally and belong to the embedding application. */
export interface FormatCodecs {
  decodeDraco?: (request: DracoRequest) => DracoResult | Promise<DracoResult>
  /** Return encoded PNG or WebP bytes for the full-resolution first level. */
  transcodeKTX2?: (request: KTX2Request) => Uint8Array<ArrayBuffer> | Promise<Uint8Array<ArrayBuffer>>
}

export interface FormatOptions extends FormatCodecs {
  /** Follow horizontal BVH travel by default. World space keeps the full trajectory on a fixed stage. */
  bvhMotion?: 'in-place' | 'world'
}

async function convert(input: ModelInput, name: string, format: string, files: readonly File[],
  signal: AbortSignal, codecs: FormatOptions, fromArchive = false): Promise<ArrayBuffer> {
  const local = new Files(input, name || 'model.' + format, files, signal, fromArchive)
  const data = await bytes(input, signal)
  if (format === 'zip') {
    const entries = Object.entries(unpack(data)).filter(([key]) => !/(^|\/)(__MACOSX\/|\._)/.test(key))
    const bodies = entries.map(([path, body]) => new File([new Uint8Array(body)], path))
    const candidates = bodies.filter(file => models.includes(extension(file.name) ?? ''))
    requireInput(candidates.length === 1, 'input')
    const [main] = candidates
    return convert(main, main.name, extension(main.name)!, bodies, signal, codecs, true)
  }
  requireInput(models.includes(format), 'format')
  return format === 'glb' || format === 'gltf'
    ? packGltf(data, local, format === 'glb', codecs)
    : exportScene(format, data, local, codecs.bvhMotion === 'world')
}

/** Register this importer instead of formats to supply your own local codecs. */
export function createFormats(options: FormatOptions = {}): ModelImporter {
  requireInput(options.bvhMotion === undefined || options.bvhMotion === 'in-place' || options.bvhMotion === 'world','input')
  const codecs = { ...options }
  return {
    extensions: Object.freeze([...models, 'zip']),
    async load(input, { name, format, files, signal }) {
      try {
        return await convert(input, name, format, files, signal, codecs)
      } catch (error) {
        signal.throwIfAborted()
        // Parser exceptions may contain absolute paths or fragments of model data.
        throw error instanceof ViewerError ? error : new ViewerError('damaged')
      }
    },
  }
}

/** Optional local Three.js importers. Register once via CoreOptions.importers. */
export const formats = createFormats()
