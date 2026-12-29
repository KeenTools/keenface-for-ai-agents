// SPDX-License-Identifier: Apache-2.0

// Android can report a fine primary pointer when a mouse is connected.
// Keep the mobile texture budget even when the input method changes.
export function constrainedDevice() {
  const memory = (navigator as Navigator & {deviceMemory?:number}).deviceMemory
  return matchMedia('(pointer:coarse)').matches || /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
    (memory !== undefined && memory <= 4)
}
