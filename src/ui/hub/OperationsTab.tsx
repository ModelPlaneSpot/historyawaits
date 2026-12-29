import { useMemo, useState } from 'react'
import type { Operation, WorldState } from '@/domain/schemas'
import { formatGameDate, formatShortGameDate } from '@/simulation/gameDate'
import { activeOps, committed, GROUP_LABEL, groupOf, GROUPS, opRows, opTitle, whereText, type OpGroup } from '@/simulation/sim/ops'
import { useGameStore } from '@/state/gameStore'

const STATUS: Record<Operation['status'], string> = { moving: 'On the way', active: 'Active', suspended: 'Ceasefire', returning: 'Going home', completed: 'Completed', failed: 'Failed' }
const PAGE = 25

/** Every operation in the world in groups, and the archive of those that
 *  ended. A click closes the window and shows it on the map. */
export function OperationsTab({ state }: { state: WorldState }) {
  const [view, setView] = useState<'active' | 'archive'>('active')
  const [mine, setMine] = useState(false)
  const [group, setGroup] = useState<OpGroup | 'all'>('all')
  const [text, setText] = useState('')
  const [more, setMore] = useState<Record<string, boolean>>({})
  const me = state.playerEntityId
  const active = activeOps(state)
  const archive = state.sim?.ops?.archive
  const ended = useMemo(() => archive ?? [], [archive])
  const list = useMemo(() => {
    const q = text.trim().toLowerCase()
    const names = (o: Operation) => [opTitle(state, o), o.name ?? '', whereText(state, o), ...[o.ownerId, o.hostId, o.foeId, ...o.partnerIds].map((x) => (x ? (state.entities[x]?.name ?? '') : ''))].join(' ').toLowerCase()
    return (view === 'active' ? active : [...ended].reverse())
      .filter((o) => !mine || [o.ownerId, o.hostId, o.foeId, ...o.partnerIds].includes(me))
      .filter((o) => group === 'all' || groupOf(o) === group)
      .filter((o) => !q || names(o).includes(q))
  }, [active, ended, view, mine, group, text, state, me])
  const ours = active.filter((o) => o.ownerId === me)
  const away = committed(state, me)
  const tile = (a: string, b: string) => <div className="hub-tile"><div className="hub-tile-label">{a}</div><div className="hub-tile-value">{b}</div></div>
  return (
    <div className="hub-sys op-tab">
      <div className="hub-tiles">
        {tile('Under way in the world', String(active.length))}
        {tile('Ours', String(ours.length))}
        {tile('Our soldiers away', away.personnel.toLocaleString('en-US'))}
        {tile('In the archive', String(ended.length))}
      </div>
      <div className="hub-row op-tools">
        <button className="hub-btn" aria-pressed={view === 'active'} onClick={() => setView('active')}>Active operations</button>
        <button className="hub-btn" aria-pressed={view === 'archive'} onClick={() => setView('archive')}>Archive of completed operations</button>
        <select aria-label="Kind of operation" value={group} onChange={(e) => setGroup(e.target.value as OpGroup | 'all')}>
          <option value="all">Every kind</option>
          {GROUPS.map((g) => <option key={g} value={g}>{GROUP_LABEL[g]}</option>)}
        </select>
        <input aria-label="Search operations" placeholder="Search a country, place or name" value={text} onChange={(e) => setText(e.target.value)} />
        <label className="hub-check"><input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} /> Only those that involve us</label>
      </div>
      {!list.length && <p className="hub-muted">{view === 'archive' && !ended.length ? 'No operation has ended yet. Those that do are kept here with their history.' : 'No operation fits this choice.'}</p>}
      {GROUPS.map((g) => {
        const l = list.filter((o) => groupOf(o) === g)
        if (!l.length) return null
        return (
          <section key={g} className="hub-card">
            <div className="hub-card-title">{GROUP_LABEL[g]} ({l.length})</div>
            {l.slice(0, more[g] ? 300 : PAGE).map((o) => <Card key={o.id} state={state} o={o} />)}
            {l.length > PAGE && !more[g] && <button className="hub-btn" onClick={() => setMore({ ...more, [g]: true })}>Show all {l.length}</button>}
          </section>
        )
      })}
    </div>
  )
}

function Card({ state, o }: { state: WorldState; o: Operation }) {
  const [open, setOpen] = useState(false)
  const focusOn = useGameStore((s) => s.focusOn)
  const closeHub = useGameStore((s) => s.closeHub)
  const war = o.refId ? state.wars[o.refId.split('|')[0]] : null
  const countries = [...new Set([o.ownerId, ...o.partnerIds, o.hostId, o.foeId])].filter((x): x is string => !!x && !!state.entities[x])
  const last = o.log[o.log.length - 1]
  const over = o.endTurn != null
  return (
    <article className={`op-card ${o.ownerId === state.playerEntityId ? 'op-mine' : ''}`}>
      <div className="op-line">
        <button className="op-name" title="Show it on the map" onClick={() => { closeHub(); focusOn({ entityId: o.hostId, regionId: null, opId: o.id }) }}>
          {countries.slice(0, 4).map((x) => <span key={x} className={`fi fi-${state.entities[x].flagCode}`} title={state.entities[x].name} />)} {opTitle(state, o)}
        </button>
        {o.org && <span className="ops-org">{o.org}</span>}
        <span className={`op-status op-${o.status}`}>{STATUS[o.status]}</span>
        <button className="hub-link" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Less' : 'Details'}</button>
      </div>
      <div className="op-sub">
        {whereText(state, o)} · {over ? `${o.since ?? formatShortGameDate(o.startTurn)} to ${formatShortGameDate(o.endTurn!)}` : `since ${o.since ?? formatGameDate(o.startTurn)}`}
        {o.personnel > 0 && ` · ${o.personnel.toLocaleString('en-US')} people`}{o.aircraft > 0 && ` · ${o.aircraft} aircraft`}
        {war && !['invasion', 'civil_war'].includes(o.kind) && ` · part of the war between ${state.entities[war.attackerIds[0]]?.name ?? '?'} and ${state.entities[war.defenderIds[0]]?.name ?? '?'}`}
      </div>
      <div className="op-sub">{o.objective}.{last && <> <em>{formatShortGameDate(last.turn)}: {last.text}</em></>}</div>
      {open && (
        <div className="op-open">
          <dl>{opRows(state, o).map(([a, b]) => <div key={a}><dt>{a}</dt><dd>{b}</dd></div>)}</dl>
          <ul className="ops-log">{[...o.log].reverse().map((l, i) => <li key={i}><time>{formatShortGameDate(l.turn)}</time>{l.text}</li>)}</ul>
        </div>
      )}
    </article>
  )
}
