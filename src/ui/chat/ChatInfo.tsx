import type { Chat, WorldState } from '@/domain/schemas'
import { useGameStore } from '@/state/gameStore'
import { formatShortGameDate } from '@/simulation/gameDate'
import { activeMembers, chatName } from '@/simulation/sim/chat/store'
import { SUBJECT_NAME } from '@/simulation/sim/chat/topic'
import { opinionOf } from '@/simulation/sim/negotiation'
import { areAllied, atWarTogether, relationLevel, treatiesBetween } from '@/simulation/sim/relations'
import { leaderLine } from '@/simulation/sim/talkPartners'

const VIEW = { for: 'In favour', against: 'Against', open: 'Undecided' } as const
const signed = (v: number) => `${v > 0 ? '+' : ''}${Math.round(v)}`

/** Who takes part, who stands where, and how they get on with each other. */
export function ChatInfo({ world, chat, onName, onClose }: { world: WorldState; chat: Chat; onName: (name: string) => void; onClose: () => void }) {
  const act = useGameStore((s) => s.chatDo)
  const busy = useGameStore((s) => s.busy)
  const picker = useGameStore((s) => s.setChatPicker)
  const go = useGameStore((s) => s.goToCountry)
  const close = useGameStore((s) => s.closeChat)
  const me = world.playerEntityId
  const ids = activeMembers(world, chat)
  const all = [me, ...ids]
  const pairs: { a: string; b: string; text: string; weight: number; tone: string }[] = []
  for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
    const [a, b] = [all[i], all[j]]
    const o = (opinionOf(world, a, b) + opinionOf(world, b, a)) / 2
    if (atWarTogether(world, a, b)) pairs.push({ a, b, text: 'at war', weight: 300, tone: 'bad' })
    else if (areAllied(world, a, b)) pairs.push({ a, b, text: `allies (${signed(o)})`, weight: 60 + o / 2 + (a === me ? 30 : 0), tone: 'good' })
    else if (Math.abs(o) >= 20 || all.length <= 5) pairs.push({ a, b, text: `${relationLevel(o).toLowerCase()} (${signed(o)})`, weight: Math.abs(o) * (o < 0 ? 1.6 : 1) + (a === me ? 30 : 0), tone: o <= -20 ? 'bad' : o >= 20 ? 'good' : '' })
  }
  pairs.sort((x, y) => y.weight - x.weight)
  const topic = chat.topic
  const views = ids.map((x) => chat.views[x]).filter((v) => v && topic && v.subject === topic.subject)
  const count = (v: keyof typeof VIEW) => views.filter((x) => x.view === v).length
  const treaties = chat.group ? [] : treatiesBetween(world, me, chat.memberIds[0])
  return (
    <aside className="chat-info" aria-label="About this conversation">
      <div className="chat-new-head"><h3>{chat.group ? 'Group' : 'Conversation'}</h3><button className="chat-x" aria-label="Close details" onClick={onClose}>✕</button></div>
      <p className="chat-dim">Opened by {world.entities[chat.createdBy]?.name ?? 'a government'} on {formatShortGameDate(chat.createdTurn)}. {chat.messages.length} messages.{chat.group ? ' Everyone sees everything written here.' : ''}</p>
      {topic && views.length > 0 && chat.group && (
        <section>
          <h4>Positions on {SUBJECT_NAME[topic.subject]}</h4>
          <div className="chat-tally"><span className="for">{count('for')} in favour</span><span className="against">{count('against')} against</span><span>{count('open')} undecided</span></div>
        </section>
      )}
      {chat.blocs.length > 0 && <section><h4>Common positions</h4>{chat.blocs.slice(-4).reverse().map((b, i) => <p key={i}>{b.text}. <small className="chat-dim">{formatShortGameDate(b.turn)}</small></p>)}</section>}
      <section>
        <h4>{chat.group ? `Participants (${all.length})` : 'Government'}</h4>
        {all.map((id) => {
          const e = world.entities[id]
          const l = leaderLine(e)
          const v = id !== me && topic ? chat.views[id] : null
          return (
            <div key={id} className="chat-member">
              <span className={`fi fi-${e.flagCode}`} />
              <span className="chat-pick-text">
                <button className="chat-name" title={id === me ? undefined : 'Write to this country'} onClick={() => id !== me && onName(e.name)}>{id === me ? `${e.name} (you)` : chatName(world, id)}</button>
                <small>{l.leader} · {l.government}</small>
                {id !== me && <small>Towards us: {relationLevel(opinionOf(world, id, me)).toLowerCase()} ({signed(opinionOf(world, id, me))})</small>}
                {v && v.subject === topic!.subject && <small className={`chat-view ${v.view}`}>{VIEW[v.view]}{v.text && v.view !== 'open' ? `: ${v.text}` : ''}</small>}
              </span>
              {id !== me && <button className="chat-mini" title="Show on the map" aria-label={`Show ${e.name} on the map`} onClick={() => { close(); go(id) }}>Map</button>}
              {id !== me && chat.group && <button className="chat-x" aria-label={`Remove ${e.name}`} disabled={busy} onClick={() => void act({ op: 'remove', chatId: chat.id, id })}>✕</button>}
            </div>
          )
        })}
        <button className="hub-btn" onClick={() => picker(chat.group ? { ids: [], into: chat.id } : { ids: chat.memberIds, into: null })}>{chat.group ? '+ Add countries' : '+ New group with this country'}</button>
        {chat.leftIds.length > 0 && <p className="chat-dim">Left: {chat.leftIds.map((x) => world.entities[x]?.name ?? x).join(', ')}</p>}
      </section>
      {treaties.length > 0 && <section><h4>In force between us</h4>{treaties.map((t) => <p key={t.id}>{t.type.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())} <small className="chat-dim">since {formatShortGameDate(t.signedTurn)}</small></p>)}</section>}
      {chat.group && pairs.length > 0 && (
        <section>
          <h4>Relations between them</h4>
          {pairs.slice(0, 14).map((p) => <p key={`${p.a}${p.b}`} className={`chat-pair ${p.tone}`}><span>{world.entities[p.a].name} – {world.entities[p.b].name}</span><small>{p.text}</small></p>)}
          {pairs.length > 14 && <p className="chat-dim">The 14 strongest ties and conflicts of {pairs.length}.</p>}
        </section>
      )}
    </aside>
  )
}
