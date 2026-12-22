// SPDX-License-Identifier: Apache-2.0
// Pass a PhotoViewer, the authorized GLB as local bytes and the camera data
// for that same head. Preserve source indices even when a photo is missing.
export async function showHead(viewer, {glb, cameras, raw=false}, photos=[], {photo}={}) {
  const model = await viewer.load(glb,{profile:'portrait', normalY:'up', format:'glb'})
  // This example owns the metallic scale. Reset it on a later PBR load.
  viewer.setSettings({material:{metallicScale:raw ? 0 : 1}})
  if (cameras && photos.length) {
    try {
      if (!Array.isArray(photos) || photos.length !== cameras.items?.length) {
        throw Error('Keep all photo slots, including gaps')
      }
      if (photo!==undefined && (!Number.isInteger(photo) || !cameras.items[photo] || !photos[photo])) {
        throw Error('The requested photo or camera is unavailable')
      }
      await viewer.setPhotos(cameras,photos,{view:'2d',photo})
      if (viewer.photoState.view === '2d') viewer.setWipe(.5)
    } catch (error) {
      if (error?.name === 'AbortError' || viewer.destroyed) throw error
      // The GLB is still usable if a photo or calibration is invalid.
      viewer.clearPhotos()
      return {model, photoError:error}
    }
  }
  return {model, photoError:null}
}
