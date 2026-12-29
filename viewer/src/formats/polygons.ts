// SPDX-License-Identifier: Apache-2.0
import { unzlibSync } from 'three/addons/libs/fflate.module.js'
import { limits } from '../api'
import { budget, requireInput } from './files'

// Source faces are counted before any loader triangulates or duplicates them.
// Never infer source edges from the renderer's triangle pairing.
export class SourceInfo {
  missingMTL = false
  texturesResized = false
  private readonly counts = { triangles: 0, quads: 0, ngons: 0 }
  private complete = true
  private corners = 0

  face(size: number) {
    if (size === 3) this.counts.triangles++
    else if (size === 4) this.counts.quads++
    else if (size > 4) this.counts.ngons++
    else this.complete = false
  }

  // FBX ends each polygon by storing the complement of its last vertex index.
  private index(value: number) {
    this.corners++
    if (value < 0) {
      this.face(this.corners)
      this.corners = 0
    }
  }

  asciiFBX(source: string) {
    const header = /\s*\*(\d+)\s*\{\s*a\s*:/y
    const token = /\s*([+-]?\d+)\s*([,}])/y
    for (const match of source.matchAll(/^[ \t]*PolygonVertexIndex[ \t]*:/gm)) {
      header.lastIndex = match.index + match[0].length
      const record = header.exec(source)
      if (!record) { this.complete = false; break }
      const n = budget(Number(record[1]), limits.vertices)
      token.lastIndex = header.lastIndex
      for (let i = 0; i < n; i++) {
        const part = token.exec(source)
        if (!part || part[2] !== (i === n - 1 ? '}' : ',')) { this.complete = false; return }
        const value = Number(part[1])
        if (!Number.isSafeInteger(value)) { this.complete = false; return }
        this.index(value)
      }
      if (this.corners) { this.complete = false; return }
    }
  }

  binaryFBX(bytes: Uint8Array, count: number, compressed: boolean) {
    const size = budget(count, limits.vertices) * 4
    const data = compressed ? unzlibSync(bytes, { out: new Uint8Array(size + 1) }) : bytes
    requireInput(data.byteLength === size)
    const view = new DataView(data.buffer, data.byteOffset, size)
    for (let p = 0; p < size; p += 4) this.index(view.getInt32(p, true))
    if (this.corners) this.complete = false
  }

  unknown() { this.complete = false }

  extras() {
    const known = this.complete && Object.values(this.counts).some(Boolean)
    const warnings = []
    if (this.missingMTL) warnings.push('missing-mtl')
    if (this.texturesResized) warnings.push('fbx-textures-resized')
    if (!known && !warnings.length) return
    return {
      ...(known && { kfSourceTopology: this.counts }),
      ...(warnings.length > 0 && { kfImportWarnings: warnings }),
    }
  }
}
