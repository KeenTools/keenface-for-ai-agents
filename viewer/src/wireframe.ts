// SPDX-License-Identifier: Apache-2.0
import { ViewerError, type WireframeSettings } from './api'
import type { Display } from './port'

export const strokeDefaults = Object.freeze({wireframeOpacity:.72,wireframeWidth:1,wireframeAdaptive:true})
export const wireDefaults:WireframeSettings = Object.freeze({wireframeColor:null,...strokeDefaults})

export function color(value:string|null) {
  if (value===null) return null
  if (typeof value !== 'string' || !/^#[a-f0-9]{6}$/i.test(value)) throw new ViewerError('settings')
  return value.toLowerCase()
}

export function wireStyle({wireframeColor,wireframeOpacity,wireframeWidth,wireframeAdaptive}:WireframeSettings) {
  if (!Number.isFinite(wireframeOpacity) || wireframeOpacity<0 || wireframeOpacity>1 ||
      !Number.isFinite(wireframeWidth) || wireframeWidth<.25 || wireframeWidth>4 ||
      typeof wireframeAdaptive!=='boolean') throw new ViewerError('settings')
  return {wireframeColor:color(wireframeColor),wireframeOpacity,wireframeWidth,wireframeAdaptive}
}

// Keep the decoded color off the frame path. The rest of the settings
// snapshot can change independently of the visible strokes.
export function updateWire(display:Display, next:WireframeSettings) {
  const before = display.settings, wire = next.wireframeColor
  if (wire!==before.wireframeColor) {
    display.wire = wire ? [...[1,3,5].map(i=>parseInt(wire.slice(i,i+2),16)/255),1] : [0,0,0,0]
  }
  return wire!==before.wireframeColor || next.wireframeOpacity!==before.wireframeOpacity ||
    next.wireframeWidth!==before.wireframeWidth || next.wireframeAdaptive!==before.wireframeAdaptive
}
