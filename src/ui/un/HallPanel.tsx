import { useState } from 'react'
import type { UnResolution, UnSession, UnSpeech, WorldState } from '@/domain/schemas'
import { useGameStore } from '@/state/gameStore'
import { formatGameDate, formatShortGameDate } from '@/simulation/gameDate'
import { ambassadorOf, blocName, chairOf, isAbsent, MAX_SPEECHES, nameOf, openSessions, positionOn, leaning, powerOf, sessionsOf, statusOf, takesPart, votersOf, wantsFloor } from '@/simulation/sim/order'
import { opinionOf } from '@/simulation/sim/negotiation'
import { membershipsOf } from '@/simulation/sim/organizations'
import { minister } from '@/simulation/sim/people'
import { areAllied, relationLevel } from '@/simulation/sim/relations'
import { GOVERNMENT_LABELS } from '../labels'
import { VOTE_WORD, type Give } from './hallData'

const STANCE = { for: 'in favour', against: 'against', neutral: 'undecided' } as const
const Row = ({ k, v, sub }: { k: string; v: string; sub?: string }) => <div className="dg-row"><span>{k}</span><div>{v}{sub && <small>{sub}</small>}</div></div>

/** One delegation: who represents the country, how it stands to us, how it
 *  votes and why, and what it said here. */
export function DelegationCard({ state, id, draft, session, give, close }: { state: WorldState; id: string; draft: UnResolution | null; session: UnSession | null; give: Give; close?: () => void }) {
  const goToCountry = useGameStore((s) => s.goToCountry)
  const openTalk = useGameStore((s) => s.openTalk)
  const e = state.entities[id]
  if (!e) return null
  const me = state.playerEntityId
  const g = e.government
  const status = statusOf(state, id)
  const amb = ambassadorOf(state, id)
  const fm = minister(state, id, 'foreign')
  const party = e.parties.find((p) => p.id === g.rulingPartyId)
  const op = Math.round(opinionOf(state, id, me))
  const orgs = membershipsOf(state, id).filter((o) => o.id !== 'UN')
  const pacts = orgs.filter((o) => o.kind === 'defense')
  const bloc = powerOf(state, id)?.bloc
  const said = sessionsOf(state).flatMap((s) => s.speeches.filter((x) => x.countryId === id).map((x) => ({ x, s }))).reverse().slice(0, 3)
  const votes = !!draft && votersOf(state, draft).includes(id)
  const open = draft?.passed === null
  const pos = draft && votes ? positionOn(state, draft, id) : null
  const lean = draft && votes ? leaning(state, draft, id) : null
  const absent = draft && votes && isAbsent(state, draft, id)
  const vote = !draft || !votes ? null : absent ? 'absent' : open ? lean!.vote : draft.votes[id]
  const live = session?.closedTurn === null
  const may = live && id !== me && status !== 'gone'
  const inside = !!session && takesPart(state, session).includes(id)
  return (
    <div className="dg">
      <div className="dg-head"><span className={`fi fi-${e.flagCode}`} /><div><h3>{e.name}</h3><small>{id === me ? 'Our delegation' : status === 'member' ? 'Member of the United Nations' : status === 'observer' ? 'Observer: may speak, has no vote' : status === 'guest' ? 'Not a member; present as a guest, without a vote' : 'This state no longer exists; its seat is empty'}</small></div>{close && <button className="chat-x" onClick={close} aria-label="Close delegation">✕</button>}</div>
      <div className="dg-rows">
        <Row k="Ambassador" v={amb.name} sub={`${amb.title}${amb.real ? '' : ' · fictional'}`} />
        <Row k="Head of state" v={g.headOfState} sub={g.headOfStateTitle ?? undefined} />
        {g.headOfGovernment && g.headOfGovernment !== g.headOfState && <Row k="Head of government" v={g.headOfGovernment} sub={g.headOfGovernmentTitle ?? undefined} />}
        {fm && <Row k="Foreign minister" v={fm.name} sub={fm.title} />}
        <Row k="Government" v={GOVERNMENT_LABELS[g.type]} sub={party?.name} />
        {id !== me && <Row k="Relations with us" v={`${relationLevel(op)} (${op > 0 ? '+' : ''}${op})`} sub={areAllied(state, id, me) ? 'Our ally' : undefined} />}
        <Row k="Alliances" v={pacts.length ? pacts.map((o) => o.abbrev).join(', ') : 'None'} sub={[bloc ? blocName(state, bloc) : 'Non-aligned', ...orgs.filter((o) => o.kind !== 'defense').slice(0, 5).map((o) => o.abbrev)].join(' · ')} />
      </div>
      {draft && (
        <div className="dg-vote">
          <h4>{open ? 'Position on the draft' : 'Its vote'}: “{draft.title}”</h4>
          {!votes ? <p className="hub-muted">{draft.council ? 'It has no seat in the Security Council, so it has no vote on this.' : 'It has no vote.'}</p> : (
            <>
              <div className={`dg-ballot b-${vote ?? 'none'}`}>{vote ? (id === me && open && !draft.pledges[me] ? 'Not decided yet' : VOTE_WORD[vote]) : 'No record'}{open && id !== me && !draft.pledges[id] ? ' (expected)' : ''}</div>
              {id !== me && vote !== 'absent' && <p className="hub-muted">{lean && open ? `Main reason: it ${lean.why.replace(/^a partner/, 'is a partner').replace(/^at odds/, 'is at odds').replace(/^its trade/, 'fears that its trade').replace(/^diseases/, 'knows that diseases')}.` : ''}</p>}
              {pos && id !== me && open && vote !== 'absent' && <ul className="dg-parts">{[...pos.parts].filter(([v]) => Math.abs(v) >= 0.03).sort((a, b) => Math.abs(b[0]) - Math.abs(a[0])).slice(0, 5).map(([v, t]) => <li key={t}><i className={v > 0 ? 'up' : 'down'} style={{ width: `${Math.min(44, 6 + Math.abs(v) * 40)}px` }} />{t}</li>)}</ul>}
              {open && id !== me && <div className="hub-row">{(['yes', 'no', 'abstain'] as const).map((v) => <button key={v} className="hub-btn" onClick={() => give({ note: `un_lobby|${v} ${draft.id}`, target: id, label: `Ask ${e.name} to ${v === 'abstain' ? 'abstain' : `vote ${v}`} on “${draft.title}”` })}>Ask for {v}</button>)}</div>}
            </>
          )}
        </div>
      )}
      <div className="hub-row">
        {may && inside && <button className="hub-btn" onClick={() => give({ note: `un_hear|${session!.id}`, target: id, label: `Ask ${e.name} to speak at the UN` })}>Ask to speak</button>}
        {may && !session!.invited.includes(id) && !inside && <button className="hub-btn" onClick={() => give({ note: `un_invite|${session!.id}`, target: id, label: `Invite ${e.name} to the UN meeting` })}>Invite to this meeting</button>}
        {id !== me && status !== 'gone' && <button className="hub-btn" onClick={() => openTalk(id)}>Talk in private</button>}
        <button className="hub-btn" onClick={() => goToCountry(id)}>Full country profile</button>
      </div>
      <h4>Recent statements at the UN</h4>
      {!said.length && <p className="hub-muted">It has not spoken here yet.</p>}
      {said.map(({ x, s }) => <blockquote key={x.id}><small>{formatShortGameDate(x.turn)} · {s.title} · {STANCE[x.stance]}</small>{x.text}</blockquote>)}
    </div>
  )
}

/** The meeting: what it is about, who speaks next, and what we can do. */
export function Proceedings({ state, session, draft, speech, showSpeech, give, busy, go, pickSession, council, replay }: { state: WorldState; session: UnSession | null; draft: UnResolution | null; speech: UnSpeech | null; showSpeech: (id: string) => void; give: Give; busy: boolean; go: (view: string) => void; pickSession: (id: string) => void; council: boolean; replay: () => void }) {
  const [writing, setWriting] = useState(false)
  const [text, setText] = useState('')
  const [stance, setStance] = useState<'for' | 'against' | 'neutral'>('for')
  const me = state.playerEntityId
  const all = sessionsOf(state).filter((x) => x.council === council).slice(-16).reverse()
  const chair = chairOf(state, council)
  if (!session) return (
    <div className="pr"><h3>{council ? 'The Council is not meeting' : 'The hall is waiting'}</h3>
      <p className="hub-muted">{council ? 'The Security Council meets when a draft comes before it or a country calls an emergency meeting.' : `${chair.name} of ${nameOf(state, chair.countryId)} presides over the General Assembly. Meetings open when governments bring drafts, every September, and whenever a member calls one.`}</p>
      <button className="primary" onClick={() => go('sessions')}>Call a meeting</button><button className="hub-btn" onClick={() => go('propose')}>Propose a resolution</button>
    </div>
  )
  const live = session.closedTurn === null
  const inside = takesPart(state, session).includes(me) && statusOf(state, me) !== 'guest'
  const next = live ? wantsFloor(state, session).slice(0, 5) : []
  const floor = session.queue[0]?.id === me && !session.queue[0].text
  const open = draft?.passed === null
  const may = !!draft && votersOf(state, draft).includes(me)
  const mine = draft?.pledges[me]
  const chairNow = session.chair[session.chair.length - 1]
  const call = (note: string, label: string, target: string | null = null) => give({ note, label, target })
  const deliver = () => { call(`un_speak|${session.id} ${stance} ${text.trim()}`.trim(), 'Speak at the UN'); setWriting(false); setText('') }
  return (
    <div className="pr">
      <select aria-label="Meeting" value={session.id} onChange={(e) => pickSession(e.target.value)}>{all.map((x) => <option key={x.id} value={x.id}>{x.closedTurn === null ? '● ' : ''}{x.title} ({formatShortGameDate(x.turn)})</option>)}</select>
      <div className={`pr-state${live ? ' live' : ''}`}>{live ? `In session until ${formatGameDate(session.closesTurn)}` : `Closed on ${formatGameDate(session.closedTurn!)}`} · called by {nameOf(state, session.callerId)} · {takesPart(state, session).length} delegations</div>
      <details open={live && !session.speeches.length}><summary>Agenda</summary><ol>{session.agenda.map((a) => <li key={a}>{a}</li>)}</ol></details>
      {chairNow && <div className="pr-chair"><span className={`fi fi-${state.entities[chair.countryId]?.flagCode}`} /><div><strong>{live ? `${chair.name}, presiding` : 'The president'}</strong>{chairNow.text}</div></div>}
      {!live && session.outcome && <p className="pr-out">Outcome: {session.outcome}.</p>}

      {draft && (
        <section className="pr-draft">
          <h4>{open ? 'Before the meeting' : 'Decided'}</h4>
          <button className="pr-link" onClick={() => go(draft.id)}>{draft.title}</button>
          {open && may && <><div className="hub-muted">{mine ? `Our vote: ${VOTE_WORD[mine].toLowerCase()}` : 'We have not decided how to vote.'}</div><div className="hub-row">{(['yes', 'no', 'abstain'] as const).map((v) => <button key={v} className={`hub-btn vote-${v}`} disabled={busy} aria-pressed={mine === v} onClick={() => call(`un_vote|${v} ${draft.id}`, `Vote ${v} on “${draft.title}”`)}>{v === 'yes' ? 'In favour' : v === 'no' ? 'Against' : 'Abstain'}</button>)}</div></>}
          {open && (may || draft.proposerId === me) && <button className="primary" disabled={busy} onClick={() => call(`un_ballot|${draft.id}`, `Call the vote on “${draft.title}”`)}>Call the vote now</button>}
          {!open && <button className="hub-btn" onClick={replay}>Watch the vote again</button>}
        </section>
      )}

      {live && (
        <section>
          <h4>Speakers</h4>
          {floor && <p className="pr-floor">The president has given us the floor.</p>}
          {session.queue.length > 0 && <div className="pr-names">On the list: {session.queue.map((q) => nameOf(state, q.id)).join(', ')}</div>}
          {next.length > 0 && session.speeches.length < MAX_SPEECHES && <div className="pr-names">Asking for the floor: {next.map((n) => nameOf(state, n.id)).join(', ')}</div>}
          <div className="hub-row">
            <button className="hub-btn" disabled={busy || floor || (!next.length && !session.queue.length)} onClick={() => call(`un_next|${session.id}`, 'Hear the next speaker at the UN')}>Next speaker</button>
            {inside && !writing && <button className="hub-btn" disabled={busy} onClick={() => setWriting(true)}>Give a speech</button>}
            {inside && !floor && !session.queue.some((q) => q.id === me) && <button className="hub-btn" disabled={busy} onClick={() => call(`un_floor|${session.id}`, 'Ask for the floor at the UN')}>Ask for speaking time</button>}
            {session.callerId === me && !open && <button className="hub-btn" disabled={busy} onClick={() => call(`un_close|${session.id}`, 'Close the UN meeting')}>Close the meeting</button>}
          </div>
          {!inside && <p className="hub-muted">{council ? 'We have no seat in the Council. A member can invite us.' : 'We are not a member and can only watch.'}</p>}
          {writing && (
            <div className="pr-write">
              <div className="hub-row">{(['for', 'against', 'neutral'] as const).map((s) => <button key={s} className="hub-btn" aria-pressed={stance === s} onClick={() => setStance(s)}>{s === 'neutral' ? 'Take no side' : `Speak ${s}`}</button>)}</div>
              <textarea value={text} maxLength={900} rows={5} placeholder="Our words to the hall. Leave this empty, and our diplomats write the speech." aria-label="Our speech" onChange={(e) => setText(e.target.value)} />
              <div className="hub-row"><button className="primary" disabled={busy} onClick={deliver}>Speak</button><button className="hub-btn" onClick={() => setWriting(false)}>Cancel</button></div>
            </div>
          )}
        </section>
      )}
      <section>
        <h4>What was said ({session.speeches.length})</h4>
        {!session.speeches.length && <p className="hub-muted">Nobody has spoken yet.</p>}
        {[...session.speeches].reverse().map((s) => (
          <button key={s.id} className={`pr-speech st-${s.stance}${speech?.id === s.id ? ' on' : ''}`} onClick={() => showSpeech(s.id)}>
            <span className={`fi fi-${state.entities[s.countryId]?.flagCode}`} /><span><strong>{nameOf(state, s.countryId)}</strong> <small>{STANCE[s.stance]}</small><span className={speech?.id === s.id ? '' : 'clip'}>{s.text}</span></span>
          </button>
        ))}
      </section>
      {openSessions(state).some((x) => x.council !== council) && <button className="hub-btn" onClick={() => go(council ? 'hall' : 'council')}>{council ? 'The General Assembly is meeting too' : 'The Security Council is meeting too'}</button>}
    </div>
  )
}
