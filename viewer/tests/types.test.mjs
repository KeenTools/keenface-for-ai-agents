// SPDX-License-Identifier: Apache-2.0
import test from 'node:test'
import { strict as assert } from 'node:assert'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtemp, copyFile, writeFile, unlink, rmdir } from 'node:fs/promises'
import ts from 'typescript'

test('standalone declarations type-check in a clean ESM consumer with no dependencies', async () => {
  const dir = await mkdtemp(join(tmpdir(),'viewer-types-'))
  const entries = ['photo.d.ts','photo-decode.d.ts','calibration.d.ts','photo.js','viewer.d.ts','core.d.ts','api.d.ts',
    'viewer.js','core.js','settings.d.ts','settings.js','inspector.d.ts','formats.d.ts','media.d.ts']
  const source = join(dir,'consumer.mts')
  try {
    for (const name of entries) await copyFile(join('dist',name),join(dir,name))
    await writeFile(join(dir,'package.json'),JSON.stringify({ type:'module', private:true, license:'Apache-2.0' }))
    await writeFile(source,`
      import { type Center as Pivot, type LoadOptions, type WireframeSettings } from './core.js'
      import { createViewer, createCore, type Center, type Mode, type Orbit, type LightingPatch, type Lighting, type Light, ViewerError, limits } from './viewer.js'
      import { createPhotoViewer, type Center as PhotoCenter, type CameraSet, type HeadCameras, type MapSources, type PhotoState } from './photo.js'
      import { mountSettings } from './settings.js'
      import { installInspector } from './inspector.js'
      import { formats, createFormats } from './formats.js'
      import { createMediaViewer, identifyMedia } from './media.js'
      import type { ModelImporter, Inspection, RenderQuality, MaterialSettings } from './viewer.js'
      const local:ModelImporter = createFormats({
        async transcodeKTX2({bytes,width,height,signal}) {
          signal.throwIfAborted()
          return new Uint8Array(width*height)
        },
      })
      const portable = createViewer(document.body,{importers:[formats],inspectorPanel:installInspector,
        renderQuality:'auto',maxTextureSize:2048,adaptiveQuality:true})
      const quality:RenderQuality = portable.model?.quality ?? 'auto'
      const inspect:Inspection = portable.inspection
      portable.setInspection({wireOverlay:true,turntable:20})
      portable.setDirection('front')
      portable.setFOV(40)
      portable.setMorph(0,.5)
      portable.play(0)
      if (portable.canPlayAll) portable.playAll()
      const active:readonly number[]|undefined = portable.playback.activeClips
      // @ts-expect-error The viewer owns group membership.
      portable.playback.activeClips?.push(2)
      // @ts-expect-error Play all takes no user-supplied list.
      portable.playAll([0,2])
      portable.restPose()
      portable.setSettings({material:{normalStrength:1,scatterMix:.7}})
      const effects:MaterialSettings = portable.settings.material
      portable.load(new File([],'scene.gltf'),{format:'gltf',files:[],specularChannel:'red'})
      // @ts-expect-error Reject unsupported quality names.
      createViewer(document.body,{renderQuality:'fast'})
      // @ts-expect-error Measured availability belongs to the loaded scene.
      inspect.hasSkeleton = true
      const media = createMediaViewer(document.createElement('canvas'))
      media.setAppearance({shape:'cylinder',tiling:2})
      identifyMedia([]).then(input=>input && media.load(input))
      media.destroy()
      const cameraSet: HeadCameras = {items:[null,{ photo:1, image_size:[640,480],
        intrinsics:{fx:400,fy:420,cx:320,cy:240},
        camera_to_world:[[1,0,0,0],[0,1,0,0],[0,0,1,5],[0,0,0,1]],
      }]}
      const modern:CameraSet = cameraSet
      const references = [new File([],'sample.png'),new Blob()] as const
      const compare = createPhotoViewer(document.body,{transitions:false,settingsPanel:mountSettings,view:'2d',references,
        appearance:{wireframeOpacity:0,wireframeWidth:2.5,wireframeAdaptive:true},
        positions:{view:'top',photos:'bottom',maps:'right',reset:'top-right',references:{relativeTo:'reset',side:'left'}},
        mapPreviews(_,tiles,sources) {
          const gallery:MapSources = sources
          const maps = gallery.get('baseColor')
          const image:HTMLCanvasElement | undefined = maps?.at(0) ?? tiles.get('baseColor')
          const detail:HTMLCanvasElement | undefined = maps?.at(0,1024)
          // @ts-expect-error The maximum edge is a pixel count.
          maps?.at(0,'1024')
          // @ts-expect-error Descriptors are immutable.
          if (maps) maps.count = 0
        },
        onSettingsChange(settings) { const version:1 = settings.version }})
      if (compare.canPlayAll) compare.playAll()
      compare.setPositions({...compare.positions,shading:'left',wireframe:'bottom-left'})
      const replaced:Promise<void> = compare.setReferences(references)
      compare.setReferences(null)
      compare.setPositions({references:'right'})
      // @ts-expect-error References accept local Blobs only.
      compare.setReferences(['sample.png'])
      // @ts-expect-error Relative placement requires a tool.
      compare.setPositions({references:{relativeTo:'photos',side:'left'}})
      // @ts-expect-error The reference cannot be relative to itself.
      compare.setPositions({references:{relativeTo:'references',side:'right'}})
      // @ts-expect-error Only the reference control accepts a relative placement.
      compare.setPositions({reset:{relativeTo:'help',side:'right'}})
      compare.setPositions(null)
      // @ts-expect-error The wipe is attached to the split.
      compare.setPositions({wipe:'top-left'})
      // @ts-expect-error Only the eight outside anchors are supported.
      compare.setPositions({open:'center'})
      compare.setPhotos({...modern,sourceInfo:true})
      compare.load(new Blob(),{normalY:'up'})
      // @ts-expect-error Unknown normal convention.
      compare.load(new Blob(),{normalY:'sideways'})
      const status: PhotoState = compare.photoState
      compare.setPhotos(cameraSet,[null,new Blob()],{thumbnails:false,available:[1],view:'3d'})
      compare.setSettings({toneMapping:'reinhard',wireframeColor:'#f86920',lighting:{key:{distance:6}}})
      compare.setLUT(null)
      compare.setBackgroundImage(new Blob())
      const restored:string = compare.exportSettings()
      compare.importSettings(restored)
      // @ts-expect-error The portable state has no image or URL fields.
      compare.setSettings({image:'test.png'})
      // @ts-expect-error The color settings are immutable.
      compare.settings.contrast = 0
      compare.setPhotos(cameraSet,async (photo,signal)=>{signal.throwIfAborted();return new ArrayBuffer(photo)})
      compare.selectPhoto(1)
      compare.setWipe(status.wipe)
      compare.setView('3d')
      compare.clearPhotos()
      // @ts-expect-error A URL is never a photo source.
      compare.setPhotos(cameraSet,[null,'https://invalid.example'])
      // @ts-expect-error Readonly snapshots never change the camera.
      status.photos[0] = 8
      compare.destroy()
      const api = createViewer(document.body, { controls:true, openFile:true, branded:false, entrance:true, references })
      api.setReferences([])
      api.setPositions({fullscreen:'top-right',settings:'top-left',info:'bottom-right',help:'right'})
      const patch: LightingPatch = {key:{distance:8,azimuth:20},ambient:0.15}
      const core = createCore(document.createElement('canvas'),{lighting:patch,mapPreviews(_,tiles){tiles.get('normal')},
        appearance:{wireframeColor:null,wireframeOpacity:.5,wireframeAdaptive:false},
        onFrame({pivot}) { const x:number | undefined = pivot?.x }})
      const stroke:WireframeSettings = core.settings
      if (core.canPlayAll) core.playAll()
      core.setSettings({wireframeWidth:2,wireframeAdaptive:true})
      api.setSettings(stroke)
      compare.setSettings({wireframeOpacity:api.settings.wireframeOpacity})
      core.resetSettings()
      // @ts-expect-error The core has no background editor.
      core.setSettings({background:'#ffffff'})
      // @ts-expect-error Frozen snapshots are read-only.
      stroke.wireframeWidth = 2
      // @ts-expect-error Adaptation requires a boolean.
      compare.setSettings({wireframeAdaptive:1})
      // @ts-expect-error Width is a multiplier.
      api.setSettings({wireframeWidth:'1px'})
      const pivot:Pivot = [1,2,3] as const
      // @ts-expect-error The renderer has no reference gallery.
      core.setReferences(references)
      const options:LoadOptions = {center:pivot}
      const selection:Center = core.center
      const point:readonly [number,number,number] | null = api.centerPoint
      const photoCenter:PhotoCenter = compare.center
      core.setCenter('origin')
      api.load(new Blob(),options)
      api.setCenter(photoCenter)
      compare.setCenter(point ?? 'auto')
      // @ts-expect-error The pivot requires exactly three world coordinates.
      core.load(new Blob(),{center:[1,2]})
      // @ts-expect-error Unknown center mode.
      api.setCenter('local')
      // @ts-expect-error Use the setter to choose the orbit center.
      compare.center = selection
      // @ts-expect-error A resolved point is read-only.
      if (point) point[0] = 4
      // @ts-expect-error A pivot belongs to a model, never a portable preset.
      api.setSettings({center:pivot})
      const saved: Lighting = core.lighting
      const key: Light = saved.key
      core.setLighting({fill:{color:key.color}})
      api.setLighting(saved)
      api.importSettings(restored)
      api.resetSettings()
      api.resetLighting()
      // @ts-expect-error A snapshot is read-only.
      saved.rim.shadow = 1
      // @ts-expect-error A lamp cannot be a scalar.
      core.setLighting({fill:2})
      core.load(new ArrayBuffer(0), {profile:'portrait',primitives:[{
        mesh:0,primitive:1,surface:'eye',quadPairs:new Uint32Array([0,1]),
      }]})
      if (core.wireframe?.fallback) core.setMode('solid')
      const m: Mode = 'normalRGB'
      if (api.model?.modes.includes(m)) core.setMode(m)
      const orbit: Orbit | null = api.camera
      if (orbit && api.model && api.model.bytes > limits.file) throw new ViewerError('limit')
      // @ts-expect-error URL strings are never accepted by load.
      api.load('https://invalid.example/')
      api.destroy()
    `)
    for (const module of [ts.ModuleKind.ESNext,ts.ModuleKind.NodeNext]) {
      const program = ts.createProgram([source], {
        module, target:ts.ScriptTarget.ES2022, noEmit:true, skipLibCheck:false, strict:true, types:[],
        moduleResolution:module===ts.ModuleKind.ESNext ? ts.ModuleResolutionKind.Bundler : ts.ModuleResolutionKind.NodeNext,
        lib:['lib.es2022.d.ts','lib.dom.d.ts','lib.dom.iterable.d.ts'],
      })
      assert.deepEqual(ts.getPreEmitDiagnostics(program).map(d=>d.messageText),[])
    }
  } finally {
    await Promise.allSettled([...entries,'consumer.mts','package.json'].map(name=>unlink(join(dir,name))))
    await rmdir(dir)
  }
})
