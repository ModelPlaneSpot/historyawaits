import { useMemo, useState } from 'react'
import type { WorldState } from '@/domain/schemas'
import { formatShortGameDate } from '@/simulation/gameDate'
import { allVotes, nameOf, partnersOf, powerBlocOf, recordOf, tallyOf, votingBlocs, type Ballot, type CastVote } from '@/simulation/sim/order'
import { CountryChip, CountryPicker } from '../hub/common'

/** International voting records: how any government votes, who it votes
 *  with, and the blocs that the votes reveal. */
export function VotingRecords({ state }: { state: WorldState }) {
  const me = state.playerEntityId
  const [id, setId] = useState<string>(me)
  const [open, setOpen] = useState<string | null>(null)
  const votes = useMemo(() => allVotes(state), [state])
  const who = state.entities[id] ? id : me
  const record = recordOf(state, who, votes)
  const t = tallyOf(state, who, votes)
  const partners = partnersOf(state, who, votes)
  const blocs = useMemo(() => votingBlocs(state, votes), [state, votes])
  const pct = (n: number) => (t.total ? `${Math.round((n / t.total) * 100)}%` : '–')
  if (!votes.length) {
    return (
      <section className="hub-card vr-empty">
        <div className="hub-card-title">No votes yet</div>
        <p className="hub-muted">Every vote at the United Nations and at international conferences is recorded here: how each government voted, who it votes with, and the blocs that form. The first drafts usually come to a vote within a few months.</p>
      </section>
    )
  }
  return (
    <>
      <section className="hub-card">
        <div className="hub-row vr-pick">
          <CountryPicker state={state} value={who} onChange={(v) => setId(v ?? me)} includeDead={false} />
          {who !== me && <button className="hub-btn" onClick={() => setId(me)}>Back to us</button>}
          <span className="hub-muted">{powerBlocOf(state, who)}</span>
        </div>
        <div className="hub-tiles">
          <div className="hub-tile"><div className="hub-tile-label">Votes cast</div><div className="hub-tile-value">{t.total}</div></div>
          <div className="hub-tile"><div className="hub-tile-label">Yes / no / abstain</div><div className="hub-tile-value">{pct(t.yes)} · {pct(t.no)} · {pct(t.abstain)}</div></div>
          <div className="hub-tile"><div className="hub-tile-label">With the majority</div><div className="hub-tile-value">{pct(t.withMajority)}</div></div>
          <div className="hub-tile"><div className="hub-tile-label">On the winning side</div><div className="hub-tile-value">{pct(t.onWinningSide)}</div></div>
        </div>
      </section>

      {partners.length > 0 && (
        <div className="hub-cols">
          <section className="hub-card">
            <div className="hub-card-title">Votes most like {nameOf(state, who)}</div>
            {partners.slice(0, 8).map((p) => <Agree key={p.id} state={state} id={p.id} pct={p.pct} n={p.n} pick={setId} />)}
          </section>
          <section className="hub-card">
            <div className="hub-card-title">Votes least like {nameOf(state, who)}</div>
            {[...partners].reverse().slice(0, 8).map((p) => <Agree key={p.id} state={state} id={p.id} pct={p.pct} n={p.n} pick={setId} />)}
          </section>
        </div>
      )}

      <section className="hub-card">
        <div className="hub-card-title">How {nameOf(state, who)} voted</div>
        {!record.length && <p className="hub-muted">{nameOf(state, who)} has not voted yet. Only members of the Security Council vote on its drafts.</p>}
        {record.length > 0 && (
          <div className="hub-table-wrap">
            <table className="hub-table vr-table">
              <thead><tr><th>Date</th><th>Resolution</th><th>Where</th><th>Vote</th><th>Result</th></tr></thead>
              <tbody>
                {record.slice(0, 60).map((v) => (
                  <Row key={v.id} state={state} v={v} who={who} open={open === v.id} toggle={() => setOpen(open === v.id ? null : v.id)} />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="hub-card">
        <div className="hub-card-title">Voting blocs</div>
        <p className="hub-muted wo-note">Each government is placed with the great power it votes with at least 65% of the time. Marked ones vote with a bloc other than their own.</p>
        {blocs.map((b) => (
          <div key={b.leaderId ?? 'swing'} className="vr-bloc">
            <div className="hub-subtitle">{b.name} · {b.memberIds.length}</div>
            <div className="hub-chips">
              {b.memberIds.slice(0, 40).map((m) => <span key={m} className={b.crossIds.includes(m) ? 'vr-cross' : undefined} title={b.crossIds.includes(m) ? `${nameOf(state, m)} belongs to the ${powerBlocOf(state, m)}` : undefined}><CountryChip state={state} id={m} /></span>)}
              {b.memberIds.length > 40 && <span className="hub-muted">and {b.memberIds.length - 40} more</span>}
            </div>
          </div>
        ))}
      </section>
    </>
  )
}

function Agree({ state, id, pct, n, pick }: { state: WorldState; id: string; pct: number; n: number; pick: (id: string) => void }) {
  return (
    <button className="vr-agree" onClick={() => pick(id)} title={`See how ${nameOf(state, id)} votes`}>
      <span className={`fi fi-${state.entities[id]?.flagCode ?? 'xx'}`} />
      <span className="vr-agree-name">{nameOf(state, id)}</span>
      <span className="hub-bar" role="img" aria-label={`${pct}% the same`}><div style={{ width: `${pct}%` }} /></span>
      <span className="num">{pct}%</span>
      <span className="hub-muted vr-n">{n} votes</span>
    </button>
  )
}

const WORD: Record<Ballot, string> = { yes: 'Yes', no: 'No', abstain: 'Abstained' }
function Row({ state, v, who, open, toggle }: { state: WorldState; v: CastVote; who: string; open: boolean; toggle: () => void }) {
  const b = v.votes[who]
  const by = (k: Ballot) => Object.keys(v.votes).filter((x) => v.votes[x] === k)
  return (
    <>
      <tr className="vr-row" onClick={toggle} aria-expanded={open}>
        <td>{formatShortGameDate(v.turn)}</td>
        <td>{v.title}{v.proposerId && v.kind !== 'conference' && <div className="hub-muted">by {nameOf(state, v.proposerId)}</div>}</td>
        <td>{v.body}</td>
        <td><span className={`vr-vote vr-${b}`}>{WORD[b]}{v.vetoedBy.includes(who) ? ' (veto)' : ''}</span></td>
        <td>{v.passed ? 'Adopted' : v.vetoedBy.length ? 'Vetoed' : 'Rejected'} <span className="vr-more">{open ? '▴' : '▾'}</span></td>
      </tr>
      {open && (
        <tr className="vr-roll">
          <td colSpan={5}>
            {(['yes', 'no', 'abstain'] as const).map((k) => {
              const l = by(k)
              return l.length ? <div key={k} className="vr-roll-group"><strong>{WORD[k]} ({l.length})</strong><span>{l.map((x) => nameOf(state, x)).sort().join(', ')}</span></div> : null
            })}
          </td>
        </tr>
      )}
    </>
  )
}
