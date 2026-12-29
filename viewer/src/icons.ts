// SPDX-License-Identifier: Apache-2.0
// All paths are static. Never append model names or file data to this markup.
const symbols = {
  open: '<path d="M3 18.5v-13A1.5 1.5 0 0 1 4.5 4h5L12 7h6a2 2 0 0 1 2 2v1"/><path d="M3 18.5 5.7 11H22l-2.6 7.6a2 2 0 0 1-1.9 1.4H4.4A1.4 1.4 0 0 1 3 18.5Z"/>',
  inspect: '<path d="m12 2 9 5v10l-9 5-9-5V7zM3 7l9 5 9-5M12 12v10M7.5 4.5l9 5"/>',
  enter: '<path d="M14.5 9.5 21 3m-7 0h7v7M9.5 14.5 3 21m7 0H3v-7"/>',
  exit: '<path d="M21 3l-6.5 6.5m0-7v7h7M3 21l6.5-6.5m-7 0h7v7"/>',
  help: '<circle cx="12" cy="12" r="9.3"/><path d="M9.1 9a3 3 0 1 1 4.4 2.65c-1.2.65-1.5 1.1-1.5 2.15m0 2.9v.2"/>',
  reset: '<path d="M8 3H4.5A1.5 1.5 0 0 0 3 4.5V8m13-5h3.5A1.5 1.5 0 0 1 21 4.5V8M3 16v3.5A1.5 1.5 0 0 0 4.5 21H8m13-5v3.5a1.5 1.5 0 0 1-1.5 1.5H16"/><rect x="8" y="8" width="8" height="8" rx="1.5"/>',
  plus: '<path d="M5 12h14M12 5v14"/>',
  minus: '<path d="M5 12h14"/>',
  maps: '<path d="M2.5 7.5 12 2.8l9.5 4.7L12 12.3zM2.5 12l9.5 4.8 9.5-4.8m-19 4.5 9.5 4.7 9.5-4.7"/>',
  wireframe: '<circle cx="12" cy="12" r="9.6"/><ellipse cx="12" cy="12" rx="5.4" ry="9.6"/><path d="M12 2.4v19.2M2.4 12h19.2M4.1 6.6Q12 10 19.9 6.6M4.1 17.4Q12 14 19.9 17.4"/>',
  close: '<path d="m6 6 12 12M6 18 18 6"/>',
  arrow: '<path d="M12 20V4m-6.5 6.5L12 4l6.5 6.5"/>',
  warning: '<path d="M10.3 4.3a2 2 0 0 1 3.4 0l8.1 14a1.8 1.8 0 0 1-1.6 2.7H3.8a1.8 1.8 0 0 1-1.6-2.7zM12 9v5m0 3v.1"/>',
}

export type Icon = keyof typeof symbols
export function icon(key: Icon) {
  return `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.75"
    stroke-linecap="round" stroke-linejoin="round">${symbols[key]}</svg>`
}
