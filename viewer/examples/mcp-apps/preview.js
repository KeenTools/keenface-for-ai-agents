// SPDX-License-Identifier: Apache-2.0
const partSize = 3 * 1024 ** 2

export const identifier = value => typeof value === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(value)

// Require canonical standard base64, including zero pad bits. Native decoders
// can accept whitespace, so check the alphabet separately on both paths.
export function decode(text) {
  if (typeof text !== 'string' || !text || text.length > 4 * 1024 ** 2 ||
      text.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(text)) throw Error()
  if (Uint8Array.fromBase64) return Uint8Array.fromBase64(text, { lastChunkHandling:'strict' })
  const raw = atob(text)
  if (btoa(raw) !== text) throw Error()
  const bytes = new Uint8Array(raw.length)
  for (let i=0; i<raw.length; i++) bytes[i] = raw.charCodeAt(i)
  return bytes
}

// Application-defined tool. Each response must describe exactly the range
// requested from the same authorized snapshot. Never follow a host-supplied
// cursor or accept a shorter part, even if the remaining length would fit.
export function chunks(grant) {
  const {selection,snapshot,total} = grant
  if (Object.keys(grant).length !== 3 || !identifier(selection) || !identifier(snapshot) ||
      !Number.isSafeInteger(total) || total < 28 || total > 96 * 1024 ** 2 || total % 4) throw Error()
  const parts = []
  let offset = 0
  const length = () => Math.min(total-offset,partSize)
  return {
    request() {
      return {name:'read_glb_preview_chunk',arguments:{selection,snapshot,total,offset,length:length()}}
    },
    accept(meta) {
      const size = length()
      if (!size || Object.keys(meta).length !== 6 || meta.selection !== selection ||
          meta.snapshot !== snapshot || meta.total !== total || meta.offset !== offset ||
          meta.length !== size || meta.glbBase64?.length !== 4*Math.ceil(size/3)) throw Error()
      const bytes = decode(meta.glbBase64)
      if (bytes.length !== size) throw Error()
      if (!offset) {
        const header = new DataView(bytes.buffer,bytes.byteOffset,12)
        if (header.getUint32(0,true) !== 0x46546c67 || header.getUint32(4,true) !== 2 ||
            header.getUint32(8,true) !== total) throw Error()
      }
      // The viewer accepts immutable Blobs. Release each encoded string and
      // temporary typed array without building a second full-size JS buffer.
      parts.push(new Blob([bytes]))
      offset += size
      if (offset === total) return new Blob(parts,{type:'model/gltf-binary'})
    },
  }
}
