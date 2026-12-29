import type { MarkerType } from '@/simulation/sim/ops'
import { colorOf, GLYPH, isRound } from './markerGlyphs'

/** One symbol of the map, for the legend and the panels. */
export function MarkerIcon({ type, size = 20 }: { type: MarkerType; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="-5 -5 34 34" aria-hidden="true" className="mk-icon">
      <rect x="-4" y="-4" width="32" height="32" rx={isRound(type) ? 16 : 6} fill={colorOf(type)} stroke="#0c1418" strokeWidth="1.5" />
      {GLYPH[type].map(([m, d], i) => <path key={i} d={d} transform="translate(12 12) scale(0.82) translate(-12 -12)" fill={m === 'F' ? '#fff' : 'none'} stroke={m === 'S' ? '#fff' : 'none'} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />)}
    </svg>
  )
}
