// SPDX-License-Identifier: Apache-2.0
const thresholds = [260,700,1200,1800]
const margin = [12,16,24,32]
const edges = [8,12,16,20,28]
const units = (touch:boolean) => [touch?36:32,touch?44:40,48,56,68]

// If the next size couldn't hold an expanded rail at the breakpoint, wait
// until it fits that size too. Growing the host can then only reveal maps.
export function railHeight(count:number, styles:number, unit:number, separate=false) {
  const steps = units(unit===36 || unit===44)
  let required = 0
  for (let i=steps.indexOf(unit);i<steps.length;i++) {
    const u = steps[i], rim = 2*Math.round(u/12)+2
    const need = rim+12+(styles+1)*Math.round(u/10)+count*u+2*(edges[i]+(separate?0:u+rim)+2)
    if (required && need<=thresholds[i-1]-margin[i-1]) break
    required = need
  }
  return required
}

// Only the space supplied by the host selects a scale. A dock can change
// the space left for the rail, never the size of its buttons.
export function sizeControls(host:HTMLElement, root:HTMLElement, signal:AbortSignal, layout:()=>void) {
  const coarse = matchMedia('(pointer:coarse)')
  let level = -1, width = 0, height = 0, last = ''
  function update() {
    const full = root.matches(':fullscreen')
    const w = full ? window.innerWidth : width, h = full ? window.innerHeight : height
    const short = Math.min(w,h)
    if (!short) { level = -1; return }
    if (level<0) level = thresholds.filter(t=>short>=t).length
    else {
      while (level<4 && short>=thresholds[level]+margin[level]) level++
      while (level>0 && short<thresholds[level-1]-margin[level-1]) level--
    }
    const unit = units(coarse.matches)[level]
    if (last!==String(unit)) {
      last = String(unit)
      root.dataset.scale = ['compact','regular','medium','large','wide'][level]
      const sizes = {
        unit,edge:edges[level],font:[13,14,16,18,22][level],
        still:[unit,unit,72,88,108][level],gap:[6,8,16,22,28][level],
        pad:Math.round(unit/12),space:Math.round(unit/10),symbol:Math.round(unit*.52),
      }
      for (const [key,value] of Object.entries(sizes)) root.style.setProperty('--'+key,value+'px')
    }
    // The old dock can exceed a newly shrunken host. Its border box cannot
    // provide the next size without feeding back into ResizeObserver.
    if (root.hasAttribute('data-settings'))
      root.dispatchEvent(new CustomEvent('kfdocksize',{detail:[w,h]}))
    layout()
  }
  const observer = new ResizeObserver(entries=>{
    for (const entry of entries) if (entry.target===host) {
      width = entry.contentRect.width
      height = entry.contentRect.height
    }
    update()
  })
  observer.observe(host)
  observer.observe(root)
  coarse.addEventListener('change',update,{signal})
  document.addEventListener('fullscreenchange',update,{signal})
  signal.addEventListener('abort',()=>observer.disconnect(),{once:true})
}
