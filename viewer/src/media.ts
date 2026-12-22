// SPDX-License-Identifier: Apache-2.0
import { identify } from './media/files'
import { create } from './media/viewer'

export type MediaFile = Blob | ArrayBuffer
export type MediaMap = 'baseColor' | 'normal' | 'roughness' | 'metallic' | 'occlusion' | 'orm' |
  'emissive' | 'height' | 'opacity' | 'environment'
export type MediaMaps = Partial<Record<MediaMap, MediaFile>>
export type MediaInput = MediaFile | MediaMaps
export interface MediaLoadOptions {
  name?: string
  /** File extension, without a period. Required for anonymous SPLAT, KSPLAT or SOG bytes. */
  format?: string
  /** Opt in to all SPZ points within the desktop budget. Large captures use base colors. */
  splatQuality?: 'auto' | 'full'
  /** Start this splat capture in fly mode. Does not affect subsequent loads. */
  camera?: MediaCameraPose
  signal?: AbortSignal
}

export interface MediaAppearance {
  readonly shape: 'sphere' | 'box' | 'cylinder' | 'plane'
  readonly tiling: number
  readonly metallic: number
  readonly roughness: number
  readonly occlusion: number
  readonly environment: number
  readonly exposure: number
  readonly performance: boolean
  readonly background: string
  readonly cameraMode: 'orbit' | 'fly'
  readonly horizonLock: boolean
}

export type MediaPoint = readonly [number, number, number]
export type MediaCameraPose = 'center' | {
  /** Eye position in the original capture coordinates. */
  readonly position: MediaPoint
  /** Nonzero view vector in the same axes, not a target point. */
  readonly direction: MediaPoint
  /** Nonzero reference vertical in capture coordinates. New loads default to +Y. */
  readonly up?: MediaPoint
  /** Vertical field of view in degrees, from 10 to 120. Defaults to 75. */
  readonly fov?: number
}
export interface MediaCamera {
  /** Position and custom pivot use the capture's original coordinates. */
  readonly position: MediaPoint
  readonly direction: MediaPoint
  /** Unit reference vertical, independent of pitch and roll. */
  readonly up: MediaPoint
  /** Vertical field of view in degrees. */
  readonly fov: number
  readonly pivot: MediaPoint | null
  /** Degrees around the line of sight. Zero while the horizon is locked. */
  readonly roll: number
}

export interface MediaInfo {
  readonly kind: 'panorama' | 'material' | 'splat'
  readonly format: string
  readonly name: string
  readonly bytes: number
  readonly width: number
  readonly height: number
  readonly maps: readonly MediaMap[]
  /** Total and currently drawn splats. Large captures refine after camera motion. */
  readonly count: number
  readonly visible: number
  /** The decoder selected a bounded preview and did not retain the full capture. */
  readonly previewOnly: boolean
}

export interface MediaError extends Error {
  readonly code: 'input' | 'format' | 'decode' | 'avif' | 'limit' | 'settings' | 'camera' | 'gpu' | 'lost' | 'disposed'
}

export interface MediaState {
  readonly model: MediaInfo | null
  /** Available for Gaussian splat captures. */
  readonly camera: MediaCamera | null
  readonly appearance: MediaAppearance
  readonly loading: boolean
  readonly error: MediaError | null
  readonly destroyed: boolean
}

export interface MediaOptions {
  appearance?: Partial<MediaAppearance>
  pixelRatio?: number
  wheel?: 'focus' | 'always'
  onChange?: (state: MediaState) => void
}

export interface MediaViewer {
  readonly state: MediaState
  load(input: MediaInput, options?: MediaLoadOptions): Promise<MediaInfo>
  setAppearance(patch: Partial<MediaAppearance>): void
  /** Enter fly mode at a capture pose, or look level from the fitted center. */
  setCamera(pose: MediaCameraPose): void
  /** Set this capture's reference vertical without moving the eye or changing modes. */
  setCameraUp(up: MediaPoint): void
  /** Use null for the automatic center. */
  setPivot(point: MediaPoint | null): void
  /** Fractions of the canvas width and height, measured from the top left. */
  pickPivot(x: number, y: number): boolean
  setRoll(degrees: number): void
  resize(): void
  reset(): void
  destroy(): void
}

/** Detect local media before handing an ordinary mesh or sidecar set to a model importer. */
export function identifyMedia(files: readonly File[] | FileList): Promise<MediaInput | undefined> {
  return identify(Array.from(files))
}

/** The host owns the canvas and its CSS size. No idle animation, network requests or external codecs. */
export function createMediaViewer(canvas: HTMLCanvasElement, options: MediaOptions = {}): MediaViewer {
  return create(canvas, options)
}
