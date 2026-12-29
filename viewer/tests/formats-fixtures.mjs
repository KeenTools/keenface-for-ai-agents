// SPDX-License-Identifier: Apache-2.0
import { deflateSync } from 'node:zlib'
import { zipSync } from 'three/addons/libs/fflate.module.js'
import { png } from '../model/pack.mjs'

// A single, original triangle in several file encodings. No downloaded models.
const text = source => Buffer.from(source)
const uint = value => {
  const b = Buffer.alloc(4)
  b.writeUInt32LE(value)
  return b
}
const join = (...buffers) => Buffer.concat(buffers)
const vertices = '0 0 0 1 0 0 0 1 0'
const obj = 'mtllib mats/paint.mtl\nv 0 0 0\nv 1 0 0\nv 0 1 0\nvt 0 0\nvt 1 0\nvt 0 1\nusemtl Blue\nf 1/1 2/2 3/3\n'
const polygons = [
  'mtllib missing.mtl', 'v 0 0 0', 'v 1 0 0', 'v 2 1 0', 'v 1 2 0', 'v 0 1 0',
  'usemtl Plain', 'f 1 2 3  # triangle', 'f 1 2 \\', '3 4', 'f -5 -4 -3 -2 -1',
].join('\n')
const mtl = 'newmtl Blue\nKd 1 1 1\nKs 0.1 0.3 1\nmap_Kd ../paint.png\nnorm ../normal.png\n'
const images = {
  'paint.png': png(2, 2, () => [0,64,200,255]),
  'normal.png': png(2, 2, () => [128,128,255,255]),
}
const bvh = [
  'HIERARCHY', 'ROOT Hips', '{', 'OFFSET 0 0 0',
  'CHANNELS 6 Xposition Yposition Zposition Zrotation Xrotation Yrotation',
  'JOINT Chest', '{', 'OFFSET 0 1 0', 'CHANNELS 3 Zrotation Xrotation Yrotation',
  'End Site', '{', 'OFFSET 0 1 0', '}', '}', '}', 'MOTION', 'Frames: 2',
  'Frame Time: 0.1', '0 0 0 0 0 0 0 0 0', '0 0 0 0 0 0 45 0 0',
].join('\n')
const ply = faces => [
  'ply', 'format ascii 1.0', 'element vertex 3', 'property float x', 'property float y',
  'property float z', 'property uchar red', 'property uchar green', 'property uchar blue',
  ...(faces ? ['element face 1', 'property list uchar int vertex_indices'] : []),
  'end_header', '0 0 0 255 0 0', '1 0 0 0 255 0', '0 1 0 0 0 255',
  ...(faces ? ['3 0 1 2'] : []), '',
].join('\n')
const stl = [
  'solid Sample', 'facet normal 0 0 1', 'outer loop', 'vertex 0 0 0', 'vertex 1 0 0',
  'vertex 0 1 0', 'endloop', 'endfacet', 'endsolid Sample',
].join('\n')
const vox = join(text('VOX '), uint(150), text('MAIN'), uint(0), uint(44),
  text('SIZE'), uint(12), uint(0), uint(1), uint(1), uint(1),
  text('XYZI'), uint(8), uint(0), uint(1), Buffer.from([0,0,0,2]))
const fbx = [
  '; FBX 7.4.0 project file', 'FBXHeaderExtension:  {', '\tFBXVersion: 7400', '}',
  'Objects:  {', '\tGeometry: 1, "Geometry::Triangle", "Mesh" {',
  '\t\tVertices: *9 {', '\t\t\ta: 0,0,0,1,0,0,0,1,0', '\t\t}',
  '\t\tPolygonVertexIndex: *3 {', '\t\t\ta: 0,1,-3', '\t\t}', '\t}',
  '\tModel: 2, "Model::Triangle", "Mesh" {', '\t}',
  '\tDeformer: 3, "Deformer::Face", "BlendShape" {', '\t}',
  '\tDeformer: 4, "SubDeformer::Smile", "BlendShapeChannel" {',
  '\t\tDeformPercent: 0', '\t\tFullWeights: *1 {', '\t\t\ta: 100', '\t\t}', '\t}',
  '\tGeometry: 5, "Geometry::Smile", "Shape" {',
  '\t\tIndexes: *1 {', '\t\t\ta: 2', '\t\t}',
  '\t\tVertices: *3 {', '\t\t\ta: 0,0.5,0', '\t\t}', '\t}',
  '\tAnimationStack: 6, "AnimStack::Expression", "" {', '\t}',
  '\tAnimationLayer: 7, "AnimLayer::Take", "" {', '\t}',
  '\tAnimationCurveNode: 8, "AnimCurveNode::DeformPercent", "" {', '\t}',
  '\tAnimationCurve: 9, "AnimCurve::Smile", "" {',
  '\t\tKeyTime: *2 {', '\t\t\ta: 0,46186158000', '\t\t}',
  '\t\tKeyValueFloat: *2 {', '\t\t\ta: 0,100', '\t\t}', '\t}', '}',
  'Connections:  {', '\tC: "OO",1,2', '\tC: "OO",2,0', '\tC: "OO",3,1',
  '\tC: "OO",4,3', '\tC: "OO",5,4', '\tC: "OO",7,6', '\tC: "OO",8,7',
  '\tC: "OP",8,4,"DeformPercent"', '\tC: "OP",9,8,"d|DeformPercent"', '}',
].join('\n')

// FBX 7.4 binary records use absolute end offsets. Test both direct and
// zlib-compressed arrays with a tiny file generated in memory.
function binaryFBX(quad = false) {
  const data = Buffer.alloc(4096)
  let p = 0
  const append = bytes => { data.set(bytes, p); p += bytes.length }
  const string = s => join(text('S'), uint(s.length), text(s))
  const id = n => join(text('L'), uint(n), uint(0))
  const array = (tag, values, compress) => {
    const raw = Buffer.from(values.buffer)
    const payload = compress ? deflateSync(raw) : raw
    return join(text(tag), uint(values.length), uint(+compress), uint(payload.length), payload)
  }
  function record(name, props, children) {
    const start = p
    const block = join(...props)
    append(join(uint(0), uint(props.length), uint(block.length), Buffer.from([name.length]), text(name), block))
    if (children) { children(); p += 13 }
    data.writeUInt32LE(p, start)
  }
  append(join(text('Kaydara FBX Binary  \0\x1a\0'), uint(7400)))
  record('Objects', [], () => {
    record('Geometry', [id(1), string('Triangle'), string('Mesh')], () => {
      const positions = quad ? [0,0,0,1,0,0,1,1,0,0,1,0] : [0,0,0,1,0,0,0,1,0]
      record('Vertices', [array('d', new Float64Array(positions), true)])
      record('PolygonVertexIndex', [array('i', new Int32Array(quad ? [0,1,2,-4] : [0,1,-3]), quad)])
      record('LayerElementUV', [id(0)], () => {
        record('MappingInformationType', [string('ByPolygonVertex')])
        record('ReferenceInformationType', [string('Direct')])
        record('UV', [array('d', new Float64Array(quad ? [0,0,1,0,1,1,0,1] : [0,0,1,0,0,1]), false)])
      })
    })
    record('Model', [id(2), string('Triangle'), string('Mesh')], () => {})
    record('Material', [id(3), string('Paint'), string('')], () => {
      record('ShadingModel', [string('Phong')])
    })
    record('Texture', [id(4), string('Diffuse'), string('')], () => {
      record('FileName', [string('paint.png')])
    })
    for (const [index, path] of ['paint.png', 'normal.png'].entries()) {
      record('Video', [id(5 + index), string(path), string('Clip')], () => {
        record('RelativeFilename', [string(path)])
        record('Content', [join(text('R'), uint(images[path].length), images[path])])
      })
    }
  })
  record('Connections', [], () => {
    record('C', [string('OO'), id(1), id(2)])
    record('C', [string('OO'), id(2), id(0)])
    record('C', [string('OO'), id(3), id(2)])
    record('C', [string('OP'), id(4), id(3), string('DiffuseColor')])
    record('C', [string('OO'), id(5), id(4)])
  })
  return data.subarray(0, p + 13 + 160)
}

const layer = [
  '#usda 1.0', 'def Mesh "Triangle" {', '  int[] faceVertexCounts = [3]',
  '  int[] faceVertexIndices = [0,1,2]', '  point3f[] points = [(0,0,0), (1,0,0), (0,1,0)]', '}',
].join('\n')
// A single cube in uncompressed USD crate 0.3. The root has one child,
// represented by a prim spec with an inline typeName token.
function crate() {
  const u64 = n => join(uint(n), uint(0))
  const tokens = text('\0Sample\0typeName\0Cube\0')
  const entries = {
    TOKENS: join(u64(4), u64(tokens.length), tokens),
    STRINGS: u64(0),
    FIELDS: join(uint(2), uint(3), uint(0x400b0000)),
    FIELDSETS: join(uint(0), uint(0xffffffff)),
    PATHS: join(u64(2), uint(0), uint(0), Buffer.from([1]), uint(1), uint(1), Buffer.from([0])),
    SPECS: join(uint(0), uint(1), uint(7), uint(1), uint(0), uint(6)),
  }
  const header = Buffer.alloc(88)
  header.write('PXR-USDC')
  header[9] = 3
  let offset = header.length
  const toc = [u64(Object.keys(entries).length)]
  for (const [name, data] of Object.entries(entries)) {
    const tag = Buffer.alloc(16)
    tag.write(name)
    toc.push(tag, u64(offset), u64(data.length))
    offset += data.length
  }
  header.writeUInt32LE(offset, 16)
  return join(header, ...Object.values(entries), ...toc)
}
const dae = '<COLLADA xmlns="http://www.collada.org/2005/11/COLLADASchema" version="1.4.1">' +
  '<asset><unit meter="1"/><up_axis>Y_UP</up_axis></asset><library_geometries><geometry id="geom">' +
  '<mesh><source id="points"><float_array id="values" count="9">' + vertices + '</float_array>' +
  '<technique_common><accessor source="#values" count="3" stride="3">' +
  '<param name="X" type="float"/><param name="Y" type="float"/><param name="Z" type="float"/>' +
  '</accessor></technique_common></source><vertices id="v"><input semantic="POSITION" source="#points"/>' +
  '</vertices><triangles count="1"><input semantic="VERTEX" source="#v" offset="0"/><p>0 1 2</p>' +
  '</triangles></mesh></geometry></library_geometries><library_visual_scenes><visual_scene id="main">' +
  '<node id="root"><instance_geometry url="#geom"/></node></visual_scene></library_visual_scenes>' +
  '<scene><instance_visual_scene url="#main"/></scene></COLLADA>'
const threeMF = zipSync({
  '_rels/.rels': text('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Target="/3D/3dmodel.model" Id="r1" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>' +
    '</Relationships>'),
  '3D/3dmodel.model': text('<model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">' +
    '<resources><object id="1" type="model"><mesh><vertices><vertex x="0" y="0" z="0"/>' +
    '<vertex x="1" y="0" z="0"/><vertex x="0" y="1" z="0"/></vertices>' +
    '<triangles><triangle v1="0" v2="1" v3="2"/></triangles></mesh></object></resources>' +
    '<build><item objectid="1"/></build></model>'),
})

export const examples = Object.entries({
  'triangle.obj': { 'triangle.obj': obj, 'mats/paint.mtl': mtl, ...images },
  'polygons.obj': { 'polygons.obj': polygons },
  'triangle.fbx': { 'triangle.fbx': fbx },
  'binary.fbx': { 'binary.fbx': binaryFBX() },
  'quad.fbx': { 'quad.fbx': binaryFBX(true) },
  'triangle.stl': { 'triangle.stl': stl },
  'triangle.ply': { 'triangle.ply': ply(true) },
  'points.ply': { 'points.ply': ply(false) },
  'motion.bvh': { 'motion.bvh': bvh },
  'voxel.vox': { 'voxel.vox': vox },
  'triangle.dae': { 'triangle.dae': dae },
  'triangle.3mf': { 'triangle.3mf': threeMF },
  'triangle.usda': { 'triangle.usda': layer },
  'cube.usdc': { 'cube.usdc': crate() },
  'triangle.usdz': { 'triangle.usdz': zipSync({ 'model.usda': text(layer) }, { level:0 }) },
}).map(([name, files]) => ({
  name,
  files: Object.entries(files).map(([key, data]) => [key, Buffer.from(data).toString('base64')]),
}))

export async function convertModels(inputs) {
  const { formats } = await import('./formats.js')
  const results = {}
  for (const { name, files } of inputs) {
    const local = files.map(([key, data]) => new File([Uint8Array.from(atob(data), c => c.charCodeAt(0))], key))
    try {
      const binary = await formats.load(local[0], {
        name, format: name.split('.').pop(), files: local, signal: new AbortController().signal,
      })
      results[name] = [...new Uint8Array(binary)]
    } catch (error) {
      results[name] = error.message
    }
  }
  return results
}
