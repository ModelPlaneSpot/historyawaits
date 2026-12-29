import { useEffect, useState } from 'react'
import type { UnResolution, WorldState } from '@/domain/schemas'
import { useGameStore } from '@/state/gameStore'
import { formatShortGameDate } from '@/simulation/gameDate'
import { countUp, councilOf, influenceAtUn, nameOf } from '@/simulation/sim/order'
import { UnCouncil, UnDraft, UnPastVotes, UnPropose, UnStanding } from '../hub/OrderTabs'
import { unAwaiting, unDrafts, unSeat } from './unData'
import { VotingRecords } from './VotingRecords'

export const UnIcon = () => (
  <svg className="un-icon" viewBox="0 0 24 24" width="17" height="17" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="12" cy="11" r="6.5" />
    <path d="M5.5 11h13M12 4.5c2 1.9 2.8 4 2.8 6.5S14 15.6 12 17.5c-2-1.9-2.8-4-2.8-6.5S10 6.4 12 4.5z" />
    <path d="M3.2 8.5C2.6 13.5 5.5 18.5 10 20M20.8 8.5c.6 5-2.3 10-6.8 11.5" />
  </svg>
)

/** Number of drafts waiting for the player's vote. */
const useAwaiting = () => useGameStore((s) => (s.worldState?.sim?.order?.un && s.worldState.sim.orgs.UN?.active ? unAwaiting(s.worldState).length : 0))

/** Always in the top bar, next to International Chat. */
export function UnButton() {
  const waiting = useAwaiting()
  const open = useGameStore((s) => s.openUn)
  return (
    <button className={`topbar-un${waiting ? ' has-unread' : ''}`} onClick={() => open(waiting ? 'drafts' : undefined)} aria-label={`United Nations${waiting ? `, ${waiting} vote${waiting > 1 ? 's' : ''} waiting` : ''}`} title="United Nations: drafts, votes, vetoes and the Security Council">
      <UnIcon />
      <span className="topbar-un-long">United Nations</span><span className="topbar-un-short">UN</span>
      {waiting > 0 && <span className="chat-badge">{waiting}</span>}
    </button>
  )
}

const PAGES = [
  { id: 'drafts', label: 'Drafts before the UN' },
  { id: 'propose', label: 'Propose a resolution' },
  { id: 'council', label: 'Security Council' },
  { id: 'records', label: 'Voting records' },
  { id: 'votes', label: 'Past votes' },
] as const

/** The United Nations, as a window of its own: pages on the left,
 *  the page on the right. Orders sent from here keep it open. */
export function UnWindow() {
  const open = useGameStore((s) => s.unOpen)
  const hidden = useGameStore((s) => s.chatOpen || s.hubTab !== null)
  const world = useGameStore((s) => s.worldState)
  const view = useGameStore((s) => s.unView)
  const show = useGameStore((s) => s.openUn)
  const close = useGameStore((s) => s.closeUn)
  const submit = useGameStore((s) => s.submitCommand)
  const busy = useGameStore((s) => s.busy)
  const [reply, setReply] = useState<{ view: string; text: string; ok: boolean } | null>(null)
  useEffect(() => {
    if (!open || hidden) return
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') close() }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [open, hidden, close])
  if (!open || hidden || !world?.sim) return null
  const order = async (text: string) => {
    const before = useGameStore.getState().log.length
    setReply(null)
    await submit(text)
    const added = useGameStore.getState().log.slice(before).filter((x) => x.kind !== 'player')
    const last = added.find((x) => x.kind === 'result' || x.kind === 'error') ?? added[added.length - 1]
    if (last) setReply({ view: useGameStore.getState().unView, text: last.text, ok: last.kind !== 'error' })
  }
  const go = (text: string) => void order(text)
  const said = reply && reply.view === view ? reply : null
  const alive = !!world.sim.order?.un && !!world.sim.orgs.UN?.active
  const drafts = alive ? unDrafts(world) : []
  const draft = drafts.find((x) => x.id === view) ?? null
  const page = draft || view === 'menu' ? 'drafts' : view
  return (
    <div className="chat-overlay" onClick={(e) => { if (e.target === e.currentTarget) close() }}>
      <div className={`chat-window un-window${view !== 'menu' ? ' has-main' : ''}`} role="dialog" aria-label="United Nations">
        <nav className="chat-side" aria-label="United Nations pages">
          <div className="chat-side-head"><UnIcon /><h2>United Nations</h2><button className="chat-x chat-side-close" onClick={close} aria-label="Close">✕</button></div>
          {alive && <div className="un-seat"><strong>{unSeat(world)}</strong><span>Influence {influenceAtUn(world, world.playerEntityId)}/100 · {councilOf(world).length} on the Council</span></div>}
          <div className="chat-list">
            {PAGES.map((p) => (
              <div key={p.id} className="un-group">
                <button className={`chat-item un-page${page === p.id && !draft ? ' on' : ''}`} onClick={() => show(p.id)}>
                  <span className="chat-item-text"><span className="chat-item-top"><strong>{p.label}</strong></span></span>
                  {p.id === 'drafts' && drafts.length > 0 && <span className="un-count">{drafts.length}</span>}
                </button>
                {p.id === 'drafts' && drafts.map((x) => <DraftItem key={x.id} world={world} x={x} on={x.id === view} pick={() => show(x.id)} />)}
              </div>
            ))}
          </div>
        </nav>
        <div className="chat-main un-main">
          <div className="un-head">
            <button className="chat-x chat-back" onClick={() => show('menu')} aria-label="Back">‹</button>
            <h3>{draft ? draft.title : PAGES.find((p) => p.id === page)?.label ?? 'United Nations'}</h3>
            <button className="chat-x" onClick={close} aria-label="Close United Nations">✕</button>
          </div>
          <div className="un-body hub-sys">
            {(busy || said) && <div className={`un-reply${said && !said.ok ? ' bad' : ''}`} role="status">{busy ? 'Our diplomats are on it…' : said!.text}</div>}
            {!alive ? <div className="hub-empty">The United Nations no longer exists.</div>
              : draft ? <UnDraft key={draft.id} state={world} x={draft} order={go} />
                : page === 'propose' ? <UnPropose state={world} order={go} />
                  : page === 'council' ? <UnCouncil state={world} order={go} />
                    : page === 'records' ? <VotingRecords state={world} />
                    : page === 'votes' ? <UnPastVotes state={world} max={60} />
                      : <Drafts world={world} drafts={drafts} order={go} pick={show} />}
          </div>
        </div>
      </div>
    </div>
  )
}

function DraftItem({ world, x, on, pick }: { world: WorldState; x: UnResolution; on: boolean; pick: () => void }) {
  const me = world.playerEntityId
  const c = countUp(world, x)
  const mine = x.pledges[me]
  const waiting = !mine && unAwaiting(world).some((y) => y.id === x.id)
  return (
    <button className={`chat-item un-draft${on ? ' on' : ''}${waiting ? ' unread' : ''}`} onClick={pick}>
      <span className="chat-item-text">
        <span className="chat-item-top"><strong>{x.title}</strong><time>{formatShortGameDate(x.voteTurn)}</time></span>
        <small>{x.council ? 'Council' : 'Assembly'} · {c.passes ? 'would pass' : c.veto.length ? `veto by ${c.veto.map((v) => nameOf(world, v)).join(', ')}` : 'would fail'} · {c.yes.length} yes, {c.no.length} no{mine ? ` · we: ${mine}` : waiting ? ' · your vote' : ''}</small>
      </span>
      {waiting && <span className="chat-badge">!</span>}
    </button>
  )
}

function Drafts({ world, drafts, order, pick }: { world: WorldState; drafts: UnResolution[]; order: (t: string) => void; pick: (id: string) => void }) {
  return (
    <>
      <UnStanding state={world} />
      {drafts.length === 0 && (
        <section className="hub-card un-empty">
          <p>No draft is waiting for a vote. Governments bring drafts when wars, nuclear programmes, pandemics or blocked straits make the news, and so can you.</p>
          <button className="primary" onClick={() => pick('propose')}>Propose a resolution</button>
        </section>
      )}
      {drafts.map((x) => <UnDraft key={x.id} state={world} x={x} order={order} />)}
    </>
  )
}
