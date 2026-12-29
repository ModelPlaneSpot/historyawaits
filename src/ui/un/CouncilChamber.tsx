import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import type { WorldState } from '@/domain/schemas'
import { ambassadorOf, chairOf, councilOf, nameOf, orderOf, permanent } from '@/simulation/sim/order'
import { Emblem, SpeechScreen, VoteBoard, type HallProps } from './AssemblyHall'
import { VOTE_WORD } from './hallData'

/** Around the horseshoe table: members in alphabetical order, with the
 *  monthly president in the middle. */
function around(state: WorldState): string[] {
  const l = councilOf(state).sort((a, b) => nameOf(state, a).localeCompare(nameOf(state, b)))
  const p = l.indexOf(chairOf(state, true).countryId)
  const half = Math.floor(l.length / 2)
  return l.map((_, i) => l[(((p - half + i) % l.length) + l.length) % l.length])
}
/** Places round the table, for a scene of 1040 by 610. */
const TOP = 7
function place(i: number, n: number): { left: number; top: number } {
  const side = Math.max(0, (n - TOP) / 2)
  const left = i < side
  const k = left ? i : i >= n - side ? n - 1 - i : -1
  if (k >= 0) { const y = 540 - k * 104; const x = 62 + Math.max(0, k - 1) ** 2 * 13; return { left: left ? x : 1040 - x, top: y } }
  const j = i - Math.ceil(side) - (Math.min(TOP, n) - 1) / 2
  return { left: 520 + j * 104, top: 66 + j * j * 7.5 }
}
export function CouncilChamber({ state, session, draft, tally, speech, progress, selected, pick }: HallProps) {
  const seats = around(state)
  const room = useRef<HTMLDivElement>(null)
  const [scale, setScale] = useState(0.8)
  useLayoutEffect(() => { const r = room.current; if (!r) return; const o = new ResizeObserver(() => setScale(Math.min(1.15, r.clientWidth / 1050, Math.max(0.55, r.clientHeight / 622)))); o.observe(r); return () => o.disconnect() }, [])
  const chair = chairOf(state, true)
  const perm = permanent(state)
  const terms = orderOf(state).un.terms ?? {}
  const waiting = new Set(session?.queue.map((q) => q.id))
  const guests = session ? [...new Set([...session.aboutIds, ...session.invited])].filter((id) => state.entities[id] && !seats.includes(id)).slice(0, 6) : []
  const mode = !tally ? '' : !tally.cast ? 'm-expected' : progress < 1 ? 'm-voting' : 'm-cast'
  const seat = (id: string, i: number, style: CSSProperties, guest = false) => {
    const e = state.entities[id]
    const v = tally?.by.get(id)
    return (
      <button key={id} className={`cs-seat${guest ? ' guest' : ''}${id === state.playerEntityId ? ' me' : ''}${selected === id ? ' on' : ''}${v ? ` v-${v} ${mode}` : ''}${speech?.countryId === id ? ' t-speaking' : waiting.has(id) ? ' t-waiting' : ''}`} style={{ ...style, '--n': i * 12 } as CSSProperties} onClick={() => pick(id)} data-id={id} title={`${e.name}: ${ambassadorOf(state, id).name}${v ? `, ${tally!.cast ? '' : 'expected: '}${VOTE_WORD[v].toLowerCase()}` : ''}`}>
        <span className="desk-lamp" /><span className={`fi fi-${e.flagCode}`} /><strong>{e.name}</strong><small>{ambassadorOf(state, id).name}</small>
        <em>{guest ? 'Guest, no vote' : perm.includes(id) ? 'Permanent · veto' : `Until end of ${terms[id] ?? ''}`}</em>
        {id === chair.countryId && <b>President</b>}
        {v && <i className={`cs-vote b-${v}`}>{v === 'no' && perm.includes(id) ? 'Veto' : VOTE_WORD[v]}</i>}
      </button>
    )
  }
  return (
    <div className="cs">
      <div className="cs-screens"><VoteBoard state={state} draft={draft} tally={tally} progress={progress} /><div className="cs-emblem"><Emblem size={92} /></div><SpeechScreen council state={state} session={session} speech={speech} /></div>
      <div className="cs-room" ref={room}><div className="cs-scene" style={{ transform: `translateX(-50%) scale(${scale})` }}>
        <svg viewBox="0 0 1040 610" aria-hidden="true" fill="none"><path d="M152 596V400C152 250 320 178 520 178S888 250 888 400V596" stroke="#1b130a" strokeWidth="52" opacity="0.5" transform="translate(0 8)" /><path d="M152 596V400C152 250 320 178 520 178S888 250 888 400V596" stroke="#7c5c33" strokeWidth="44" /><path d="M174 596V400C174 268 330 200 520 200S866 268 866 400V596" stroke="#b58d58" strokeWidth="3" /></svg>
        {seats.map((id, i) => seat(id, i, place(i, seats.length)))}
        {guests.length > 0 && <div className="cs-guests"><small>Invited, without a vote</small><div>{guests.map((id, i) => seat(id, i, {}, true))}</div></div>}
      </div></div>
    </div>
  )
}
