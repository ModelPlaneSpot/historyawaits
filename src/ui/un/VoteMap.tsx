import { useEffect, useMemo, useState } from 'react'
import { geoNaturalEarth1, geoPath } from 'd3-geo'
import type { WorldState } from '@/domain/schemas'
import { blocName, nameOf, powerOf } from '@/simulation/sim/order'
import { isAlive } from '@/igpt/context'
import { resolveEntityIdForAdmin0, type Admin0Feature } from '../map/geoLookup'
import { loadAdmin0 } from '../map/admin0'
import { VOTE_WORD, type Ballot, type Tally } from './hallData'

const W = 1000
const H = 500
const COLOR: Record<Ballot, string> = { yes: '#3f9e6d', no: '#c94a3a', abstain: '#d1a43a', absent: '#5f7078' }
/** Overseas lands that vote with the country they belong to. */
const PART_OF: Record<string, string> = { Greenland: 'DNK', 'New Caledonia': 'FRA', 'Puerto Rico': 'USA', 'Faeroe Is.': 'DNK', 'Falkland Is.': 'GBR' }
const BLOC = ['#4d86c5', '#c94a3a', '#8a63b8', '#d1a43a', '#3f9e6d', '#c06a96']

/** How the world votes, or which camp each country belongs to. */
export function VoteMap({ state, tally, selected, pick }: { state: WorldState; tally: Tally | null; selected: string | null; pick: (id: string) => void }) {
  const [features, setFeatures] = useState<Admin0Feature[] | null>(null)
  const [mode, setMode] = useState<'vote' | 'bloc'>('vote')
  const [over, setOver] = useState<string | null>(null)
  useEffect(() => { let on = true; loadAdmin0().then((f) => on && setFeatures(f), () => on && setFeatures([])); return () => { on = false } }, [])
  const draw = useMemo(() => {
    const p = geoNaturalEarth1().fitExtent([[4, 4], [W - 4, H - 4]], { type: 'Sphere' })
    const path = geoPath(p)
    const shapes = (features ?? []).map((f) => { const b = path.bounds(f); return { id: resolveEntityIdForAdmin0(f) ?? PART_OF[f.properties.name] ?? null, d: path(f) ?? '', small: (b[1][0] - b[0][0]) * (b[1][1] - b[0][1]) < 14 } })
    const drawn = new Set(shapes.filter((s) => !s.small).map((s) => s.id))
    // Islands and city states get a dot of their own.
    const dots = Object.values(state.entities).filter((e) => !drawn.has(e.id)).map((e) => ({ id: e.id, at: p([e.latlng[1], e.latlng[0]]) })).filter((x) => x.at)
    return { shapes, dots }
  }, [features, state.entities])
  const poles = (state.sim?.order?.poles ?? []).map((x) => x.id)
  const votes = mode === 'vote' && !!tally
  const colour = (id: string | null): string => {
    if (!id || !state.entities[id] || !isAlive(state.entities[id])) return '#1c262b'
    if (votes) { const v = tally.by.get(id); return v ? COLOR[v] : '#2c3b43' }
    if (mode === 'vote') return '#2c3b43'
    const b = powerOf(state, id)?.bloc
    return b ? BLOC[Math.max(0, poles.indexOf(b)) % BLOC.length] : '#5f7078'
  }
  const says = (id: string) => { const v = tally?.by.get(id); return `${nameOf(state, id)}: ${mode === 'bloc' ? blocName(state, powerOf(state, id)?.bloc ?? null) : v ? `${tally!.cast ? '' : 'expected, '}${VOTE_WORD[v].toLowerCase()}` : 'has no vote on this'}` }
  const bind = (id: string | null) => (id && state.entities[id] ? { onClick: () => pick(id), onMouseEnter: () => setOver(id), onMouseLeave: () => setOver(null), className: selected === id ? 'on' : undefined, 'data-id': id } : {})
  return (
    <div className="vm">
      <div className="hub-row"><button className="hub-btn" aria-pressed={mode === 'vote'} onClick={() => setMode('vote')}>Votes</button><button className="hub-btn" aria-pressed={mode === 'bloc'} onClick={() => setMode('bloc')}>Diplomatic camps</button><span className="hub-muted">{over ? says(over) : mode === 'vote' ? (tally ? (tally.cast ? 'As cast' : 'Nobody has voted yet: this is how countries would vote today') : 'No draft to show') : 'Whom each country stands closest to'}</span></div>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="World voting map">
        <rect width={W} height={H} rx="6" fill="#0e191e" />
        {draw.shapes.map((s, i) => <path key={i} d={s.d} fill={colour(s.id)} {...bind(s.id)} />)}
        {draw.dots.map((s) => <circle key={s.id} cx={s.at![0]} cy={s.at![1]} r="3.4" fill={colour(s.id)} {...bind(s.id)} />)}
        {!features && <text x={W / 2} y={H / 2} fill="#8fa3ac" textAnchor="middle">Loading map…</text>}
      </svg>
      <div className="hall-key">{mode === 'bloc' ? [...poles.map((p, i) => <span key={p} style={{ '--c': BLOC[i % BLOC.length] } as never}>{blocName(state, p)}</span>), <span key="n" className="b-absent">Non-aligned</span>] : tally && ([['yes', tally.count.yes], ['no', tally.count.no], ['abstain', tally.count.abstain], ['absent', tally.count.absent]] as const).map(([k, l]) => <span key={k} className={`b-${k}`}>{VOTE_WORD[k]} ({l.length})</span>)}{mode === 'vote' && <span style={{ '--c': '#2c3b43' } as never}>No vote</span>}</div>
    </div>
  )
}
