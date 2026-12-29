// SPDX-License-Identifier: Apache-2.0
export function unpack(text) {
  return Uint8Array.fromBase64 ? Uint8Array.fromBase64(text) :
    Uint8Array.from(atob(text), c => c.charCodeAt(0))
}

export async function sample(study = false) {
  const packed = document.querySelector('#orbit')
  if (!packed) {
    const response = await fetch(study ? './expression-study.glb' : './orbit-35.glb', { credentials: 'omit', referrerPolicy: 'no-referrer' })
    if (!response.ok) throw new Error()
    return response.arrayBuffer()
  }
  const text = packed.textContent
  packed.remove()
  const bytes = unpack(text)
  const glb = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))
  const buffer = await new Response(glb).arrayBuffer()
  if (packed.dataset.encoding==='delta8-gzip') {
    const data = new Uint8Array(buffer)
    for (let i=8;i<data.length;i++) data[i]+=data[i-8]
  }
  return buffer
}
