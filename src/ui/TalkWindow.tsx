import { useEffect, useRef, useState } from 'react'
import { useGameStore } from '@/state/gameStore'
import { formatShortGameDate } from '@/simulation/gameDate'
import { describe, facing, topicsFor } from '@/simulation/sim/talks'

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
    if (!id) return
    const key = (ev: KeyboardEvent) => { if (ev.key === 'Escape') close() }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [id, close])
  if (!id || !world?.sim || !e) return null

  const who = facing(world, e)
  const topics = topicsFor(world, id)
  const others = Object.entries(world.sim.talks ?? {}).filter(([x, t]) => x !== id && t.messages.length && world.entities[x]).sort((a, b) => Number(b[1].unread) - Number(a[1].unread) || b[1].lastTurn - a[1].lastTurn).slice(0, 8)
  const say = (text: string) => { if (!text.trim() || busy) return; setInput(''); void send(text) }

  return (
    <div className="advisor-overlay" onClick={(ev) => { if (ev.target === ev.currentTarget) close() }}>
      <div className="advisor-panel talk-panel" role="dialog" aria-label={`Talks with ${e.name}`}>
        <div className="advisor-header">
          <span className={`fi fi-${e.flagCode} talk-flag`} />
          <div className="talk-who">
            <h2>{e.name}</h2>
            <p>{who.leader} · {who.government}</p>
            <p>{who.style}{who.temper ? `. The leader is ${who.temper}` : ''}.</p>
          </div>
          <button onClick={close} className="advisor-close" aria-label="Close">✕</button>
        </div>
        <div className="talk-facts">
          <div><span>Relationship</span>{who.level} ({who.opinion > 0 ? '+' : ''}{who.opinion})</div>
          <div title="How dangerous they think we are, whatever they think of us"><span>Sees us as a threat</span>{who.threat}</div>
          <div><span>Our word is worth</span>{Math.round(world.sim.nations[world.playerEntityId]?.conduct?.credibility ?? 70)} of 100</div>
        </div>
        {others.length > 0 && (
          <div className="talk-others">
            {others.map(([x, t]) => <button key={x} className={t.unread ? 'unread' : undefined} onClick={() => open(x)}>{world.entities[x].name}{t.unread ? ' •' : ''}</button>)}
          </div>
        )}
        <div className="advisor-log" ref={log} aria-live="polite">
          {count === 0 && <div className="talk-date">No talks with {e.name} yet. Write in your own words, or pick a topic.</div>}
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
          <input value={input} onChange={(ev) => setInput(ev.target.value)} placeholder={`Write to the government of ${e.name}`} aria-label="Your message" />
          <button type="submit" className="primary" disabled={busy || !input.trim()}>Send</button>
        </form>
      </div>
    </div>
  )
}
