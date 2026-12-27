import { useEffect, useRef, useState } from 'react'
import type { Chat, ChatHint, ChatMessage, ChatProposal, WorldState } from '@/domain/schemas'
import { useGameStore } from '@/state/gameStore'
import { formatShortGameDate } from '@/simulation/gameDate'
import { activeMembers, chatName } from '@/simulation/sim/chat/store'
import { describe, topicsFor } from '@/simulation/sim/talks'
import { leaderLine, partnerName } from '@/simulation/sim/talkPartners'
import { opinionOf } from '@/simulation/sim/negotiation'
import { relationLevel } from '@/simulation/sim/relations'
import { ActionMenu } from './ActionMenu'
import { ChatInfo } from './ChatInfo'

const PAGE = 120
const ANSWER = { accept: 'Accepted', reject: 'Refused', modify: 'Other terms', pending: 'Deliberating' } as const
const ORDER = ['modify', 'pending', 'accept', 'reject'] as const

/** One conversation. `chat` is null while the first message to a
 *  government (`withId`) has not been written yet. */
export function ChatView({ world, chat, withId }: { world: WorldState; chat: Chat | null; withId: string | null }) {
  const act = useGameStore((s) => s.chatDo)
  const back = useGameStore((s) => s.openChats)
  const closeAll = useGameStore((s) => s.closeChat)
  const busy = useGameStore((s) => s.busy)
  const error = useGameStore((s) => s.chatError)
  const [text, setText] = useState('')
  const [sending, setSending] = useState('')
  const [info, setInfo] = useState(() => window.innerWidth > 1180)
  const [menu, setMenu] = useState<{ start: Parameters<typeof ActionMenu>[0]['start'] } | null>(null)
  const [naming, setNaming] = useState<string | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [shown, setShown] = useState(PAGE)
  const log = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLTextAreaElement>(null)
  const count = chat?.messages.length ?? 0
  useEffect(() => { log.current?.scrollTo({ top: log.current.scrollHeight }) }, [count, sending])
  useEffect(() => { if (chat?.unread && !busy) void act({ op: 'read', chatId: chat.id }) }, [chat?.id, chat?.unread, busy, act])

  const me = world.playerEntityId
  const other = chat ? (chat.group ? null : chat.memberIds[0]) : withId
  const e = other ? world.entities[other] : null
  const members = chat ? activeMembers(world, chat) : withId ? [withId] : []
  const talk = other ? world.sim?.talks?.[other] : undefined
  const onTable = chat && talk?.open && talk.chatId === chat.id && !chat.proposals.some((p) => p.answers[other!]?.answer === 'modify') ? talk.open : null
  const who = other ? partnerName(world, other) : null
  const say = (t: string) => {
    if (!t.trim() || busy || (!chat && !withId)) return
    setText('')
    setSending(t)
    void act(chat ? { op: 'say', chatId: chat.id, text: t } : { op: 'write', countryId: withId!, text: t }).then((ok) => { setSending(''); if (!ok) setText(t) })
    box.current?.focus()
  }
  const hint = (h: ChatHint) => { if (!chat) return; if (h.kind === 'invite') void act({ op: 'invite', chatId: chat.id, ids: h.ids }); else if (h.action) setMenu({ start: { action: h.action, form: h.form, ids: h.ids } }) }
  const rename = () => { if (chat && naming?.trim()) void act({ op: 'rename', chatId: chat.id, title: naming }); setNaming(null) }
  const wars = Object.values(world.wars).filter((w) => w.active && !w.isCivilWar && world.entities[w.attackerIds[0]] && world.entities[w.defenderIds[0]])
  const ideas = other ? topicsFor(world, other) : [
    ...wars.slice(0, 2).map((w) => ({ short: `war ${world.entities[w.attackerIds[0]].name}–${world.entities[w.defenderIds[0]].name}`, text: `What is your position on the war between ${world.entities[w.attackerIds[0]].name} and ${world.entities[w.defenderIds[0]].name}?` })),
    { short: 'climate', text: 'What does each of you think about a common climate target?' }, { short: 'trade', text: 'Should we lower our tariffs together?' }, { short: 'arms control', text: 'Would you be ready to limit military spending together?' }, { short: 'security', text: 'What do you see as the greatest threat to security today?' },
  ]
  const list = chat ? chat.messages.slice(-shown) : []
  const title = chat?.title ?? who?.name ?? ''

  return (
    <div className={`chat-main${info && chat ? ' with-info' : ''}`}>
      <div className="chat-col">
        <header className="chat-head">
          <button className="chat-back" onClick={back} aria-label="All conversations">‹</button>
          <span className="chat-flags big">{members.slice(0, 4).map((x) => <span key={x} className={`fi fi-${world.entities[x].flagCode}`} title={world.entities[x].name} />)}{members.length > 4 && <small>+{members.length - 4}</small>}</span>
          <div className="chat-head-text">
            {naming != null ? <form onSubmit={(ev) => { ev.preventDefault(); rename() }}><input autoFocus value={naming} maxLength={80} onChange={(ev) => setNaming(ev.target.value)} onBlur={rename} aria-label="New title" onKeyDown={(ev) => { if (ev.key === 'Escape') { ev.stopPropagation(); setNaming(null) } }} /></form> : <h2>{title}</h2>}
            {e ? <p>{leaderLine(e).leader} · {leaderLine(e).government} · {relationLevel(opinionOf(world, other!, me))} ({Math.round(opinionOf(world, other!, me))})</p>
              : <p title={members.map((x) => chatName(world, x)).join(', ')}>You and {members.map((x) => chatName(world, x)).join(', ')}</p>}
            {who?.note && <p>Not a state: it {who.note}. Anything agreed here binds the {e!.name.replace(/^the\s+/i, '')}.</p>}
          </div>
          {chat && (
            <div className="chat-head-tools">
              <button onClick={() => setNaming(chat.title)}>Rename</button>
              <button disabled={busy} onClick={() => void act({ op: 'archive', chatId: chat.id, archived: !chat.archived })}>{chat.archived ? 'Unarchive' : 'Archive'}</button>
              <button onClick={() => setDeleting(true)}>Delete</button>
              <button aria-pressed={info} onClick={() => setInfo(!info)}>{chat.group ? 'Participants' : 'Details'}</button>
            </div>
          )}
          <button className="chat-x chat-close" onClick={closeAll} aria-label="Close International Chat">✕</button>
        </header>
        {deleting && chat && (
          <div className="chat-confirm" role="alertdialog" aria-label="Delete conversation">
            <span>Delete this conversation? Treaties and everything else agreed in it stay in force.</span>
            <button onClick={() => setDeleting(false)}>Keep it</button>
            <button className="danger" disabled={busy} onClick={() => { setDeleting(false); void act({ op: 'delete', chatId: chat.id }) }}>Delete</button>
          </div>
        )}
        <div className="chat-log" ref={log} aria-live="polite">
          {chat && count > shown && <button className="chat-earlier" onClick={() => setShown(shown + 400)}>Show earlier messages ({count - shown})</button>}
          {!count && !sending && <p className="chat-empty">{chat?.group ? 'The conversation is open. Put a question to everyone, speak to one country by name ("Germany, what do you think?"), or make a formal proposal with Actions.' : `Nothing has been said yet. Write to ${title} in your own words, or make a formal proposal with Actions.`}</p>}
          {list.map((m, i) => <Line key={m.id} world={world} chat={chat!} m={m} day={i === 0 || list[i - 1].turn !== m.turn} same={i > 0 && list[i - 1].from === m.from && list[i - 1].turn === m.turn} onHint={hint} />)}
          {sending && <><div className="chat-row mine"><div className="chat-bubble">{sending}</div></div><p className="chat-empty">{members.length > 1 ? 'The governments are reading your message...' : 'Waiting for an answer...'}</p></>}
        </div>
        {error && <p className="chat-error" role="alert">{error}</p>}
        {onTable && (
          <div className="chat-table">
            <p><strong>On the table:</strong> {describe(world, onTable)}</p>
            <button className="primary" disabled={busy} onClick={() => say('We accept.')}>Accept</button>
            <button disabled={busy} onClick={() => say('No, we decline.')}>Decline</button>
            <button disabled={busy} onClick={() => say('Why?')}>Ask why</button>
          </div>
        )}
        {menu && chat && <ActionMenu key={menu.start?.action ?? 'all'} world={world} chat={chat} start={menu.start} onDone={() => setMenu(null)} />}
        <div className="chat-ideas">{ideas.map((t) => <button key={t.short} title={t.text} onClick={() => { setText(t.text); box.current?.focus() }}>{t.short[0].toUpperCase() + t.short.slice(1)}</button>)}</div>
        <form className="chat-input" onSubmit={(ev) => { ev.preventDefault(); say(text) }}>
          {chat && <button type="button" className="chat-action-btn" aria-expanded={!!menu} onClick={() => setMenu(menu ? null : { start: null })}>Actions</button>}
          <textarea ref={box} rows={1} value={text} maxLength={1000} onChange={(ev) => setText(ev.target.value)} placeholder={chat?.group ? 'Write to everyone, or begin with a name: "France, ..."' : `Write to ${title}`} aria-label="Your message" onKeyDown={(ev) => { if (ev.key === 'Enter' && !ev.shiftKey && !ev.nativeEvent.isComposing) { ev.preventDefault(); say(text) } }} />
          <button type="submit" className="primary" disabled={busy || !text.trim()}>Send</button>
        </form>
      </div>
      {info && chat && <ChatInfo world={world} chat={chat} onClose={() => setInfo(false)} onName={(n) => { setText((t) => (t.trim() ? `${t.trimEnd()} ${n} ` : `${n}, `)); if (window.innerWidth <= 900) setInfo(false); box.current?.focus() }} />}
    </div>
  )
}

function Line({ world, chat, m, day, same, onHint }: { world: WorldState; chat: Chat; m: ChatMessage; day: boolean; same: boolean; onHint: (h: ChatHint) => void }) {
  const me = world.playerEntityId
  const e = world.entities[m.from]
  const re = m.replyTo ? chat.messages.find((x) => x.id === m.replyTo) : null
  const quote = re && re.from !== me && re.from !== m.from && world.entities[re.from] ? re : null
  const p = m.proposalId ? chat.proposals.find((x) => x.id === m.proposalId) : null
  const card = p && p.fromId === m.from ? p : null
  return (
    <>
      {day && <div className="chat-day">{formatShortGameDate(m.turn)}</div>}
      {m.from === 'record' || m.from === 'note' ? <div className={`chat-${m.from}`}>{m.text}</div> : (
        <div className={`chat-row${m.from === me ? ' mine' : ''}${m.mood && m.from !== me ? ` ${m.mood}` : ''}`}>
          {m.from !== me && <span className={`fi fi-${e?.flagCode ?? 'xx'} chat-flag${same ? ' again' : ''}`} />}
          <div className="chat-bubble">
            {(m.from !== me || (m.to.length > 0 && chat.group)) && <div className="chat-from"><strong>{m.from === me ? 'You' : e ? chatName(world, m.from) : m.from}</strong>{chat.group && m.to.length > 0 && m.to.length < 4 && <span> to {m.to.map((x) => (x === me ? 'you' : (world.entities[x]?.name ?? x))).join(', ')}</span>}<time>{formatShortGameDate(m.turn)}</time></div>}
            {quote && <div className="chat-quote">{world.entities[quote.from].name}: {quote.text.slice(0, 90)}{quote.text.length > 90 ? '...' : ''}</div>}
            <div>{m.text}</div>
            {m.hint && <button className="chat-hint" onClick={() => onHint(m.hint!)}>{m.hint.label}</button>}
            {card && <Proposal world={world} chat={chat} p={card} />}
          </div>
        </div>
      )}
    </>
  )
}

function Proposal({ world, chat, p }: { world: WorldState; chat: Chat; p: ChatProposal }) {
  const act = useGameStore((s) => s.chatDo)
  const busy = useGameStore((s) => s.busy)
  const [all, setAll] = useState(false)
  const me = world.playerEntityId
  const answer = (countryId: string, accept: boolean) => void act({ op: 'answer', chatId: chat.id, proposalId: p.id, countryId, accept })
  if (p.fromId !== me) return (
    <div className="chat-proposal">
      <strong>{p.title}</strong>
      {p.status === 'open' ? <div className="chat-proposal-tools"><button className="primary" disabled={busy} onClick={() => answer(me, true)}>Accept</button><button disabled={busy} onClick={() => answer(me, false)}>Decline</button></div> : <small>{p.status === 'done' ? 'Accepted' : p.result === 'No answer came in time.' ? 'Lapsed without an answer' : 'Declined'}</small>}
    </div>
  )
  const l = Object.entries(p.answers).sort((a, b) => ORDER.indexOf(a[1].answer) - ORDER.indexOf(b[1].answer) || (world.entities[b[0]]?.economy.gdpUsd ?? 0) - (world.entities[a[0]]?.economy.gdpUsd ?? 0))
  const n = (v: keyof typeof ANSWER) => l.filter(([, a]) => a.answer === v).length
  const seen = all ? l : l.slice(0, Math.max(6, Math.min(12, n('modify'))))
  return (
    <div className="chat-proposal">
      <strong>{p.title}</strong>
      <div className="chat-tally">{ORDER.filter((v) => n(v)).map((v) => <span key={v} className={v}>{n(v)} {ANSWER[v].toLowerCase()}</span>)}</div>
      {seen.map(([id, a]) => (
        <div key={id} className="chat-answer">
          <span className={`fi fi-${world.entities[id]?.flagCode ?? 'xx'}`} />
          <span className="chat-pick-text"><span>{world.entities[id] ? chatName(world, id) : id} <em className={a.answer}>{ANSWER[a.answer]}</em></span><small>{a.counter ? `Would sign: ${describe(world, a.counter)}` : a.reason}</small></span>
          {a.answer === 'modify' && a.counter && <span className="chat-proposal-tools"><button className="primary" disabled={busy} onClick={() => answer(id, true)}>Accept terms</button><button disabled={busy} onClick={() => answer(id, false)}>Refuse</button></span>}
        </div>
      ))}
      {l.length > seen.length && <button className="chat-hint" onClick={() => setAll(true)}>Show all {l.length} answers</button>}
    </div>
  )
}
