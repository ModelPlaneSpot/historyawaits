import { useEffect, useRef, useState } from 'react'
import { useGameStore } from '@/state/gameStore'
import { chatName } from '@/simulation/sim/chat/store'

export const ChatIcon = () => (
  <svg className="chat-icon" viewBox="0 0 24 24" width="17" height="17" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round">
    <path d="M4 4h12a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H9l-4 3.5V14H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z" />
    <path d="M21 9a1.5 1.5 0 0 1 1 1.4V16a2 2 0 0 1-2 2h-.5v3L16 18h-3.5" />
  </svg>
)

/** Always in the top bar, whatever the width. */
export function ChatButton() {
  const unread = useGameStore((s) => Object.values(s.worldState?.sim?.chats ?? {}).reduce((a, c) => a + c.unread, 0))
  const open = useGameStore((s) => s.openChats)
  return (
    <button className={`topbar-chat${unread ? ' has-unread' : ''}`} onClick={open} aria-label={`International Chat${unread ? `, ${unread} unread` : ''}`} title="International Chat: talk to one or many governments">
      <ChatIcon />
      <span className="topbar-chat-label">International </span><span>Chat</span>
      {unread > 0 && <span className="chat-badge">{unread > 99 ? '99+' : unread}</span>}
    </button>
  )
}

/** Appears when a foreign government has written. */
export function ChatToast() {
  const world = useGameStore((s) => s.worldState)
  const windowOpen = useGameStore((s) => s.chatOpen)
  const open = useGameStore((s) => s.openChat)
  const seen = useRef<{ start: string; total: number } | null>(null)
  const [show, setShow] = useState<string | null>(null)
  const chats = Object.values(world?.sim?.chats ?? {})
  const total = chats.reduce((a, c) => a + c.unread, 0)
  const start = world ? `${world.playerEntityId}|${world.calendarStartYear ?? 0}` : ''
  useEffect(() => {
    const before = seen.current
    seen.current = { start, total }
    if (!before || before.start !== start || total <= before.total || windowOpen) return
    const c = Object.values(useGameStore.getState().worldState?.sim?.chats ?? {}).filter((x) => x.unread).sort((a, b) => b.lastTurn - a.lastTurn)[0]
    setShow(c?.id ?? null)
    const t = setTimeout(() => setShow(null), 9000)
    return () => clearTimeout(t)
  }, [total, start, windowOpen])
  const c = show ? world?.sim?.chats?.[show] : null
  const m = c ? [...c.messages].reverse().find((x) => world!.entities[x.from] && x.from !== world!.playerEntityId) : null
  if (!c || !m || windowOpen || !world) return null
  return (
    <div className="chat-toast" role="status">
      <button className="chat-toast-main" onClick={() => { setShow(null); open(c.id) }}>
        <span className={`fi fi-${world.entities[m.from].flagCode}`} />
        <span><strong>{chatName(world, m.from)}</strong>{c.group ? ` in ${c.title}` : ' has written to you'}<small>{m.text}</small></span>
      </button>
      <button className="chat-x" aria-label="Dismiss" onClick={() => setShow(null)}>✕</button>
    </div>
  )
}
