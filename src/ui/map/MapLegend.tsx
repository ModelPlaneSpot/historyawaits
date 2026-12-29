import { CONTROL_COLOR, CONTROL_LABEL, MARKER, MARKER_GROUP_LABEL, MARKER_TYPES, type Control, type MarkerGroup } from '@/simulation/sim/ops'
import { useOpsStore } from '@/state/opsStore'
import { MarkerIcon } from './markerIcons'

const ORDER: MarkerGroup[] = ['ground', 'air', 'naval', 'international', 'humanitarian', 'territory', 'installation']
const CONTROLS = Object.keys(CONTROL_LABEL) as Control[]
const stripes = (c: string, deg: number, w: number, gap: number) => `repeating-linear-gradient(${deg}deg, ${c} 0, ${c} ${w}px, transparent ${w}px, transparent ${gap}px)`
/** The same patterns as on the map (opsLayer.ts). */
function pattern(c: Control): string {
  const x = CONTROL_COLOR[c]
  const base = '#5b7c5a'
  switch (c) {
    case 'national': return base
    case 'occupied': return `${stripes(x, 135, 1.6, 5)}, ${base}`
    case 'contested': return `${stripes(x, 135, 3, 6)}, ${base}`
    case 'rebel': return `${stripes(x, 135, 1.2, 5)}, ${stripes(x, 45, 1.2, 5)}, ${base}`
    case 'un_admin': return `${stripes(x, 45, 1.6, 5)}, ${base}`
    case 'annexed': return `${stripes(x, 180, 1.4, 6)}, ${base}`
    case 'dmz': return `${stripes(x, 90, 1.4, 6)}, ${base}`
    default: return `radial-gradient(${x} 1.2px, transparent 1.6px) 0 0/6px 6px, ${base}`
  }
}

/** Every symbol and pattern of the map, in groups. */
export function MapLegend() {
  const open = useOpsStore((s) => s.panel === 'legend')
  const set = useOpsStore((s) => s.set)
  if (!open) return <button className="map-legend-open" onClick={() => set({ panel: 'legend' })}>Legend</button>
  return (
    <div className="map-legend map-legend-full" role="region" aria-label="Map legend">
      <div className="map-legend-head"><strong>Legend</strong><button onClick={() => set({ panel: null })} aria-label="Close the legend">✕</button></div>
      <details open>
        <summary>Colours of the map</summary>
        <div className="map-legend-row"><span className="map-legend-swatch" style={{ background: '#5B7C5A', outline: '2px solid #e2b23c', outlineOffset: 1 }} />Your country</div>
        <div className="map-legend-row"><span className="map-legend-swatch" style={{ background: '#5B7C5A', outline: '2px dashed #c0392b', outlineOffset: 1 }} />At war</div>
        <div className="map-legend-row"><span className="map-legend-line" />Front line</div>
        <div className="map-legend-row"><span className="map-legend-line quiet" />Front line during a ceasefire</div>
        {CONTROLS.map((c) => <div key={c} className="map-legend-row"><span className="map-legend-swatch" style={{ background: pattern(c) }} />{CONTROL_LABEL[c]}</div>)}
      </details>
      {ORDER.map((g) => (
        <details key={g} open={g === 'ground'}>
          <summary>{MARKER_GROUP_LABEL[g]}</summary>
          {MARKER_TYPES.filter((t) => MARKER[t][1] === g).map((t) => (
            <div key={t} className="map-legend-row map-legend-marker"><MarkerIcon type={t} size={22} /><span><b>{MARKER[t][0]}</b><small>{MARKER[t][2]}</small></span></div>
          ))}
        </details>
      ))}
      <p className="map-legend-note">The small flag shows whose it is. A number means several markers in one place: click it, or zoom in.</p>
    </div>
  )
}
