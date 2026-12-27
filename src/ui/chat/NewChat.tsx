import { useMemo, useState } from 'react'
import type { WorldState } from '@/domain/schemas'
import { useGameStore } from '@/state/gameStore'
import { leaderLine, partnerName } from '@/simulation/sim/talkPartners'

const plain = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

/** Choosing the countries of a new conversation, or more for an old one. */
export function NewChat({ world, start, into }: { world: WorldState; start: string[]; into: string | null }) {
  const close = useGameStore((s) => s.setChatPicker)
  const act = useGameStore((s) => s.chatDo)
  const busy = useGameStore((s) => s.busy)
  const error = useGameStore((s) => s.chatError)
  const [q, setQ] = useState('')
  const [title, setTitle] = useState('')
  const [picked, setPicked] = useState<string[]>(start)
  const chat = into ? world.sim?.chats?.[into] : null
  const all = useMemo(() => {
    const inside = new Set(chat ? chat.memberIds.filter((x) => !chat.leftIds.includes(x)) : [])
    return Object.values(world.entities).filter((e) => e.id !== world.playerEntityId && !inside.has(e.id)).map((e) => {
      const p = partnerName(world, e.id)
      const l = leaderLine(e)
      return { id: e.id, name: p.name, note: p.note, flag: e.flagCode, ...l, find: plain(`${p.name} ${e.name} ${l.leader}`) }
    }).sort((a, b) => a.name.localeCompare(b.name))
  }, [world, chat])
  const want = plain(q.trim())
  const shown = want ? all.filter((x) => x.find.includes(want)) : all
  const chosen = new Set(picked)
  const toggle = (id: string) => setPicked((l) => (l.includes(id) ? l.filter((x) => x !== id) : [...l, id]))
  const by = new Map(all.map((x) => [x.id, x]))
  const me = world.entities[world.playerEntityId]
  const create = () => { if (picked.length && !busy) void act(into ? { op: 'invite', chatId: into, ids: picked } : { op: 'open', ids: picked, title }).then((ok) => { if (ok && into) close(null) }) }

  return (
    <div className="chat-new" role="dialog" aria-label={into ? 'Add countries' : 'New chat'}>
      <div className="chat-new-head">
        <h3>{into ? `Add countries to "${chat?.title ?? ''}"` : 'New chat'}</h3>
        <button className="chat-x" aria-label="Cancel" onClick={() => close(null)}>✕</button>
      </div>
      {!into && <p className="chat-dim">Choose one country for a private conversation, or as many as you like for a group. {me.name} takes part as the one who invites.</p>}
      <div className="chat-new-tools">
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search a country or its leader" aria-label="Search countries" onKeyDown={(e) => { if (e.key === 'Enter' && want && shown[0]) { toggle(shown[0].id); setQ('') } }} />
        <button onClick={() => setPicked((l) => [...new Set([...l, ...shown.map((x) => x.id)])])}>{want ? `Select these ${shown.length}` : 'Select all'}</button>
        <button onClick={() => setPicked([])} disabled={!picked.length}>Clear</button>
      </div>
      <div className="chat-new-body">
        <div className="chat-new-list" role="listbox" aria-multiselectable="true" aria-label="Countries">
          {shown.map((x) => (
            <button key={x.id} role="option" aria-selected={chosen.has(x.id)} className={`chat-pick${chosen.has(x.id) ? ' on' : ''}`} onClick={() => toggle(x.id)}>
              <span className="chat-check" aria-hidden="true">{chosen.has(x.id) ? '✓' : ''}</span>
              <span className={`fi fi-${x.flag}`} />
              <span className="chat-pick-text"><strong>{x.name}</strong><small>{x.leader}{x.note ? ` · ${x.note}` : ''}</small></span>
              <small className="chat-pick-gov">{x.government}</small>
            </button>
          ))}
          {!shown.length && <p className="chat-dim">No country found for "{q}".</p>}
        </div>
        <div className="chat-new-chosen">
          <h4>{picked.length === 0 ? 'Nobody selected yet' : `${picked.length} ${picked.length === 1 ? 'country' : 'countries'} selected`}</h4>
          <div className="chat-chosen-list">
            {picked.map((id) => { const x = by.get(id); return x && (
              <div key={id} className="chat-chosen">
                <span className={`fi fi-${x.flag}`} />
                <span className="chat-pick-text"><strong>{x.name}</strong><small>{x.leader}</small><small>{x.government}</small></span>
                <button className="chat-x" aria-label={`Remove ${x.name}`} onClick={() => toggle(id)}>✕</button>
              </div>
            ) })}
          </div>
        </div>
      </div>
      <div className="chat-new-foot">
        {!into && <input value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} placeholder={picked.length > 1 ? 'Name of the group (optional)' : 'Title (optional)'} aria-label="Title" />}
        {error && <span className="chat-error" role="alert">{error}</span>}
        <button onClick={() => close(null)}>Cancel</button>
        <button className="primary" disabled={!picked.length || busy} onClick={create}>{into ? 'Add to chat' : 'Create Chat'}</button>
      </div>
    </div>
  )
}
