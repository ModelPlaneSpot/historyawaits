import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import type { UnResolution, UnSession, UnSpeech, WorldState } from '@/domain/schemas'
import { formatGameDate } from '@/simulation/gameDate'
import { ordinal, assemblyNo, chairOf, isBinding, nameOf, orderOf, seating, type SeatStatus } from '@/simulation/sim/order'
import { DESK, hallLayout, STAGE, type Layout } from './hallLayout'
import { VOTE_WORD, type Ballot, type Tally } from './hallData'

/** A globe between olive branches, drawn for this game. */
export const Emblem = ({ size }: { size: number }) => (
  <svg viewBox="-60 -60 120 120" width={size} height={size} aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2">
    {[10, 20, 30].map((r) => <circle key={r} r={r} />)}
    {[0, 45, 90, 135].map((a) => <path key={a} d="M0-30V30" transform={`rotate(${a})`} />)}
    <path fill="currentColor" stroke="none" opacity="0.85" d="M-14-20c6-5 14-4 17 0s-3 7-1 10-7 6-11 4-9-9-5-14zM8-2c5-4 13-3 14 2s-4 13-9 13-9-11-5-15zM-20 6c4-2 9 1 10 6s-1 10-5 9-9-13-5-15z" />
    {[-1, 1].map((s) => (
      <g key={s} transform={`scale(${s} 1)`}>
        <path d="M4 50C30 46 48 26 44-14" />
        {Array.from({ length: 9 }, (_, i) => { const a = (i / 8) * 1.75 + 0.05; const x = 4 + 43 * Math.sin(a); const y = 10 + 40 * Math.cos(a) - i * 0.4; return <path key={i} fill="currentColor" stroke="none" transform={`translate(${x} ${y}) rotate(${-a * 57 + 40})`} d="M0 0c4-5 11-6 15-3-3 5-10 7-15 3zM0 0c-1-6 2-12 7-14 2 5-1 12-7 14z" /> })}
      </g>
    ))}
  </svg>
)

interface DeskProps { id: string; x: number; y: number; n: number; name: string; flag: string; status: SeatStatus; me: boolean; on: boolean; ballot: Ballot | null; mode: 'none' | 'expected' | 'voting' | 'cast'; talk: 'speaking' | 'waiting' | 'spoke' | ''; about: boolean; pick: (id: string) => void }
const STATUS_WORD: Record<SeatStatus, string> = { member: '', observer: 'observer, no vote', guest: 'guest, not a member', gone: 'no longer exists' }
const Desk = memo(function Desk({ id, x, y, n, name, flag, status, me, on, ballot, mode, talk, about, pick }: DeskProps) {
  const says = [name, STATUS_WORD[status], me ? 'our delegation' : '', talk === 'speaking' ? 'speaking now' : talk === 'waiting' ? 'waiting to speak' : talk === 'spoke' ? 'has spoken' : '', ballot && mode !== 'none' ? `${mode === 'expected' ? 'expected: ' : ''}${VOTE_WORD[ballot].toLowerCase()}` : ''].filter(Boolean).join(', ')
  return (
    <button className={`desk s-${status}${me ? ' me' : ''}${on ? ' on' : ''}${ballot && mode !== 'none' ? ` v-${ballot} m-${mode}` : ''}${talk ? ` t-${talk}` : ''}${about ? ' about' : ''}`} style={{ left: x - DESK.w / 2, top: y - DESK.h / 2, '--n': n } as CSSProperties} onClick={() => pick(id)} title={says} aria-label={says} data-id={id}>
      <span className="desk-lamp" />
      <span className={`fi fi-${flag}`} />
      <span className={`desk-name${name.length > 21 ? ' long' : ''}`}>{name}</span>
    </button>
  )
})

/** Walls, floor, carpet and benches, drawn once. */
const Room = memo(function Room({ l }: { l: Layout }) {
  const arc = (rx: number, ry: number, a: number, b: number) => { const p = (t: number) => `${(l.cx + rx * Math.sin(t)).toFixed(1)} ${(l.cy + ry * Math.cos(t)).toFixed(1)}`; return `M${p(a)}A${rx} ${ry} 0 0 0 ${p(b)}` }
  const first = l.rows[0]
  const last = l.rows[l.rows.length - 1]
  const gap = 0.028
  const wall = 285
  return (
    <svg className="hall-room" width={l.width} height={l.height} aria-hidden="true">
      <defs>
        <linearGradient id="hall-wall" x2="0" y2="1"><stop stopColor="#0b1216" /><stop offset="1" stopColor="#16232a" /></linearGradient>
        <linearGradient id="hall-gold" x2="0" y2="1"><stop stopColor="#6d5320" /><stop offset="0.5" stopColor="#c39a45" /><stop offset="1" stopColor="#7a5c22" /></linearGradient>
        <radialGradient id="hall-floor" cx="0.5" cy="0.1" r="0.95"><stop stopColor="#1d3a43" /><stop offset="0.55" stopColor="#12262d" /><stop offset="1" stopColor="#0a1519" /></radialGradient>
        <linearGradient id="hall-marble" x2="1" y2="1"><stop stopColor="#1f5a4a" /><stop offset="0.5" stopColor="#2d7562" /><stop offset="1" stopColor="#1a4a3d" /></linearGradient>
        <pattern id="hall-slats" width="14" height="14" patternUnits="userSpaceOnUse"><rect width="14" height="14" fill="#33271a" /><rect width="9" height="14" fill="#4a3822" /></pattern>
        <radialGradient id="hall-glow"><stop stopColor="#ffe2a0" stopOpacity="0.34" /><stop offset="1" stopColor="#ffe2a0" stopOpacity="0" /></radialGradient>
      </defs>
      <rect width={l.width} height={wall} fill="url(#hall-wall)" />
      <path d={`M0 ${wall}V120L${l.cx - 560} 40V${wall}zM${l.width} ${wall}V120L${l.cx + 560} 40V${wall}z`} fill="url(#hall-slats)" />
      <rect y={wall} width={l.width} height={l.height - wall} fill="url(#hall-floor)" />
      {/* carpet of the aisles */}
      {[-l.side, 0, l.side].map((a) => { const w = a ? 0.022 : 0.03; const p = (rx: number, ry: number, t: number) => `${l.cx + rx * Math.sin(t)} ${l.cy + ry * Math.cos(t)}`; const r0 = first.rx * 0.72; const y0 = first.ry * 0.72; return <path key={a} d={`M${p(r0, y0, a - w * 1.5)}L${p(last.rx + 40, last.ry + 40, a - w)}L${p(last.rx + 40, last.ry + 40, a + w)}L${p(r0, y0, a + w * 1.5)}z`} fill="#255763" opacity="0.55" /> })}
      {/* curved benches */}
      {l.rows.map((r, i) => ([[-l.edge, -l.side], [-l.side, 0], [0, l.side], [l.side, l.edge]] as const).map(([a, b]) => (
        <g key={`${i}${a}`}>
          <path d={arc(r.rx, r.ry + 20, a + gap, b - gap)} stroke="#0a1012" strokeWidth="26" opacity="0.5" fill="none" />
          <path d={arc(r.rx, r.ry + 14, a + gap, b - gap)} stroke="#5b4327" strokeWidth="22" fill="none" />
          <path d={arc(r.rx, r.ry + 5, a + gap, b - gap)} stroke="#8a6a3f" strokeWidth="3" fill="none" />
        </g>
      )))}
      {/* the golden wall behind the podium */}
      <path d={`M${l.cx - 235} ${wall}L${l.cx - 175} 8H${l.cx + 175}L${l.cx + 235} ${wall}z`} fill="url(#hall-gold)" />
      {Array.from({ length: 13 }, (_, i) => <path key={i} d={`M${l.cx - 168 + i * 28} 8L${l.cx - 226 + i * 37.7} ${wall}`} stroke="#4d3a14" strokeWidth="1.4" opacity="0.55" />)}
      <circle cx={l.cx} cy={104} r={210} fill="url(#hall-glow)" />
      {/* lamps in the ceiling */}
      {Array.from({ length: 21 }, (_, i) => <circle key={i} cx={(l.width / 22) * (i + 1)} cy={14 + Math.abs(i - 10) * 2.2} r="4" fill="#ffe7b0" opacity="0.7" />)}
      {/* stage and dais */}
      <ellipse cx={l.cx} cy={wall + 62} rx={430} ry={92} fill="#0d191d" />
      <ellipse cx={l.cx} cy={wall + 52} rx={420} ry={86} fill="#24454d" />
      <path d={`M${l.cx - 215} 218h430l22 74h-474z`} fill="url(#hall-marble)" stroke="#0e2b23" />
      <path d={`M${l.cx - 215} 218h430l2 7h-434z`} fill="#58a68f" opacity="0.7" />
      {/* rostrum */}
      <path d={`M${l.cx - 78} 306h156l-12 82h-132z`} fill="url(#hall-marble)" stroke="#0e2b23" />
      <path d={`M${l.cx - 86} 298h172v10h-172z`} fill="#6bb39d" />
      {[-9, 9].map((d) => <path key={d} d={`M${l.cx + d} 299q${d / 3}-16 ${d / 2}-22`} stroke="#cfd8dc" strokeWidth="2" fill="none" />)}
    </svg>
  )
})

/** The voting board: large numbers, and one light for every member. */
export function VoteBoard({ state, draft, tally, progress }: { state: WorldState; draft: UnResolution | null; tally: Tally | null; progress: number }) {
  if (!draft || !tally) return <div className="board"><div className="board-title">Voting board</div><p className="board-idle">No draft resolution before this meeting</p></div>
  const { count: c, cast } = tally
  const n = (l: string[]) => (cast ? Math.round(l.length * Math.min(1, progress * 1.08)) : l.length)
  const counting = cast && progress < 1
  const lights = [...tally.by.entries()].sort((a, b) => a[0].localeCompare(b[0]))
  const verdict = counting ? 'Voting…' : cast ? (draft.passed ? `Adopted${draft.no ? ` · Resolution ${draft.no}` : ''}` : c.veto.length ? `Vetoed by ${c.veto.map((v) => nameOf(state, v)).join(', ')}` : 'Not adopted') : c.passes ? 'Expected to pass' : c.veto.length ? `A veto is expected: ${c.veto.map((v) => nameOf(state, v)).join(', ')}` : 'Expected to fail'
  return (
    <div className="board" aria-live="polite">
      <div className="board-title">{draft.title}</div>
      <div className="board-nums">
        {([['yes', c.yes], ['no', c.no], ['abstain', c.abstain], ['absent', c.absent]] as const).map(([k, l]) => <div key={k} className={`b-${k}`}><strong>{n(l)}</strong><span>{VOTE_WORD[k]}</span></div>)}
      </div>
      <div className="board-lights" aria-hidden="true">{lights.map(([id, v], i) => <i key={id} className={!cast ? `b-${v} soft` : i / lights.length <= progress ? `b-${v}` : ''} />)}</div>
      <div className={`board-verdict${counting ? '' : cast ? (draft.passed ? ' yes' : ' no') : ''}`}>{verdict}</div>
      <div className="board-note">{draft.council ? '9 votes in favour and no veto are needed' : `${c.needed} votes in favour are needed`} · {isBinding(draft) ? 'binding on all members' : 'a recommendation'}{!cast && ` · vote on ${formatGameDate(draft.voteTurn)}`}</div>
    </div>
  )
}
/** What the big screen shows: who speaks, for whom, and what is said. */
export function SpeechScreen({ state, session, speech, council = false }: { council?: boolean; state: WorldState; session: UnSession | null; speech: UnSpeech | null }) {
  const e = speech ? state.entities[speech.countryId] : null
  return (
    <div className="screen">
      <div className="screen-title">{session?.title ?? (council ? 'Security Council' : `${ordinal(assemblyNo(state))} session of the General Assembly`)}</div>
      {speech && e ? (
        <>
          <div className="screen-who"><span className={`fi fi-${e.flagCode}`} /><div><strong>{e.name}</strong><span>{speech.speaker}</span><small>{speech.role} · {formatGameDate(speech.turn)}</small></div></div>
          <p key={speech.id} tabIndex={0}>{speech.text}</p>
        </>
      ) : <p className="board-idle">{session ? (session.closedTurn === null ? 'The floor is open' : 'The meeting is over') : 'No meeting is under way'}</p>}
    </div>
  )
}

/** The zoom at which the podium and both screens fit side by side. */
const stageZoom = (v: HTMLElement) => Math.min(1.1, Math.max(v.clientWidth / 1370, 0.6))
export interface HallProps {
  state: WorldState
  session: UnSession | null
  draft: UnResolution | null
  tally: Tally | null
  speech: UnSpeech | null
  progress: number
  selected: string | null
  pick: (id: string) => void
}
export function AssemblyHall({ state, session, draft, tally, speech, progress, selected, pick }: HallProps) {
  const seats = useMemo(() => seating(state), [state])
  const layout = useMemo(() => hallLayout(seats.length), [seats.length])
  const view = useRef<HTMLDivElement>(null)
  const [zoom, setZoom] = useState<number | null>(null)
  const [fit, setFit] = useState(0.5)
  const [find, setFind] = useState('')
  const centre = useRef<{ x: number; y: number; z: number } | null>(null)
  const z = zoom ?? fit
  useLayoutEffect(() => {
    const v = view.current
    if (!v) return
    const size = () => setFit(Math.max(0.16, Math.min(1, v.clientWidth / layout.width, v.clientHeight / layout.height)))
    size()
    const o = new ResizeObserver(size)
    o.observe(v)
    return () => o.disconnect()
  }, [layout])
  // The first look: names readable, the podium in the middle.
  useLayoutEffect(() => { const v = view.current; if (!v) return; const start = stageZoom(v); centre.current = { x: layout.cx, y: (v.clientHeight / 2) / start, z: start }; setZoom(start) }, [layout])
  useLayoutEffect(() => {
    const v = view.current
    if (!v || centre.current?.z !== z) return
    v.scrollLeft = centre.current.x * z - v.clientWidth / 2
    v.scrollTop = centre.current.y * z - v.clientHeight / 2
    centre.current = null
  }, [z])
  const to = useCallback((next: number | null, at?: { x: number; y: number }) => {
    const v = view.current
    if (!v) return
    const p = at ?? { x: (v.scrollLeft + v.clientWidth / 2) / z, y: (v.scrollTop + v.clientHeight / 2) / z }
    const n = next === null ? null : Math.max(fit, Math.min(1.7, next))
    if ((n ?? fit) === z) { v.scrollTo({ left: p.x * z - v.clientWidth / 2, top: p.y * z - v.clientHeight / 2, behavior: 'smooth' }); return }
    centre.current = { ...p, z: n ?? fit }
    setZoom(n)
  }, [z, fit])
  const goTo = (id: string) => { const i = seats.findIndex((s) => s.id === id); if (i < 0) return; const s = layout.spots[i]; to(Math.max(z, 0.9), { x: s.x, y: s.y }); pick(id) }
  // Dragging the floor moves the view; a click still reaches the desk.
  useEffect(() => {
    const v = view.current
    if (!v) return
    let from: { x: number; y: number; l: number; t: number } | null = null
    let moved = false
    const down = (e: PointerEvent) => { if (e.pointerType !== 'mouse' || e.button || (e.target as HTMLElement).closest('.screen p')) return; from = { x: e.clientX, y: e.clientY, l: v.scrollLeft, t: v.scrollTop }; moved = false }
    const move = (e: PointerEvent) => { if (!from) return; const [dx, dy] = [e.clientX - from.x, e.clientY - from.y]; if (!moved && Math.hypot(dx, dy) < 6) return; moved = true; v.classList.add('drag'); v.scrollLeft = from.l - dx; v.scrollTop = from.t - dy }
    const up = () => { from = null; v.classList.remove('drag') }
    const click = (e: MouseEvent) => { if (moved) { e.stopPropagation(); e.preventDefault(); moved = false } }
    v.addEventListener('pointerdown', down)
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    v.addEventListener('click', click, true)
    return () => { v.removeEventListener('pointerdown', down); window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); v.removeEventListener('click', click, true) }
  }, [])
  const me = state.playerEntityId
  const waiting = new Set(session?.queue.map((q) => q.id))
  const spoke = new Set(session?.speeches.map((s) => s.countryId))
  const mode = !tally ? 'none' : !tally.cast ? 'expected' : progress < 1 ? 'voting' : 'cast'
  const u = orderOf(state).un
  const chair = chairOf(state, false)
  const names = seats.map((s) => ({ id: s.id, name: nameOf(state, s.id) }))
  const seek = (q: string) => { const t = q.trim().toLowerCase(); const hit = names.find((x) => x.name.toLowerCase() === t); if (hit) { goTo(hit.id); setFind('') } else setFind(q) }
  const officer = (label: string, name: string, id: string, cls = '') => <button className={`dais-seat ${cls}`} onClick={() => goTo(id)} title={`${label}: ${name}, ${nameOf(state, id)}`}><span className={`fi fi-${state.entities[id]?.flagCode}`} /><strong>{name}</strong><small>{label}</small></button>
  return (
    <div className="hall">
      <div className="hall-tools">
        <input list="hall-names" placeholder="Find a delegation…" aria-label="Find a delegation" value={find} onChange={(e) => seek(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { const t = find.trim().toLowerCase(); const hit = t && (names.find((x) => x.name.toLowerCase().startsWith(t)) ?? names.find((x) => x.name.toLowerCase().includes(t))); if (hit) { goTo(hit.id); setFind('') } } }} />
        <datalist id="hall-names">{names.map((x) => <option key={x.id} value={x.name} />)}</datalist>
        <button onClick={() => goTo(me)}>Our desk</button>
        <button onClick={() => view.current && to(stageZoom(view.current), { x: layout.cx, y: STAGE / 2 })}>Podium</button>
        <button aria-pressed={zoom === null} onClick={() => to(null, { x: layout.cx, y: layout.height / 2 })}>Whole hall</button>
        <button aria-label="Zoom out" onClick={() => to(z / 1.25)}>−</button><button aria-label="Zoom in" onClick={() => to(z * 1.25)}>+</button>
      </div>
      <div className="hall-view" ref={view} tabIndex={0} aria-label="General Assembly hall">
        <div style={{ width: layout.width * z, height: layout.height * z, margin: '0 auto' }}>
          <div className={`hall-floor${z < 0.6 ? ' far' : ''}`} style={{ width: layout.width, height: layout.height, transform: `scale(${z})` }}>
            <Room l={layout} />
            <div className="hall-emblem" style={{ left: layout.cx - 82, top: 20 }}><Emblem size={164} /></div>
            <div className="hall-screen left" style={{ right: layout.width - layout.cx + 246, top: 34 }}><VoteBoard state={state} draft={draft} tally={tally} progress={progress} /></div>
            <div className="hall-screen right" style={{ left: layout.cx + 246, top: 34 }}><SpeechScreen state={state} session={session} speech={speech} /></div>
            <div className="dais" style={{ left: layout.cx - 212 }}>
              {u.chief && officer(u.chief.acting ? 'Acting Secretary-General' : 'Secretary-General', u.chief.name, u.chief.countryId)}
              {officer('President of the Assembly', chair.name, chair.countryId, 'chair')}
            </div>
            <div className={`rostrum${speech ? ' live' : ''}`} style={{ left: layout.cx - 70 }}>{speech ? <><span className={`fi fi-${state.entities[speech.countryId]?.flagCode}`} /><strong>{nameOf(state, speech.countryId)}</strong></> : <Emblem size={52} />}</div>
            {seats.map((s, i) => {
              const spot = layout.spots[i]
              return <Desk key={s.id} id={s.id} x={spot.x} y={spot.y} n={i} name={nameOf(state, s.id)} flag={state.entities[s.id].flagCode} status={s.status} me={s.id === me} on={selected === s.id} ballot={tally?.by.get(s.id) ?? null} mode={mode} talk={speech?.countryId === s.id ? 'speaking' : waiting.has(s.id) ? 'waiting' : spoke.has(s.id) ? 'spoke' : ''} about={!!session?.aboutIds.includes(s.id)} pick={pick} />
            })}
          </div>
        </div>
      </div>
      <div className="hall-key" aria-hidden="true">
        {mode !== 'none' && <>{mode === 'expected' && <em>Expected:</em>}{(['yes', 'no', 'abstain', 'absent'] as const).map((k) => <span key={k} className={`b-${k}`}>{VOTE_WORD[k]}</span>)}</>}
        <span className="k-speak">Speaking</span><span className="k-wait">On the list</span>
      </div>
    </div>
  )
}
