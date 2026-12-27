import { useEffect, useRef, useState } from 'react'
import { useGameStore } from '@/state/gameStore'
import { formatShortGameDate } from '@/simulation/gameDate'
import { describe, facing, topicsFor } from '@/simulation/sim/talks'
import { partnerName, talkPartners } from '@/simulation/sim/talkPartners'

/** A conversation with another government (sim/talks.ts decides what it
 *  answers; anything agreed here is already in force). */
export function TalkWindow() {
  const id = useGameStore((s) => s.talkId)
  const world = useGameStore((s) => s.worldState)
  const close = useGameStore((s) => s.closeTalk)
  const open = useGameStore((s) => s.openTalk)
  const send = useGameStore((s) => s.sendTalk)
  const busy = useGameStore((s) => s.busy)
  const [input, setInput] = useState('')
  const log = useRef<HTMLDivElement>(null)
  const e = id && world ? world.entities[id] : null
  const talk = id ? world?.sim?.talks?.[id] : undefined
  const count = talk?.messages.length ?? 0

  useEffect(() => { log.current?.scrollTo({ top: log.current.scrollHeight }) }, [count, id])
  useEffect(() => {
    if (id === null) return
    const key = (ev: KeyboardEvent) => { if (ev.key === 'Escape') close() }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [id, close])
  if (id === '' && world?.sim) return <TalkDirectory />
  if (!id || !world?.sim || !e) return null

  const who = facing(world, e)
  const shown = partnerName(world, id)
  const openList = useGameStore.getState().openTalks
  const topics = topicsFor(world, id)
  const others = Object.entries(world.sim.talks ?? {}).filter(([x, t]) => x !== id && t.messages.length && world.entities[x]).sort((a, b) => Number(b[1].unread) - Number(a[1].unread) || b[1].lastTurn - a[1].lastTurn).slice(0, 8)
  const say = (text: string) => { if (!text.trim() || busy) return; setInput(''); void send(text) }

  return (
    <div className="advisor-overlay" onClick={(ev) => { if (ev.target === ev.currentTarget) close() }}>
      <div className="advisor-panel talk-panel" role="dialog" aria-label={`Talks with ${shown.name}`}>
        <div className="advisor-header">
          <span className={`fi fi-${e.flagCode} talk-flag`} />
          <div className="talk-who">
            <h2>{shown.name}</h2>
            {shown.note && <p className="talk-group-note">Not a state: it {shown.note}. Anything agreed here binds the {e.name.replace(/^the\s+/i, '')}.</p>}
            <p>{who.leader} · {who.government}</p>
            <p>{who.style}{who.temper ? `. The leader is ${who.temper}` : ''}.</p>
          </div>
          <button onClick={openList} className="talk-list-btn" title="Everyone you can talk to">All talks</button>
          <button onClick={close} className="advisor-close" aria-label="Close">✕</button>
        </div>
        <div className="talk-facts">
          <div><span>Relationship</span>{who.level} ({who.opinion > 0 ? '+' : ''}{who.opinion})</div>
          <div title="How dangerous they think we are, whatever they think of us"><span>Sees us as a threat</span>{who.threat}</div>
          <div><span>Our word is worth</span>{Math.round(world.sim.nations[world.playerEntityId]?.conduct?.credibility ?? 70)} of 100</div>
        </div>
        {others.length > 0 && (
          <div className="talk-others">
            {others.map(([x, t]) => <button key={x} className={t.unread ? 'unread' : undefined} onClick={() => open(x)}>{partnerName(world, x).name}{t.unread ? ' •' : ''}</button>)}
          </div>
        )}
        <div className="advisor-log" ref={log} aria-live="polite">
          {count === 0 && <div className="talk-date">No talks with {shown.name} yet. Write in your own words, or pick a topic.</div>}
          {talk?.messages.map((m, i) => (
            <div key={i} style={{ display: 'contents' }}>
              {(i === 0 || talk.messages[i - 1].turn !== m.turn) && <div className="talk-date">{formatShortGameDate(m.turn)}</div>}
              <div className={m.from === 'record' ? 'talk-record' : `advisor-message ${m.from === 'us' ? 'user' : 'assistant'}`}>{m.text}</div>
            </div>
          ))}
        </div>
        {talk?.open && (
          <div className="talk-open">
            <p><strong>On the table:</strong> {describe(world, talk.open)}</p>
            <div>
              <button className="primary" disabled={busy} onClick={() => say('We accept.')}>Accept</button>
              <button disabled={busy} onClick={() => say('No, we decline.')}>Decline</button>
              <button disabled={busy} onClick={() => say('Why?')}>Ask why</button>
            </div>
          </div>
        )}
        <div className="advisor-suggestions talk-topics">
          {topics.map((t) => <button key={t.short} title={t.text} disabled={busy} onClick={() => setInput(t.text)}>{t.short[0].toUpperCase() + t.short.slice(1)}</button>)}
        </div>
        <form className="advisor-input-row" onSubmit={(ev) => { ev.preventDefault(); say(input) }}>
          <input value={input} onChange={(ev) => setInput(ev.target.value)} placeholder={shown.note ? `Write to ${shown.name}` : `Write to the government of ${e.name}`} aria-label="Your message" />
          <button type="submit" className="primary" disabled={busy || !input.trim()}>Send</button>
        </form>
      </div>
    </div>
  )
}

/** Everyone the player can talk to: governments waiting for an answer
 *  first, then the groups that govern a territory, then every country. */
function TalkDirectory() {
  const world = useGameStore((s) => s.worldState)!
  const close = useGameStore((s) => s.closeTalk)
  const open = useGameStore((s) => s.openTalk)
  const [q, setQ] = useState('')
  const all = talkPartners(world)
  const want = q.trim().toLowerCase()
  const match = (p: (typeof all)[number]) => !want || p.name.toLowerCase().includes(want) || (world.entities[p.id]?.name.toLowerCase().includes(want) ?? false)
  const shown = all.filter(match)
  const waiting = shown.filter((p) => p.unread || p.open)
  const recent = shown.filter((p) => !p.unread && !p.open && p.lastTurn >= 0).sort((a, b) => b.lastTurn - a.lastTurn).slice(0, 6)
  const groups = shown.filter((p) => p.group)
  const row = (p: (typeof all)[number]) => (
    <button key={p.id} className={`talk-row${p.unread ? ' unread' : ''}`} onClick={() => open(p.id)}>
      <span className={`fi fi-${p.flagCode}`} />
      <span className="talk-row-name">{p.name}{p.note && <small> · {p.note}</small>}</span>
      <span className="talk-row-level">{p.unread ? 'New message' : p.open ? 'Offer open' : `${p.level} (${p.opinion > 0 ? '+' : ''}${p.opinion})`}</span>
    </button>
  )
  useEffect(() => {
    const key = (ev: KeyboardEvent) => { if (ev.key === 'Escape') close() }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [close])
  return (
    <div className="advisor-overlay" onClick={(ev) => { if (ev.target === ev.currentTarget) close() }}>
      <div className="advisor-panel talk-panel talk-directory" role="dialog" aria-label="Talks">
        <div className="advisor-header">
          <div className="talk-who">
            <h2>Talks</h2>
            <p>Write to any government, or to a group that governs a territory.</p>
          </div>
          <button onClick={close} className="advisor-close" aria-label="Close">✕</button>
        </div>
        <div className="talk-search">
          <input autoFocus value={q} onChange={(ev) => setQ(ev.target.value)} placeholder="Search: Japan, Brazil, Hamas..." aria-label="Search countries" onKeyDown={(ev) => { if (ev.key === 'Enter' && shown[0]) open(shown[0].id) }} />
        </div>
        <div className="talk-list">
          {waiting.length > 0 && <><h3>Waiting for your answer</h3>{waiting.map(row)}</>}
          {recent.length > 0 && <><h3>Recent</h3>{recent.map(row)}</>}
          {groups.length > 0 && <><h3>Groups governing a territory</h3>{groups.map(row)}</>}
          <h3>Countries</h3>
          {shown.filter((p) => !p.group).map(row)}
          {shown.length === 0 && <div className="talk-date">Nobody called "{q}".</div>}
        </div>
      </div>
    </div>
  )
}
