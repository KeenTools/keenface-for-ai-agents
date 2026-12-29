<!-- SPDX-License-Identifier: Apache-2.0 -->
# Model inspector

The optional inspector adds a dock to each viewer. An embed can use the same [viewer API](api.md) with its own controls. An [iframe](iframe.md) can enable the dock independently of remote commands.

## Add the dock

Serve the viewer and inspector modules and their stylesheets from the same build. Keep the shared `three.js` module next to `viewer.js`. The host element needs a nonzero width and height.

```html
<link rel="stylesheet" href="./viewer.css">
<link rel="stylesheet" href="./inspector.css">
<main id="stage" style="height:min(75vh,640px)"></main>
<script type="module" src="./app.js"></script>
```

```js
import { createViewer } from './viewer.js'
import { installInspector } from './inspector.js'

const host = document.querySelector('#stage')
const viewer = createViewer(host, { inspectorPanel: installInspector, openFile: true })
window.addEventListener('pagehide', event => {
  if (!event.persisted) viewer.destroy()
})
```

This example enables a local file picker. A host that supplies the model itself can omit `openFile` and pass a File or ArrayBuffer to `await viewer.load(model)`. Call `viewer.destroy()` when unmounting a component.

With a model loaded, select **Inspect model** or focus the canvas and press **I**. The dock opens beside the canvas in a wide widget and below it in a narrow one. In a short dock, pick a section from the header menu. The arrow keys, Home and End move between tabs. Escape clears a nonempty search first and then closes the dock. The inspector and Settings share the same space.

## Inspect the model

**Model** shows the file size, rendering quality, geometry, source textures, uploads and an estimate of GPU memory for the model textures. See [runtime behavior](runtime.md) for what this estimate includes. **Rendered triangles** counts triangles after conversion. A triangle-only GLB, glTF or STL shows the rendered face count and zero quads. For OBJ, FBX and PLY with original face counts, **Source faces** is the number of polygons. **Source triangles**, **Source quads** and **Source n-gons** describe the file before triangulation. A wireframe report can also list provided and inferred triangle pairs. Those counts describe hidden diagonals and cannot recover the source polygon records.

Search parts by name or material. Toggle individual parts, choose **Solo** to isolate one, or choose **Show all**. The **Display** reset shows all parts and turns off inspection effects. It leaves the camera and appearance settings alone.

**Shading** lists available materials and channels. **Unlit color** combines the base color factor, vertex color and color texture. **Geometry normals** shows camera-space directions without a normal texture. Both work on untextured triangle meshes.

Use **Wire overlay** to inspect edges, **UV checker** to spot texture stretching, **Explode** to separate parts and **Turntable** to rotate in either direction. Turntable speed is in degrees per second. A speed of zero stops it. For skinned models, **Skeleton** draws the rig and **Weights** blends the colors of all influencing bones in proportion to their weights. On animated rigid parts, **Skeleton** can show the moving node hierarchy even when no weights are present. The overlay marks individual joints as well as connections.

Selecting the wire overlay, checker or weight colors from the wireframe view switches to Material so the surface is visible. The checker and weight colors replace one another. Choosing a shading mode from the panel, toolbar or number keys clears both. In 3D use **W** to toggle lines over the selected map or material, **3** to view only the lines and **X** to separate parts. In a calibrated photo, **W** moves keyboard focus to the divider.

**Camera** offers front, back, left, right, top and bottom views. Turn off **Auto** to adjust the vertical field of view from 10° to 90° at 1× zoom. Turn **Auto** back on for automatic framing. The camera reset returns to the loaded view and its original field of view. In Photo Match, switch to **3D orbit** to use these controls. The calibrated 2D view uses its photo camera.

**Animation** lists the embedded clips. To try the controls with a generated model, run `npm start` and open [Expression Study](http://127.0.0.1:4173/?demo=expressions). Select a clip, play or pause, adjust the speed and toggle looping. When there are more than eight clips, **Search animations** filters the menu without changing the pose. Scrub or enter an exact time in **Seconds** to pause at that moment. The step buttons and timeline arrow keys move by 1/30 second regardless of the clip's sample rate.

**Play all** appears when at least two clips with positive duration can run together. Clips can move adjacent bones, including a parent and its child. Two clips targeting the same node are alternatives, even if one rotates the node and the other moves it. The viewer tries clips in file order, skips conflicts and starts with the first clip that has a compatible partner. For example, a full-body take followed by separate arm and leg takes plays the arm and leg together. Expand the clip count to see what the group contains. Search only affects the menu.

The longest clip sets the timeline. Shorter clips hold their final pose until the whole group loops. **Pause all** freezes the group. **Play all** resumes it or restarts it after the end. Selecting an individual clip returns to solo playback. **Rest pose** stops playback, leaves the group and restores the model's original transforms and weights. Playing, selecting or seeking a clip closes **Explode**. Separating parts pauses the animation in place.

```js
if (viewer.canPlayAll) {
  viewer.playAll()
  const { activeClips, clip } = viewer.playback
  const names = activeClips.map(i => viewer.clips[i].name)
  console.log(names, viewer.clips[clip].duration)
  viewer.pause()
  viewer.seek(0.75)
  viewer.play() // Resume the group. Use play(index) to start a single clip.
}
```

The [iframe host](iframe.md#message-reference) can read `canPlayAll` and `playback.activeClips` with `await preview.getState()` and start the group with `await preview.playAll()` when the child enables `data-controls`. Use `data-inspector` alone to keep control inside the frame. The optional [MCP Apps inspector](../examples/mcp-apps/README.md) provides the same local controls without sending clip names or playback state to the host.

**Shapes** displays named blendshapes, also called morph targets. Use the group filter, collapse a group or search by name. Search ignores case, spaces, dots, colons, underscores and hyphens. The dock uses supplied groups when present and recognizes common names for brows, eyes, cheeks, mouth, nose, jaw and tongue. Other targets remain accessible in **Other**.

Drag a slider or enter a value from 0 to 1. Editing pauses playback. A curved arrow restores one target, **Reset group** restores the whole group, and **Reset all** restores every target including filtered and paginated rows. Resets use the loaded weights. Playing a clip can change those weights again. Long part and target lists show 64 items per page.

## Read the UV layout

**UV** appears for triangles with texture coordinates. Choose a part and UV set. For a single part, the texture menu lists available channels for that UV set. Select a channel such as base color, roughness or normal RGB to compare the edges against its preview. Switching maps preserves zoom and pan. The **Texture** checkbox hides or restores the preview.

**Map transform** appears when the selected channel uses a glTF texture offset, scale or rotation. It starts enabled and applies the same mapping to the lines and measurements. Clear it to inspect the raw coordinates. Switching channels updates the coverage and overlap for that map. The layout measures the unit tile before wrapping or clamping.

Use **Outline only** to hide interior edges on a dense model. This keeps the outer boundaries of each part's UV charts. Opposite edges at exactly matching UV coordinates cancel even when the mesh has a normal seam or separate vertices. Touching charts can therefore share one outline. The coverage and overlap calculations still use every triangle.

**All parts** draws the chosen UV set across parts, including hidden ones. **First map per part** uses each part's first compatible channel, with base color first. Choose a specific channel to check that map across the whole model. Select one part to see its texture preview.

Only parts using the same source image with the same placement share a measurement group. Two different images can both use the entire tile with zero overlap. A part without the selected map gets a separate tile, so overlapping triangles within that part still count. Turning off **Map transform** shows raw coordinates and keeps the groups separate.

Use **+** and **−** to zoom, drag or use the arrow keys to pan, and press **Fit** or Home to return to the unit tile. On a touch screen, zoom first to pan vertically. At the initial scale, a vertical swipe scrolls the dock.

| Measurement | Meaning |
| --- | --- |
| Coverage | Percentage of the unit tile covered by at least one triangle |
| Overlap | Percentage of covered samples hit by more than one triangle, highlighted in orange |
| Outside tile | Triangles with at least one vertex outside the unit tile |
| Zero area | Triangles collapsed to a line or point in UV space |

Each group uses one 256 × 256 sample grid regardless of texture resolution. Coverage divides the total covered area by the area of all group tiles. Overlap divides the total area covered more than once within groups by the total covered area. For example, if one group covers its whole tile once and another covers one quarter twice, coverage is 62.5% and overlap is 20%. The orange overlay combines the highlighted areas of all groups.

Features smaller than a sample can be missed. UVs outside the unit tile are clipped for measurement. Repeated tiles are counted only where they intersect the unit tile.

To bound work in a small embed, layout drawing accepts up to 200,000 selected triangles. Estimates stop above 128 UV groups or four million triangle scanline visits across all groups. Select a smaller part to inspect a large model. Closing the dock or switching sections releases the active layout and preview. The dock requests no external resources and does not start playback or turntable motion on its own.
