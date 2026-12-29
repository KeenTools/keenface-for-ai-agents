// SPDX-License-Identifier: Apache-2.0
import type { Camera } from './camera'
import type { Core, WireframeSettings } from './api'
import type { Scene } from './scene'

/** The optional photo entry point supplies a second camera for the same scene.
 * Neither a scene nor a GPU resource crosses the public API. */
export type Pose = ReturnType<Camera['matrices']> & { offset?: Float32Array; overlay?: boolean }
/** Widgets share their full settings snapshot with the renderer. */
export const displayPort = Symbol()
export interface Display {
  settings: WireframeSettings
  material?: import('./api').MaterialSettings
  studio?: import('./api').StudioSettings
  wire?: number[]
  grade?: number[]
  table?: import('three').Data3DTexture
  prepareTable?: (table:import('three').Data3DTexture)=>void
  min?: readonly number[]
  max?: readonly number[]
}
export const cameraPort = Symbol()
export interface CameraPort {
  active: boolean
  readonly zoom: number
  layout?(): void
  openFiles(files: File[], current: () => boolean, load: Core['load']): Promise<void>
  mounted(scene: Pick<Scene, 'origin' | 'scale'>, restoring: boolean, pose?: Pose): void
  frame(width: number, height: number, orbit: Pose): Pose
  /** Capture the registered frame before discard. False cancels the fade. */
  capture?(): boolean
  render?(): void
  move?(): void
  stop?(): void
  touch?(event:PointerEvent): void
  wheel?(event:WheelEvent): void
}
