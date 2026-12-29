import { useState } from 'react'
import { useGameStore } from '@/state/gameStore'
import { lastVotes, unReport } from '@/simulation/sim/affairs'
import { nameOf } from '@/simulation/sim/order'
import { VoteBar } from './hub/cards'

/** After every UN vote: how many were for, against and abstained. */
export function UnReport() {
  const state = useGameStore((s) => s.worldState)
  const days = useGameStore((s) => s.turnLengthDays)
  const busy = useGameStore((s) => s.busy)
  const openUn = useGameStore((s) => s.openUn)
  const dismiss = useGameStore((s) => s.dismissTurnSummary)
  const reading = useGameStore((s) => s.hubTab != null || s.unOpen || s.chatOpen)
  const [gone, setGone] = useState<string[]>([])
  if (!state || busy || reading) return null
  const key = (x: { id: string; voteTurn: number; title: string }) => `${x.id}|${x.voteTurn}|${x.title}`
  // Votes held in the turn just played.
  const list = lastVotes(state).filter((x) => state.turn - x.voteTurn < Math.max(1, days / 3) && !gone.includes(key(x)))
  if (!list.length) return null
  const close = () => setGone([...gone, ...list.map(key)])
  const me = state.playerEntityId
  return (
    <aside className="un-report" aria-label="UN vote report" role="status">
      <div className="un-report-head"><strong>{list.length === 1 ? 'The UN has voted' : `The UN has voted ${list.length} times`}</strong><button className="advisor-close" onClick={close} aria-label="Close UN report">✕</button></div>
      {list.slice(0, 3).map((x) => {
        const r = unReport(state, x)
        return (
          <div key={key(x)} className="un-report-vote">
            <div>{x.title} · <span className={x.passed ? 'num up' : 'num down'}>{x.passed ? 'Adopted' : r.veto.length ? `Vetoed by ${r.veto.map((v) => nameOf(state, v)).join(', ')}` : 'Not adopted'}</span></div>
            <VoteBar yes={r.yes.length} no={r.no.length} abstain={r.abstain.length} />
            {x.votes[me] && <div className="hub-muted">Our vote: {x.votes[me] === 'yes' ? 'for' : x.votes[me] === 'no' ? 'against' : 'abstained'}</div>}
          </div>
        )
      })}
      <button className="hub-btn" onClick={() => { close(); dismiss(); openUn('votes') }}>{list.length > 3 ? `See all ${list.length} votes` : 'See who voted how'}</button>
    </aside>
  )
}
