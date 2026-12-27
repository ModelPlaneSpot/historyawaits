import { useState } from 'react'
import type { Chat, ChatAction, WorldState } from '@/domain/schemas'
import { useGameStore } from '@/state/gameStore'
import { ACTIONS, actionProblem, type ActionInput } from '@/simulation/sim/chat/actions'
import { activeMembers, chatName } from '@/simulation/sim/chat/store'

const GROUPS = ['Agreements', 'Help', 'Peace and security', 'Contacts'] as const
const LIST = (Object.keys(ACTIONS) as ChatAction[]).filter((k) => k !== 'support')
const SUMS = [1e8, 5e8, 1e9, 5e9, 1e10, 5e10]
const sum = (v: number) => (v >= 1e9 ? `$${v / 1e9} billion` : `$${v / 1e6} million`)

/** Choosing and filling in a formal proposal. `start` comes from a message
 *  that suggests one. */
export function ActionMenu({ world, chat, start, onDone }: { world: WorldState; chat: Chat; start: { action: ChatAction; form: string | null; ids: string[] } | null; onDone: () => void }) {
  const act = useGameStore((s) => s.chatDo)
  const busy = useGameStore((s) => s.busy)
  const members = activeMembers(world, chat)
  const wars = Object.values(world.wars).filter((w) => w.active && !w.isCivilWar && world.entities[w.attackerIds[0]] && world.entities[w.defenderIds[0]])
  const near = (w: (typeof wars)[number]) => [...w.attackerIds, ...w.defenderIds].filter((x) => x === world.playerEntityId || members.includes(x)).length
  const warList = [...wars].sort((a, b) => near(b) - near(a))
  const [action, setAction] = useState<ChatAction | null>(start?.action ?? null)
  const [form, setForm] = useState<string | null>(start?.form ?? null)
  const [usd, setUsd] = useState(1e9)
  const [own, setOwn] = useState('')
  const first = start?.ids[0] ?? null
  const [about, setAbout] = useState<string | null>(first && (world.wars[first] || start?.action !== 'warning') ? first : null)
  const [name, setName] = useState('')
  const [to, setTo] = useState<string[]>(start?.action === 'warning' && first ? [first] : members)
  const d = action ? ACTIONS[action] : null
  const f = form ?? d?.forms?.[0].id ?? null
  const needsCountry = d?.needs?.includes('country') || (action === 'warning' && f === 'neighbour')
  const aboutId = d?.needs?.includes('war') ? (about && world.wars[about] ? about : (warList[0]?.id ?? null)) : needsCountry ? about : null
  const typed = Number(own.replace(/[^\d.]/g, ''))
  const input: ActionInput | null = action ? { action, form: f, toIds: to.filter((x) => x !== aboutId || action !== 'sanctions'), usd: d?.needs?.includes('usd') ? (own ? typed * 1e6 : usd) : null, aboutId, name: name || null } : null
  const problem = input ? actionProblem(world, chat, input) : null
  const pick = (k: ChatAction) => { setAction(k); setForm(null); setAbout(null); setTo(members) }
  const send = () => { if (input && !problem && !busy) void act({ op: 'propose', chatId: chat.id, input }).then((ok) => { if (ok) onDone() }) }
  const countries = Object.values(world.entities).filter((e) => e.id !== world.playerEntityId).sort((a, b) => a.name.localeCompare(b.name))

  return (
    <div className="chat-actions" role="dialog" aria-label="Formal proposals">
      <div className="chat-new-head">
        <h3>{d ? d.label : 'Formal proposals'}</h3>
        {d && <button className="hub-btn" onClick={() => setAction(null)}>All proposals</button>}
        <button className="chat-x" aria-label="Close" onClick={onDone}>✕</button>
      </div>
      {!d && (
        <div className="chat-actions-grid">
          {GROUPS.map((g) => (
            <div key={g}>
              <h4>{g}</h4>
              {LIST.filter((k) => ACTIONS[k].group === g).map((k) => <button key={k} onClick={() => pick(k)}>{ACTIONS[k].label}</button>)}
            </div>
          ))}
        </div>
      )}
      {d && (
        <div className="chat-form">
          {d.forms && <label>Kind<select value={f ?? ''} onChange={(e) => setForm(e.target.value)}>{d.forms.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</select></label>}
          {d.needs?.includes('name') && <label>Name<input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="e.g. Mediterranean Security Forum" /></label>}
          {d.needs?.includes('usd') && <label>Sum{chat.group && action === 'offer_aid' ? ' for each country' : ''}<span className="chat-form-row"><select value={own ? 'own' : usd} onChange={(e) => { setOwn(''); setUsd(Number(e.target.value)) }}>{own && <option value="own">Own sum</option>}{SUMS.map((v) => <option key={v} value={v}>{sum(v)}</option>)}</select><input value={own} onChange={(e) => setOwn(e.target.value)} inputMode="decimal" placeholder="or in $ million" aria-label="Own sum in millions of dollars" /></span></label>}
          {d.needs?.includes('war') && <label>War<select value={aboutId ?? ''} onChange={(e) => setAbout(e.target.value)}>{warList.map((w) => <option key={w.id} value={w.id}>{world.entities[w.attackerIds[0]].name} – {world.entities[w.defenderIds[0]].name}</option>)}{!warList.length && <option value="">No war at present</option>}</select></label>}
          {needsCountry && <label>{action === 'warning' ? 'Country under pressure' : 'Against'}<select value={about ?? ''} onChange={(e) => setAbout(e.target.value || null)}><option value="">Choose a country</option>{countries.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</select></label>}
          {chat.group && (
            <div className="chat-form-to">
              <span>To {to.length === members.length ? 'everyone' : `${to.length} of ${members.length}`}</span>
              <button className="hub-btn" onClick={() => setTo(to.length === members.length ? [] : members)}>{to.length === members.length ? 'None' : 'Everyone'}</button>
              <div>{members.map((x) => <button key={x} aria-pressed={to.includes(x)} className={to.includes(x) ? 'on' : undefined} onClick={() => setTo((l) => (l.includes(x) ? l.filter((y) => y !== x) : [...l, x]))}><span className={`fi fi-${world.entities[x].flagCode}`} /> {chatName(world, x)}</button>)}</div>
            </div>
          )}
          <p className="chat-dim">Each government decides for itself and can accept, refuse or ask for other terms. What is accepted takes effect; what is refused changes nothing.</p>
          <div className="chat-form-foot">
            {problem && <span className="chat-dim">{problem}</span>}
            <button className="primary" disabled={!!problem || busy} onClick={send}>{action === 'warning' ? 'Send the warning' : 'Send the proposal'}</button>
          </div>
        </div>
      )}
    </div>
  )
}
