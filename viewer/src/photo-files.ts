// SPDX-License-Identifier: Apache-2.0
import { calibrate, CalibrationError, type CameraSet } from './calibration'
import type { PhotoViewer } from './photo'

// Do not infer the order from the OS file list, timestamps or a partial
// set of bare numbers. Only an explicit zero makes bare indices unambiguous.
export async function openSet(viewer:PhotoViewer, files:File[], current:()=>boolean, load:PhotoViewer['load']) {
  const models = files.filter(f => viewer.formats.includes(f.name.split('.').pop()!.toLowerCase()))
  if (models.length === 1 && (files.length === 1 || !files.some(f => /\.json$/i.test(f.name)))) {
    await load(models[0],{files:files.filter(f=>f!==models[0])})
    return
  }
  const base = viewer.model
  const json = files.filter(f=>/\.json$/i.test(f.name))
  const photos = files.filter(f=>/\.(jpe?g|png|webp)$/i.test(f.name))
  if (!models.length && viewer.loading) throw new CalibrationError('busy')
  if ((!models.length && !base) || models.length>1 || json.length!==1 || !photos.length ||
      files.length!==models.length+1+photos.length) throw new CalibrationError('files')
  if (json[0].size>8*1024**2) throw new CalibrationError('json')
  let cameras:CameraSet
  try {
    const value = JSON.parse(await json[0].text())
    cameras = Object.hasOwn(value,'cameras') ? value.cameras : value
    if (!Array.isArray(cameras?.items)) throw new Error()
  } catch { throw new CalibrationError('json') }
  if (!current()) return
  const names = photos.map(f=>/^(photo[-_])?(\d+)\.(?:jpe?g|png|webp)$/i.exec(f.name))
  const explicit = !!names[0]?.[1]
  if (names.some(m=>!m || !!m[1]!==explicit) || (!explicit && !names.some(m=>Number(m![2])===0)))
    throw new CalibrationError('numbers')
  const sources: File[] = []
  for (const [index,file] of photos.entries()) {
    const i = Number(names[index]![2])
    if (!file.size || !cameras.items[i] || sources[i]) throw new CalibrationError('numbers')
    sources[i] = file
  }
  // Reject malformed input before replacing a working scene. The actual
  // projection will be fitted to the new GLB only after its successful load.
  cameras.items.forEach((value,i)=>{
    if (value !== null) calibrate(value,i,{scale:1,origin:[0,0,0]})
  })
  if (!models.length && (viewer.model !== base || viewer.loading)) throw new CalibrationError('busy')
  const model = models.length ? await load(models[0]) : base
  if (current() && model === viewer.model && !viewer.loading) await viewer.setPhotos(cameras,sources)
}
