<!-- SPDX-License-Identifier: Apache-2.0 -->
# Optional model formats

The base viewer reads self-contained GLB files. Import `formats.js` to accept other local model formats. It bundles the required Three.js addons. When copying files manually, keep the shared `three.js` module next to `formats.js`, `viewer.js` and `media.js`. You do not need a global `THREE`, an import map, a CDN or a conversion service.

```js
import { createViewer } from './dist/viewer.js'
import { formats } from './dist/formats.js'

const viewer = createViewer(document.querySelector('#model'), {
  importers: [formats],
  openFile: true,
})

async function showModel(modelFile, companionFiles = []) {
  return viewer.load(modelFile, { files: Array.from(companionFiles) })
}
```

Pass a `File` with its original extension. For bytes without a filename, use `await viewer.load(bytes, { format: 'obj', files })`. The host selects the main file. The `files` array may include that same `File` object. Inspect `viewer.formats` for the installed extensions. Call `viewer.destroy()` when removing the viewer.

## What survives import

| Input | Result and limits |
| --- | --- |
| GLB, glTF 2.0 | Local buffers and images, base64 data URIs, mesh names, morph targets, animation, skinning, glTF materials and extras. The importer repacks the original document and decodes EXT or KHR Meshopt compression. The viewer applies its usual [glTF feature checks](api.md). |
| OBJ with optional MTL | Meshes, groups, colors, UVs and supported maps. Select the referenced MTL and images together. Phong shininess becomes approximate roughness. Diffuse, normal, emissive and specular color textures can transfer. Separate opacity, height and displacement maps do not transfer. |
| FBX | Three.js FBX meshes, skinning, named blend shapes and supported animation clips. Use binary 7.x or ASCII 7.0 or later. Bake constraints and layered animation before export. Phong diffuse and normal maps can transfer. Separate `ShininessExponent` and `ReflectionFactor` textures do not transfer. [Large textures](#large-fbx-textures) can be reduced for preview. |
| BVH | A joint hierarchy framed at the first key. A parent transform follows horizontal travel to keep the figure visible. Use `createFormats({ bvhMotion: 'world' })` to see the original path on a fixed stage. The figure can then leave the frame. BVH contains no skin mesh and this preview does not retarget motion onto a model. |
| STL | ASCII or binary triangles and supported vertex colors. STL has no standard UVs or image textures. |
| PLY | ASCII and little- or big-endian binary triangles and quads, with vertex or face colors. Vertex-only input becomes points. Triangulate larger polygons first. Integer list counts may be 8, 16 or 32 bits, with at most 65,535 items per list. Use the separate media viewer for Gaussian splats. |
| VOX | MagicaVoxel 150 or 200, converted to colored polygon meshes. Voxel material effects and frame animation do not transfer. |
| DAE | Three.js COLLADA scene conversion with supported materials and animation. Supply referenced images. |
| 3MF | Packaged meshes and supported materials. Print settings and manufacturing instructions do not transfer. |
| USD, USDA, USDC, USDZ | Three.js USD scene conversion, including supported meshes, primitives and materials. A USDZ package must start with its root layer. Complex layer composition, renderer-specific shaders and external asset graphs can lose information. |
| ZIP | One supported model plus its local companion files. Preserve relative directories. Multiple main models, nested ZIPs and encrypted archives are unsupported. |

The non-glTF loaders build a temporary Three.js scene and serialize it to a self-contained GLB. This makes the same navigation, inspection and animation controls available after conversion. Texture images can be re-encoded. For faithful material editing or archival work, retain the original source. Three.js addon limitations still apply.

## Source polygons

For OBJ, FBX and PLY, `model.sourceTopology` reports the number of source `triangles`, `quads` and `ngons` (faces with five or more corners). The importer counts OBJ face records, FBX polygon terminators and PLY face lists before triangulation. A quad counts once here and normally contributes two triangles to `model.triangles`. Source counts describe the file's geometry records. The rendered triangle count can also include repeated instances.

The converted GLB carries these counts in `asset.extras.kfSourceTopology` when the importer can read them directly. The field is absent if the original topology is unknown. The viewer's wireframe pairing never changes these counts.

If an OBJ references an unavailable local MTL, the importer opens its geometry with default materials for the missing definitions. The converted asset records `missing-mtl` in `asset.extras.kfImportWarnings` and the viewer exposes a warning in `model.warnings`. To restore the materials, select the OBJ, MTL and referenced textures together. Missing maps referenced by an active material still produce a load error.

## Preview a SOG archive

Load Gaussian splats through the separate `media.js` entry. Its SOG reader accepts a single `.sog` ZIP with `meta.json` at the archive root and the named property images. The reader follows the published [PlayCanvas SOG v2](https://developer.playcanvas.com/user-manual/gaussian-splatting/formats/sog-v2/) and [SOG v3](https://developer.playcanvas.com/user-manual/gaussian-splatting/formats/sog/) layouts.

```js
import { createMediaViewer } from './dist/media.js'

const media = createMediaViewer(document.querySelector('canvas'))
await media.load(localSogFile)
// For an ArrayBuffer, pass { format: 'sog' } as the second argument.
// Call media.destroy() when removing the preview.
```

Use lossless WebP or 8-bit PNG. The reader restores positions, rotation, covariance, opacity, base color and the first three spherical harmonic bands. It honors the antialias flag and approximates 2D splats with a zero-thickness axis. The preview clamps v3 opacity to one and skips custom blind data and the fourth harmonic band. Browsers that premultiply WebP may lose some channel precision for translucent splats.

A SOG package may contain up to one million splats, with at most 32 × 1024² decoded table pixels and an 8192-pixel maximum edge. The ZIP limits below also apply. Unpacked directory trees and older SOG layouts are unsupported.

## Local files and resource use

- Pick all companions in one selection. For example, choose `head.obj`, `head.mtl`, `skin.png` and `normal.png`. A ZIP preserves directory structure if two textures share a filename.
- Relative paths resolve inside the supplied files. For a `File`, changing the display `name` leaves its actual path intact. Flat selections can match a unique basename. ZIP archives and directory selections require the correct relative path, even if a different folder contains a file with the same name.
- The resolver rejects missing files, absolute URLs, ambiguous names and traversal outside the selection. Some source loaders, including USD, can reduce a path to a filename before lookup. Supply only the files for this model. Nothing is fetched from a model-supplied address.
- Third-party readers can log metadata such as filenames and unrecognized lines to the browser console. For confidential inputs, disable console forwarding in the host or isolate the viewer in a frame without telemetry. Settings JSON includes any imported color lookup table. Check its contents and redistribution rights before sharing a preset.
- Use still PNG, JPEG, WebP or AVIF sidecars, subject to browser and source-loader support. Convert TGA, TIFF, EXR and unsupported image formats first. This module does not include Draco, KTX2/Basis or a general CAD kernel.
- When converting a non-glTF model, the importer checks the headers and pixel budget of every supplied PNG, JPEG, WebP and AVIF before parsing the scene. An unused image can still cause an import error. Include only the images the model needs.
- The combined selection and the generated GLB must each fit in 192 MiB. ZIP expansion is limited to 256 entries and 192 MiB. The viewer allows up to 4 million vertices, 12 million indices and 128 images, each at most 8192 pixels on its longest edge, with a combined budget of 96 × 1024² pixels. Additional parser checks limit declared counts, recursion and decoded array sizes.
- Import costs extra CPU and temporary memory. Parsing, texture conversion and export can briefly block the main thread. A replacement cancels pending work at asynchronous boundaries. Large assets on constrained devices benefit from pre-conversion to a self-contained GLB. These checks limit input sizes. They cannot guarantee a fixed memory footprint or sandbox the file parser.
- Allow local image URLs with `img-src blob: data:`. Meshopt uses embedded WebAssembly and requires `'wasm-unsafe-eval'` in an enforced `script-src` policy. Other formats do not require WebAssembly. Once the modules have loaded, import works with `connect-src 'none'`.

### Large FBX textures

The FBX importer checks image headers before decoding. It accepts up to 192 × 1024² source pixels across embedded maps and sidecars, with the same 128-image, 8192-pixel edge and 192 MiB file limits. This separate source budget allows a model with one 8192² map and three 4096² maps to pass inspection. The generated GLB must still meet the regular viewer limits.

The importer decodes only the images needed by converted materials, one at a time. It preserves aspect ratios and halves the shared maximum edge until the working set fits. Android and iOS devices, devices with a coarse primary pointer and those reporting at most 4 GiB of memory start at a 2048-pixel edge and 8 × 1024² output pixels total. Other devices start at 4096 pixels and 32 × 1024² output pixels. The browser may still need temporary storage for one full-resolution image.

The model's `warnings` include a message when the importer reduces a texture. Keep the original file for full-resolution work. The separate GPU texture limit can further reduce preview resolution during upload.

## Supply Draco and KTX2 decoders

Use `createFormats` once in place of the default `formats` object. The application owns the two optional codec functions, their licenses and any worker lifecycle. For example, a host with local implementations can pass them through a factory.

```js
import { createViewer } from './dist/viewer.js'
import { createFormats } from './dist/formats.js'

function mountModel(host, decodeDraco, transcodeKTX2) {
  const localFormats = createFormats({ decodeDraco, transcodeKTX2 })
  return createViewer(host, { importers: [localFormats] })
}
```

Both callbacks accept an object, may return a value or a promise, and receive an `AbortSignal` named `signal`. The `bytes` field is an independent `Uint8Array`. The callback can transfer its buffer to a worker.

- `decodeDraco({ bytes, attributes, indices, mode, signal })` receives one compressed primitive. Each `attributes` entry is keyed by glTF semantic such as `POSITION`. It includes the Draco attribute `id` and the glTF accessor's `count`, `type`, `componentType` and `normalized` flag. Optional `indices` supplies the same accessor fields without an ID. Return `{ attributes, indices }` with one packed typed array per requested semantic and an index array when requested. Match the component type exactly. For example, component type 5126 and type VEC3 require a `Float32Array` with three values per vertex. Leave normalized integers in integer storage.
- `transcodeKTX2({ bytes, width, height, signal })` receives one still 2D image. Return a `Uint8Array` with encoded PNG or WebP data of the same dimensions. Preserve straight alpha and the texture's intended channel values. Prefer lossless PNG for data maps. This conversion replaces the compressed texture and source mip chain with a regular browser image. Array textures, volumes and cubemaps are unsupported.

The importer prefers valid uncompressed fallbacks for optional Draco and Basis extensions. Required compressed data needs its corresponding callback. Check the original file and decoder capabilities before enabling these options. No Draco or Basis runtime is included. Codec tests use deterministic stand-ins to verify data exchange, cancellation and validation. Test actual compressed assets with the decoder you deploy.

## Add a private format

An importer declares lowercase extensions without leading dots. Its `load` method receives a `File`, `Blob` or `ArrayBuffer`, plus `{ name, format, files, signal }`. Return an `ArrayBuffer` containing a self-contained GLB. The viewer validates the result before displaying it.

```js
function customImporter(convertToGLB) {
  return {
    extensions: ['custommesh'],
    async load(input, { name, files, signal }) {
      signal.throwIfAborted()
      const bytes = input instanceof Blob ? await input.arrayBuffer() : input
      signal.throwIfAborted()
      const glb = await convertToGLB(bytes, { name, files, signal })
      signal.throwIfAborted()
      return glb
    },
  }
}
```

Register the returned object alongside `formats`. Use a converter you trust, bound its work and release temporary resources on success, cancellation and errors. Custom importer code runs with the host page's privileges. Keep file resolution local when offline operation or model confidentiality matters.
