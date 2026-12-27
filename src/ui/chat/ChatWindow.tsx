import { useEffect, useState } from 'react'
import type { Chat, WorldState } from '@/domain/schemas'
import { useGameStore } from '@/state/gameStore'
import { formatShortGameDate } from '@/simulation/gameDate'
import { activeMembers, chatName } from '@/simulation/sim/chat/store'
import { ChatIcon } from './ChatButton'
import { ChatView } from './ChatView'
import { NewChat } from './NewChat'

/** International Chat: conversations on the left, the open one on the right.
 *  What governments answer is decided in sim/chat. */
export function ChatWindow() {
  const open = useGameStore((s) => s.chatOpen)
  const world = useGameStore((s) => s.worldState)
  const chatId = useGameStore((s) => s.chatId)
  const withId = useGameStore((s) => s.chatWith)
  const picker = useGameStore((s) => s.chatPicker)
  const setPicker = useGameStore((s) => s.setChatPicker)
  const close = useGameStore((s) => s.closeChat)
  useEffect(() => {
    if (!open) return
    const key = (e: KeyboardEvent) => { if (e.key !== 'Escape') return; if (useGameStore.getState().chatPicker) setPicker(null); else close() }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [open, close, setPicker])
  if (!open || !world?.sim) return null
  const chat = chatId ? (world.sim.chats?.[chatId] ?? null) : null
  const busyMain = !!chat || (!!withId && !!world.entities[withId]) || !!picker
  return (
    <div className="chat-overlay" onClick={(e) => { if (e.target === e.currentTarget) close() }}>
      <div className={`chat-window${busyMain ? ' has-main' : ''}`} role="dialog" aria-label="International Chat">
        <Sidebar world={world} current={chat?.id ?? null} />
        {picker ? <NewChat key={picker.into ?? 'new'} world={world} start={picker.ids} into={picker.into} />
          : chat || withId ? <ChatView key={chat?.id ?? withId} world={world} chat={chat} withId={withId} />
            : (
              <div className="chat-main chat-welcome">
                <button className="chat-x chat-close" onClick={close} aria-label="Close International Chat">✕</button>
                <ChatIcon />
                <h2>Talk to the world</h2>
                <p>Write to one government in private, or bring as many as you like to one table. They speak for their own interests, answer each other, and sign only what suits them.</p>
                <button className="primary" onClick={() => setPicker({ ids: [], into: null })}>+ New Chat</button>
              </div>
            )}
      </div>
    </div>
  )
}

function Sidebar({ world, current }: { world: WorldState; current: string | null }) {
  const openChat = useGameStore((s) => s.openChat)
  const setPicker = useGameStore((s) => s.setChatPicker)
  const close = useGameStore((s) => s.closeChat)
  const [q, setQ] = useState('')
  const [archive, setArchive] = useState(false)
  const all = Object.values(world.sim!.chats ?? {})
  const want = q.trim().toLowerCase()
  const hit = (c: Chat) => !want || c.title.toLowerCase().includes(want) || c.memberIds.some((x) => (world.entities[x]?.name ?? '').toLowerCase().includes(want) || chatName(world, x).toLowerCase().includes(want))
  const found = (c: Chat) => (want.length > 2 ? c.messages.find((m) => m.text.toLowerCase().includes(want)) : undefined)
  const list = all.filter((c) => (want ? hit(c) || found(c) : c.archived === archive)).sort((a, b) => Number(b.unread > 0) - Number(a.unread > 0) || b.lastTurn - a.lastTurn || b.id.length - a.id.length || (b.id > a.id ? 1 : -1))
  const archived = all.filter((c) => c.archived).length
  return (
    <nav className="chat-side" aria-label="Conversations">
      <div className="chat-side-head"><ChatIcon /><h2>International Chat</h2><button className="chat-x chat-side-close" onClick={close} aria-label="Close">✕</button></div>
      <button className="primary chat-new-btn" onClick={() => setPicker({ ids: [], into: null })}>+ New Chat</button>
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search conversations" aria-label="Search conversations" />
      <div className="chat-list">
        {list.map((c) => {
          const ids = activeMembers(world, c)
          const last = [...c.messages].reverse().find((m) => m.from !== 'note') ?? c.messages[c.messages.length - 1]
          const m = want && !hit(c) ? found(c) : last
          const from = !m ? '' : m.from === world.playerEntityId ? 'You: ' : world.entities[m.from] && c.group ? `${world.entities[m.from].name}: ` : ''
          return (
            <button key={c.id} className={`chat-item${c.id === current ? ' on' : ''}${c.unread ? ' unread' : ''}`} onClick={() => openChat(c.id)}>
              <span className="chat-flags">{(ids.length ? ids : c.memberIds).slice(0, 3).map((x) => <span key={x} className={`fi fi-${world.entities[x]?.flagCode ?? 'xx'}`} />)}</span>
              <span className="chat-item-text">
                <span className="chat-item-top"><strong>{c.title}</strong><time>{formatShortGameDate(c.lastTurn)}</time></span>
                <small>{m ? `${from}${m.text}` : 'No messages yet'}</small>
              </span>
              {c.unread > 0 && <span className="chat-badge">{c.unread}</span>}
            </button>
          )
        })}
        {!list.length && <p className="chat-dim">{want ? `Nothing found for "${q}".` : archive ? 'No archived conversations.' : 'No conversations yet.'}</p>}
      </div>
      {(archived > 0 || archive) && !want && <button className="chat-archive-btn" onClick={() => setArchive(!archive)}>{archive ? 'Back to current conversations' : `Archived (${archived})`}</button>}
    </nav>
  )
}
