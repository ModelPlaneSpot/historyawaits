import { useEffect, useMemo, useState } from 'react'
import type { UnResolution, WorldState } from '@/domain/schemas'
import { useGameStore } from '@/state/gameStore'
import { formatShortGameDate } from '@/simulation/gameDate'
import { countUp, councilOf, influenceAtUn, nameOf, openSessions, sessionsOf } from '@/simulation/sim/order'
import { UnCouncil, UnDraft, UnPastVotes, UnPropose, UnStanding } from '../hub/OrderTabs'
import { AssemblyHall } from './AssemblyHall'
import { CouncilChamber } from './CouncilChamber'
import { DelegationCard, Proceedings } from './HallPanel'
import { draftToShow, sessionToShow, useTally, useVoting, type Give } from './hallData'
import { DelegationsPage, SessionsPage } from './UnPages'
import { VoteMap } from './VoteMap'
import { VotingRecords } from './VotingRecords'
import './un.css'
import { unAwaiting, unDrafts, unSeat } from './unData'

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
    <button className={`topbar-un${waiting ? ' has-unread' : ''}`} onClick={() => open()} aria-label={`United Nations${waiting ? `, ${waiting} vote${waiting > 1 ? 's' : ''} waiting` : ''}`} title="United Nations: the assembly hall, debates, votes and the Security Council">
      <UnIcon />
      <span className="topbar-un-long">United Nations</span><span className="topbar-un-short">UN</span>
      {waiting > 0 && <span className="chat-badge">{waiting}</span>}
    </button>
  )
}

const PAGES = [
  { id: 'hall', label: 'Assembly hall', wide: true },
  { id: 'council', label: 'Security Council', wide: true },
  { id: 'map', label: 'World voting map', wide: false },
  { id: 'delegations', label: 'Country delegations', wide: false },
  { id: 'sessions', label: 'Meetings', wide: false },
  { id: 'drafts', label: 'Drafts before the UN', wide: false },
  { id: 'propose', label: 'Propose a resolution', wide: false },
  { id: 'records', label: 'Voting records', wide: false },
  { id: 'votes', label: 'Past votes', wide: false },
] as const

/** The United Nations, as a window of its own: the hall of the General
 *  Assembly first, the other pages beside it. Orders keep it open. */
export function UnWindow() {
  const open = useGameStore((s) => s.unOpen)
  const hidden = useGameStore((s) => s.chatOpen || s.hubTab !== null)
  const world = useGameStore((s) => s.worldState)
  if (!open || hidden || !world?.sim) return null
  return <Window world={world} />
}
interface Shown { session: string | null; councilSession: string | null; draft: string | null; speech: string | null }
function Window({ world }: { world: WorldState }) {
  const view = useGameStore((s) => s.unView)
  const show = useGameStore((s) => s.openUn)
  const close = useGameStore((s) => s.closeUn)
  const submit = useGameStore((s) => s.submitCommand)
  const prepared = useGameStore((s) => s.submitLibraryAction)
  const busy = useGameStore((s) => s.busy)
  const [reply, setReply] = useState<{ view: string; text: string; ok: boolean } | null>(null)
  const [shown, setShown] = useState<Shown>({ session: null, councilSession: null, draft: null, speech: null })
  const [picked, setPicked] = useState<string | null>(null)
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') close() }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [close])
  const alive = !!world.sim!.order?.un && !!world.sim!.orgs.UN?.active
  const drafts = useMemo(() => (alive ? unDrafts(world) : []), [alive, world])
  const council = view === 'council'
  // An open draft, or one just decided while its page is on the screen.
  const single = alive ? world.sim!.order!.un.resolutions.find((x) => x.id === view) ?? null : null
  const session = alive ? sessionToShow(world, council ? shown.councilSession : shown.session, council) : null
  // Pages without a hall show the draft last looked at, in either body.
  const pageDraft = view === 'map' || view === 'delegations' ? (alive ? world.sim!.order!.un.resolutions.find((x) => x.id === shown.draft) ?? drafts[0] ?? world.sim!.order!.un.resolutions[world.sim!.order!.un.resolutions.length - 1] ?? null : null) : null
  const draft = pageDraft ?? (alive ? draftToShow(world, session, shown.draft) : null)
  const tally = useTally(world, draft)
  const { progress, replay } = useVoting(draft)
  const speech = session ? session.speeches.find((x) => x.id === shown.speech) ?? session.speeches[session.speeches.length - 1] ?? null : null
  const give: Give = (o) => {
    const before = useGameStore.getState().log.length
    setReply(null)
    const note = typeof o === 'string' ? '' : o.note
    if (note.startsWith('un_ballot|')) setShown((x) => ({ ...x, draft: note.slice(10) }))
    void (async () => {
      if (typeof o === 'string') await submit(o)
      else await prepared(o.label, { steps: [{ actor: world.playerEntityId, action: 'civic_order', target: o.target ?? null, organization: null, treatyType: null, quantity: null, unit: null, percent: null, note: o.note }] }, false)
      const now = useGameStore.getState()
      const added = now.log.slice(before).filter((x) => x.kind !== 'player')
      const last = added.find((x) => x.kind === 'result' || x.kind === 'error') ?? added[added.length - 1]
      if (!last) return
      const ok = last.kind !== 'error'
      if (ok && /^un_(?:next|hear|speak|session)/.test(note)) setShown((x) => ({ ...x, speech: null }))
      if (ok && note.startsWith('un_session|') && now.worldState) {
        const x = [...sessionsOf(now.worldState)].reverse().find((y) => y.callerId === world.playerEntityId)
        if (x) { setShown((y) => ({ ...y, [x.council ? 'councilSession' : 'session']: x.id, draft: null, speech: null })); setPicked(null); show(x.council ? 'council' : 'hall') }
      }
      // What was said in the hall is on the screen already.
      if (!ok || !/^un_(?:next|hear)/.test(note)) setReply({ view: useGameStore.getState().unView, text: last.text, ok })
    })()
  }
  const go = (text: string) => give(text)
  const goPage = (v: string) => { if (v === 'hall' || v === 'council' || v === 'map') setPicked(null); show(v) }
  const said = reply && reply.view === view ? reply : null
  const page = single ? 'drafts' : view === 'menu' ? 'hall' : view
  const wide = page === 'hall' || page === 'council'
  const pickSession = (id: string, inCouncil = council) => setShown({ ...shown, [inCouncil ? 'councilSession' : 'session']: id, draft: null, speech: null })
  const watch = (x: UnResolution) => { setShown({ ...shown, [x.council ? 'councilSession' : 'session']: x.sessionId ?? null, draft: x.id, speech: null }); setPicked(null); show(x.council ? 'council' : 'hall') }
  const Scene = council ? CouncilChamber : AssemblyHall
  const answer = (busy || said) && <div className={`un-reply${said && !said.ok ? ' bad' : ''}`} role="status">{busy ? 'Our diplomats are on it…' : said!.text}</div>
  const card = picked && <DelegationCard key={picked} state={world} id={picked} draft={draft} session={wide ? session : null} give={give} close={() => setPicked(null)} />
  return (
    <div className="chat-overlay un-overlay" onClick={(e) => { if (e.target === e.currentTarget) close() }}>
      <div className={`chat-window un-window${view !== 'menu' ? ' has-main' : ''}`} role="dialog" aria-label="United Nations">
        <nav className="chat-side" aria-label="United Nations pages">
          <div className="chat-side-head"><UnIcon /><h2>United Nations</h2><button className="chat-x chat-side-close" onClick={close} aria-label="Close">✕</button></div>
          {alive && <div className="un-seat"><strong>{unSeat(world)}</strong><span>Influence {influenceAtUn(world, world.playerEntityId)}/100 · {councilOf(world).length} on the Council</span></div>}
          <div className="chat-list">
            {PAGES.map((p) => (
              <div key={p.id} className="un-group">
                <button className={`chat-item un-page${page === p.id && !single ? ' on' : ''}`} onClick={() => goPage(p.id)}>
                  <span className="chat-item-text"><span className="chat-item-top"><strong>{p.label}</strong></span></span>
                  {p.id === 'drafts' && drafts.length > 0 && <span className="un-count">{drafts.length}</span>}
                  {(p.id === 'hall' || p.id === 'council') && alive && openSessions(world).some((x) => x.council === (p.id === 'council')) && <span className="un-live">In session</span>}
                </button>
                {p.id === 'drafts' && drafts.map((x) => <DraftItem key={x.id} world={world} x={x} on={x.id === view} pick={() => show(x.id)} />)}
              </div>
            ))}
          </div>
        </nav>
        <div className="chat-main un-main">
          <div className="un-head">
            <button className="chat-x chat-back" onClick={() => show('menu')} aria-label="Back">‹</button>
            <h3>{single ? single.title : PAGES.find((p) => p.id === page)?.label ?? 'United Nations'}</h3>
            {(page === 'map' || page === 'delegations') && draft && <select aria-label="Draft" className="un-pick" value={draft.id} onChange={(e) => setShown({ ...shown, draft: e.target.value })}>{[...world.sim!.order!.un.resolutions].reverse().map((x) => <option key={x.id} value={x.id}>{x.passed === null ? 'Open: ' : ''}{x.title} ({formatShortGameDate(x.voteTurn)})</option>)}</select>}
            <button className="chat-x" onClick={close} aria-label="Close United Nations">✕</button>
          </div>
          {!alive ? <div className="un-body hub-sys"><div className="hub-empty">The United Nations no longer exists.</div></div> : wide ? (
            <div className={`un-stage${picked ? ' picked' : ''}`}>
              <Scene state={world} session={session} draft={draft} tally={tally} speech={speech} progress={progress} selected={picked} pick={setPicked} />
              <aside className="un-aside" aria-label={picked ? 'Delegation' : 'Proceedings'}>
                {answer}
                {card || <Proceedings key={session?.id ?? 'none'} state={world} session={session} draft={draft} speech={speech} showSpeech={(id) => setShown({ ...shown, speech: id })} give={give} busy={busy} go={goPage} pickSession={pickSession} council={council} replay={replay} />}
                {council && !picked && <UnCouncil state={world} order={go} />}
              </aside>
            </div>
          ) : (
            <div className={`un-split${card ? ' picked' : ''}`}>
              <div className="un-body hub-sys">
                {answer}
                {single ? <><UnDraft key={single.id} state={world} x={single} order={go} />{single.sessionId && <button className="primary un-watch" onClick={() => watch(single)}>{single.passed === null ? 'Follow it in the hall' : 'See it in the hall'}</button>}</>
                  : page === 'propose' ? <UnPropose state={world} order={go} />
                    : page === 'map' ? <VoteMap state={world} tally={tally} selected={picked} pick={setPicked} />
                      : page === 'delegations' ? <DelegationsPage state={world} tally={tally} selected={picked} pick={setPicked} />
                        : page === 'sessions' ? <SessionsPage state={world} give={give} busy={busy} show={(id, c) => { pickSession(id, c); goPage(c ? 'council' : 'hall') }} />
                          : page === 'records' ? <VotingRecords state={world} />
                          : page === 'votes' ? <UnPastVotes state={world} max={60} />
                            : <Drafts world={world} drafts={drafts} order={go} pick={show} />}
              </div>
              {card && (page === 'map' || page === 'delegations') && <aside className="un-aside">{card}</aside>}
            </div>
          )}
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
