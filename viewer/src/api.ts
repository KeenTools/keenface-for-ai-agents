// SPDX-License-Identifier: Apache-2.0
// Public data types have no dependency on the renderer or math library.
export const limits = Object.freeze({
  file: 192 * 1024 * 1024,
  json: 16 * 1024 * 1024,
  nodes: 8192,
  depth: 96,
  draws: 4096,
  vertices: 4_000_000,
  indices: 12_000_000,
  decodedBytes: 320 * 1024 * 1024,
  wireBytes: 96 * 1024 * 1024,
  images: 128,
  pixels: 96 * 1024 * 1024,
  dimension: 8192,
})

const reasons = {
  format: 'Choose a supported model or install an importer for this format.',
  damaged: 'This model is incomplete or damaged. Export it again.',
  external: 'Select the model and all local companion files together, or use a self-contained GLB.',
  limit: 'This model exceeds the viewer limits. Reduce its geometry or texture resolution.',
  extension: 'This file needs an unsupported extension. Export a standard, uncompressed GLB.',
  codec: 'Compressed data requires a decoder. Export without Draco, Meshopt or KTX2.',
  image: 'An embedded image could not be decoded. Use a still PNG, JPEG, WebP or supported AVIF.',
  avif: 'This browser could not decode the AVIF texture. Include a PNG or JPEG fallback.',
  empty: 'The selected scene contains no visible geometry.',
  uv: 'A material needs missing or unsupported UV coordinates. Use TEXCOORD_0 or TEXCOORD_1.',
  gpu: 'WebGL 2 is unavailable. Check hardware acceleration or try another browser.',
  shader: 'This graphics device could not render the material. Try compatibility mode.',
  memory: 'The graphics device could not load this model. Try smaller textures.',
  lost: 'Graphics connection lost. Waiting for the browser to restore it.',
  disposed: 'This viewer has been destroyed.',
  lighting: 'Invalid light setting. Check the light names, colors and numeric ranges.',
  settings: 'Invalid settings. Check the version, fields, colors and ranges.',
  positions: 'Choose a known control and a corner or the middle of an edge.',
  preset: 'Choose a complete settings or lighting JSON file up to 5 MiB.',
  cube: 'Use a single 1D or 3D .cube with valid RGB rows and domain.',
  table: 'Use a .cube up to 16 MiB with 2–65,536 samples or a 2–65 point grid.',
  background: 'Choose a still JPEG, PNG or WebP up to 16 MiB and 16 megapixels.',
  references: 'Choose up to 64 still PNG, JPEG or WebP images, up to 16 MiB each and 128 MiB total.',
  mode: 'This view is unavailable for the current scene.',
  center: 'Choose auto, origin or three finite GLB world coordinates.',
  input: 'Select one model and its companion files or pass the model as an ArrayBuffer or Blob.',
  animation: 'Check the clip, pose or animation value.',
  inspection: 'This inspection option is unavailable for the current model.',
}

export class ViewerError extends Error {
  constructor(readonly code: keyof typeof reasons) {
    super(reasons[code])
    this.name = 'ViewerError'
  }
}

// Separately bundled plug-ins can have their own ViewerError constructor.
// Forward only known codes. Never expose parser messages or untrusted strings.
export function modelError(e: unknown) {
  if (e instanceof ViewerError) return e
  if (e instanceof Error && e.name === 'ViewerError' && 'code' in e &&
      typeof e.code === 'string' && Object.hasOwn(reasons, e.code))
    return new ViewerError(e.code as keyof typeof reasons)
  return new ViewerError('damaged')
}

// Shader diagnostic IDs follow this list. The texture slot is independent:
// metallic and roughness come from different components of the same sample.
export const channels = [
  ['baseColor', 'Base color', 0, 'RGB'],
  ['normal', 'Normal', 1, 'XYZ'],
  ['roughness', 'Roughness', 2, 'G'],
  ['specular', 'Specular', 3, 'A'],
  ['specularColor', 'Specular color', 4, 'RGB'],
  ['metallic', 'Metallic', 2, 'B'],
  ['occlusion', 'Occlusion', 5, 'R'],
  ['emissive', 'Emissive', 6, 'RGB'],
  ['normalRGB', 'Normal RGB', 1, 'RGB'],
  ['clearcoat', 'Clearcoat', 7, 'R'],
  ['clearcoatRoughness', 'Clearcoat roughness', 8, 'G'],
  ['clearcoatNormal', 'Clearcoat normal', 9, 'RGB'],
] as const

export type Channel = typeof channels[number][0]
export type MapSources = ReadonlyMap<Channel, {
  readonly count: number
  /** Zero-based. Fresh canvas from an existing mip (default 96 px, capped at 1024).
   * Invalid arguments and expired or unavailable previews return undefined. */
  readonly at: (index:number, maxEdge?:number) => HTMLCanvasElement | undefined
}>
export type Mode = 'textured' | 'solid' | 'wireframe' | 'unlit' | 'normals' | Channel

export type Orbit = { yaw: number; pitch: number; zoom: number; panX: number; panY: number }
/** 3D orbit pivot in the original GLB scene's world axes and units. */
export type Center = 'auto' | 'origin' | readonly [number, number, number]
export type Direction = 'front' | 'back' | 'top' | 'bottom' | 'left' | 'right'
export type FieldOfView = number | 'auto'
export type View = Partial<Pick<Orbit, 'yaw' | 'pitch' | 'zoom'>> & { fov?: FieldOfView }
export type Padding = { top: number; right: number; bottom: number; left: number }

export interface Navigation {
  rotate(yaw: number, pitch: number): void
  zoom(ratio: number, x?: number, y?: number): void
  pan(x: number, y: number): void
  reset(): void
  readonly camera: Orbit | null
}

export type ModelInput = ArrayBuffer | Blob
/** Importers convert local assets into a self-contained glTF 2.0 scene. */
export interface ModelImporter {
  readonly extensions: readonly string[]
  load(input: ModelInput, options: {
    name: string
    format: string
    files: readonly File[]
    signal: AbortSignal
  }): Promise<ArrayBuffer>
}
export type Profile = 'object' | 'portrait'
export type RenderQuality = 'auto' | 'full' | 'compatibility'
export type Surface = 'surface' | 'skin' | 'eye' | 'mouth' | 'cornea'

export interface PrimitiveHint {
  mesh: number
  primitive: number
  surface?: Surface
  /** Adjacent triangle IDs, two per original quad. Empty keeps every edge. */
  quadPairs?: Uint32Array
}

export interface WireReport {
  readonly inferred: number
  readonly provided: number
  readonly fallback: boolean
}

export interface LoadOptions {
  name?: string
  /** Local companion files, for example buffers, material libraries and maps. */
  files?: readonly File[]
  /** Extension without the leading period. Defaults to the file name. */
  format?: string
  /** Read the red channel for legacy portrait maps. Ordinary glTF uses alpha. */
  specularChannel?: 'auto' | 'alpha' | 'red'
  /** Omit auxiliary lines in portraits with a surface mesh. */
  auxiliaryLines?: 'auto' | 'show' | 'hide'
  view?: View
  /** Orbit around the automatic pivot (default), world zero or an explicit world point. */
  center?: Center
  /** Tangent-space normal convention. Up follows glTF. */
  normalY?: 'auto' | 'up' | 'down'
  /** In auto mode a compact, symmetric pair of eyes identifies a portrait. */
  profile?: Profile | 'auto'
  /** Show every triangle, even on paired meshes. */
  wireframe?: 'auto' | 'triangles'
  primitives?: readonly PrimitiveHint[]
}

export interface SourceTopology {
  readonly triangles: number
  readonly quads: number
  readonly ngons: number
}

export interface ModelInfo {
  /** Face records in the source file, before conversion and triangulation. */
  readonly sourceTopology?: SourceTopology
  readonly profile: Profile
  readonly quality: Exclude<RenderQuality,'auto'>
  readonly specularChannel: 'red' | 'alpha' | 'mixed'
  readonly name: string
  readonly bytes: number
  readonly vertices: number
  readonly triangles: number
  readonly textures: number
  readonly pixels: number
  readonly uploadedPixels: number
  readonly uploadedTextures: number
  /** Retained model texture storage including mipmaps, excluding driver alignment. */
  readonly textureBytes: number
  readonly modes: readonly Mode[]
  readonly partial: readonly Channel[]
  readonly warnings: readonly string[]
  readonly format: string
}

export interface Inspection {
  readonly explode: number
  readonly turntable: number
  readonly skeleton: boolean
  readonly weights: boolean
  readonly checker: boolean
  readonly wireOverlay: boolean
  readonly hasSkeleton: boolean
  readonly hasWeights: boolean
}
export type InspectionPatch = Partial<Omit<Inspection, 'hasSkeleton' | 'hasWeights'>>
export interface Playback {
  readonly clip: number
  /** File indices when several independent clips share the timeline. */
  readonly activeClips?: readonly number[]
  readonly time: number
  readonly playing: boolean
  readonly speed: number
  readonly loop: boolean
}
export interface Clip { readonly name: string; readonly duration: number }
export interface Morph { readonly initial?: number; readonly name: string; readonly value: number; readonly group?: string }
export interface Part {
  readonly name: string
  readonly visible: boolean
  readonly vertices: number
  readonly triangles: number
  readonly material?: string
  readonly uvSets: readonly number[]
}
export interface UVLayout {
  readonly channels?: readonly Channel[]
  /** Opaque ID for a source image and affine placement in this loaded scene. Absent without a map. */
  readonly textureGroup?: number
  /** Affine map [a,b,c,d,e,f] for the selected texture, before wrapping. Omitted for identity. */
  transform?: readonly [number,number,number,number,number,number]
  /** Raw model coordinates. A map samples at (a*u + c*v + e, b*u + d*v + f). */
  uv: Float32Array
  indices?: Uint32Array
  preview?: HTMLCanvasElement
}

export interface ViewerState {
  readonly model: ModelInfo | null
  readonly mode: Mode
  readonly loading: boolean
  readonly error: ViewerError | null
  readonly destroyed: boolean
}

/** Camera-space light. Angles and apparent diameter are in degrees. */
export interface Light {
  readonly azimuth: number
  readonly elevation: number
  readonly distance: number
  readonly intensity: number
  readonly color: string
  readonly size: number
  readonly shadow: number
}

export interface Lighting {
  readonly exposure: number
  readonly ambient: number
  readonly key: Light
  readonly fill: Light
  readonly rim: Light
}

export type LightingPatch = {
  [K in keyof Lighting]?: Lighting[K] extends Light ? Partial<Light> : number
}

export interface ColorLUT {
  readonly dimension: 1 | 3
  readonly size: number
  readonly min: readonly number[]
  readonly max: readonly number[]
  /** Base64 RGB triples, little-endian float32. Red varies fastest. */
  readonly data: string
}

/** Base strokes at the loaded 3D view or at 1× in a photograph. */
export interface WireframeSettings {
  readonly wireframeColor: string | null
  /** 0–1, default 0.72. Zero hides every stroke. */
  readonly wireframeOpacity: number
  /** Width multiplier, 0.25–4. Default 1. */
  readonly wireframeWidth: number
  /** Adapt both width and opacity to zoom. Defaults to true. */
  readonly wireframeAdaptive: boolean
}

/** Multipliers preserve authored material variation. Scatter affects skin only. */
export interface MaterialSettings {
  readonly normalStrength: number
  readonly roughnessScale: number
  readonly metallicScale: number
  readonly specularGain: number
  readonly scatterMix: number
  readonly scatterRadius: number
  readonly corneaCoat: number
}

/** Generated lighting environments and an optional soft-edged ground plane. */
export interface StudioSettings {
  readonly environment: 'off' | 'dark' | 'light'
  readonly power: number
  readonly reflections: number
  readonly floor: boolean
}

/** Portable appearance only. No model, camera, filenames or image data. */
export interface Settings extends WireframeSettings {
  readonly version: 1
  readonly lighting: Lighting
  readonly material: MaterialSettings
  readonly studio: StudioSettings
  readonly toneMapping: 'neutral' | 'reinhard' | 'linear'
  readonly contrast: number
  readonly saturation: number
  readonly background: string | null
  readonly lut: ColorLUT | null
}
export type SettingsPatch = Partial<Omit<Settings,'lighting'|'material'|'studio'>> & {
  lighting?:LightingPatch
  material?:Partial<MaterialSettings>
  studio?:Partial<StudioSettings>
}

export type ControlPosition = 'top-left' | 'top' | 'top-right' | 'right' |
  'bottom-right' | 'bottom' | 'bottom-left' | 'left'
type Tool = 'open' | 'settings' | 'inspect' | 'reset' | 'help' | 'fullscreen' | 'wireframe' | 'solid' | 'textured' | 'maps'
export type Control = Tool | 'shading' | 'info' | 'view' | 'photos' | 'references'
export type Positions = Readonly<Partial<Record<Exclude<Control,'references'>, ControlPosition>> & {
  /** Follow the named tool. Fall back to the top left when it is unavailable. */
  references?: ControlPosition | Readonly<{relativeTo:Tool; side:'left'|'right'}>
}>

export interface Viewer extends Core {
  readonly positions: Positions
  /** Replace the layout overrides. Null restores the standard arrangement. */
  setPositions(positions: Positions | null): void
  /** Replace the independent stills. Null or an empty array removes the gallery. */
  setReferences(images: readonly Blob[] | null): Promise<void>
  readonly settings: Settings
  readonly hasBackgroundImage: boolean
  setSettings(patch: SettingsPatch): void
  resetSettings(): void
  exportSettings(): string
  importSettings(json: string): void
  setLUT(cube: string | null): void
  setBackgroundImage(image: Blob | null): Promise<void>
}

export interface CoreOptions {
  /** Optional local importers. Binary glTF is built in. */
  importers?: readonly ModelImporter[]
  /** Limit the longest side of uploaded textures. Set to 8192 for full size. */
  maxTextureSize?: number
  /** Core accepts wireframe appearance only. */
  appearance?: Partial<WireframeSettings>
  /** Override individual settings on the default three-light stage. */
  lighting?: LightingPatch
  /** A finite 700 ms arrival for a portrait loaded without a custom view. */
  entrance?: boolean
  /** Continue a released 3D drag briefly. Defaults to true unless motion is reduced. */
  inertia?: boolean
  /** Cap device pixel ratio. The backing store is also capped at four megapixels. */
  pixelRatio?: number
  /** Simplify lighting on software-rendered Android and other limited GPUs. */
  renderQuality?: RenderQuality
  /** Request multisample antialiasing on a new WebGL context. Defaults to true. */
  antialias?: boolean
  /** Reduce resolution during sustained slow motion. Defaults to touch and low-memory devices. */
  adaptiveQuality?: boolean
  /** One decoder on constrained devices, up to two on high-memory desktops. */
  imageConcurrency?: 1 | 2
  /** Only set when the caller owns the context and will also discard the canvas. */
  releaseContextOnDestroy?: boolean
  /** Set to 'focus' when the surrounding page scrolls. */
  wheel?: 'always' | 'focus'
  interactive?: boolean
  /** Reserved CSS pixels around the fitted view. The profile reflects the active framing. */
  padding?: (width: number, height: number, profile?: Profile) => Padding
  /** Receive channel thumbnails and on-demand source readers after a successful load. */
  mapPreviews?: (model: ModelInfo, tiles: ReadonlyMap<Channel, HTMLCanvasElement>, sources: MapSources) => void
  onChange?: (state: ViewerState) => void
  /** Canvas CSS pixels. The projected 3D pivot may be outside the canvas. */
  onFrame?: (view: { x: number; y: number; width: number; height: number; pivot?: { x: number; y: number } }) => void
}

export interface Core extends Navigation, ViewerState {
  readonly canvas: HTMLCanvasElement
  readonly clips: readonly Clip[]
  readonly canPlayAll: boolean
  readonly playback: Playback
  readonly morphs: readonly Morph[]
  readonly parts: readonly Part[]
  readonly inspection: Inspection
  readonly formats: readonly string[]
  setClip(index: number): void
  play(clip?: number): void
  /** Play non-overlapping animation tracks together, in file order. */
  playAll(): void
  pause(): void
  seek(seconds: number): void
  setSpeed(speed: number): void
  setLoop(loop: boolean): void
  restPose(): void
  setMorph(index: number, value: number): void
  resetMorphs(): void
  setPartVisible(index: number, visible: boolean): void
  setInspection(patch: InspectionPatch): void
  getUV(index: number, uvSet: number, includePreview?: boolean, channel?: Channel): UVLayout | null
  setDirection(direction: Direction): void
  /** Vertical angle in degrees at 1x zoom. Use 'auto' for the original framing. */
  setFOV(fov: FieldOfView): void
  readonly fov: FieldOfView
  readonly settings: WireframeSettings
  setSettings(patch: Partial<WireframeSettings>): void
  resetSettings(): void
  /** Selected 3D pivot. Defaults to 'auto' for each new model. */
  readonly center: Center
  /** Resolved pivot in GLB world coordinates, or null without a model. */
  readonly centerPoint: readonly [number, number, number] | null
  /** Change the 3D pivot without reloading geometry or moving a calibrated camera. */
  setCenter(center: Center): void
  readonly lighting: Lighting
  setLighting(patch: LightingPatch): void
  resetLighting(): void
  readonly frames: number
  readonly wireframe: WireReport | null
  load(input: ModelInput, options?: LoadOptions): Promise<ModelInfo>
  setMode(mode: Mode): void
  resize(): void
  destroy(): void
}
