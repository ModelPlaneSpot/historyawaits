import { useMemo } from 'react'
import type { WorldState } from '@/domain/schemas'
import { formatShortGameDate } from '@/simulation/gameDate'
import { describeMarker, filterMarkers, findOp, GROUP_LABEL, groupOf, MARKER_GROUP_LABEL, opRows, opTitle, running, type MarkerDetail, type MarkerGroup } from '@/simulation/sim/ops'
import { useLocalFacts } from '@/data/localFacts'
import { useGameStore } from '@/state/gameStore'
import { filtersOn, markersFor, selectedMarker, useOpsStore } from '@/state/opsStore'
import { MarkerIcon } from './markerIcons'

const GROUPS = Object.keys(MARKER_GROUP_LABEL) as MarkerGroup[]
const SIDES = [['own', 'My forces'], ['ally', 'Allies'], ['enemy', 'Enemies']] as const
const useMarkers = (state: WorldState) => { const facts = useLocalFacts(); const sites = facts?.regions ?? null; return useMemo(() => markersFor(state, sites), [state, sites]) }

/** The button and window that choose what the map shows of operations. */
export function OpsFilters({ state }: { state: WorldState }) {
  const s = useOpsStore()
  const all = useMarkers(state)
  const openHub = useGameStore((g) => g.openHub)
  const n = filtersOn(s)
  const shown = useMemo(() => filterMarkers(state, all, s).length, [state, all, s])
  const countries = useMemo(() => [...new Set(all.map((m) => m.ownerId))].map((id) => state.entities[id]).filter(Boolean).sort((a, b) => a.name.localeCompare(b.name)), [all, state])
  const open = s.panel === 'filters'
  return (
    <>
      <button className={`ops-button ${n ? 'on' : ''}`} aria-expanded={open} onClick={() => s.set({ panel: open ? null : 'filters' })}>Operations{n ? ` · ${n} filter${n > 1 ? 's' : ''}` : ''}</button>
      {open && (
        <div className="ops-filters" role="dialog" aria-label="What the map shows">
          <div className="ops-head"><strong>Show on the map</strong><button onClick={() => s.set({ panel: null })} aria-label="Close">✕</button></div>
          <div className="ops-chips">
            <button className={!n ? 'on' : ''} onClick={s.clear}>All operations</button>
            {SIDES.map(([id, label]) => <button key={id} className={s.sides.includes(id) ? 'on' : ''} aria-pressed={s.sides.includes(id)} onClick={() => s.toggleSide(id)}>{label}</button>)}
          </div>
          <div className="ops-chips">
            {GROUPS.map((g) => <button key={g} className={s.groups.includes(g) ? 'on' : ''} aria-pressed={s.groups.includes(g)} onClick={() => s.toggleGroup(g)}>{MARKER_GROUP_LABEL[g]}</button>)}
            <button className={s.occupation ? 'on' : ''} aria-pressed={s.occupation} onClick={() => s.set({ occupation: !s.occupation })}>Occupation</button>
          </div>
          <select aria-label="One country" value={s.countryId ?? ''} onChange={(e) => s.set({ countryId: e.target.value || null })}>
            <option value="">Every country</option>
            {countries.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
          </select>
          <label><input type="checkbox" checked={s.territory} onChange={(e) => s.set({ territory: e.target.checked })} /> Patterns of who controls the land</label>
          <label title="Missions, fleets and wars the world already had when the campaign began. Each appears anyway as soon as something happens to it."><input type="checkbox" checked={s.standing} onChange={(e) => s.set({ standing: e.target.checked })} /> Deployments from before the campaign</label>
          <div className="ops-foot">
            <span>{shown.toLocaleString('en-US')} of {all.length.toLocaleString('en-US')} markers</span>
            <button onClick={s.clear} disabled={!n}>Clear filters</button>
            <button onClick={() => openHub('operations')}>List of operations</button>
          </div>
        </div>
      )}
    </>
  )
}

/** Everything known about the marker or operation that was clicked. */
export function OpsDetail({ state }: { state: WorldState }) {
  const { selected, stack, followId, select, selectOp, set } = useOpsStore()
  const all = useMarkers(state)
  const focusOn = useGameStore((g) => g.focusOn)
  const openNavy = useGameStore((g) => g.openNavy)
  const busy = useGameStore((g) => g.busy)
  const executePlan = useGameStore((g) => g.executePlan)
  if (!selected) return null
  const m = selectedMarker(all, selected)
  const op = selected.opId ? findOp(state, selected.opId) : m?.opId ? findOp(state, m.opId) : null
  if (!m && !op) return null // it ended, and was never kept
  const d: MarkerDetail = m ? describeMarker(state, m) : { kicker: GROUP_LABEL[groupOf(op!)], title: opTitle(state, op!), flag: state.entities[op!.ownerId]?.flagCode ?? null, org: op!.org, rows: opRows(state, op!), text: null, log: [...op!.log].reverse(), order: null }
  const others = stack.filter((id) => id !== m?.id).map((id) => all.find((x) => x.id === id)).filter((x) => !!x)
  const moving = !!op?.move && (op.status === 'moving' || op.status === 'returning')
  return (
    <aside className="ops-detail" aria-label="Details of the operation">
      <div className="ops-head">
        {m && <MarkerIcon type={m.type} size={26} />}
        <span className="ops-kicker">{d.kicker}</span>
        <button onClick={() => select(null)} aria-label="Close the details">✕</button>
      </div>
      <h3>{d.org ? <span className="ops-org">{d.org}</span> : d.flag && <span className={`fi fi-${d.flag}`} />} {d.title}</h3>
      {d.text && <p className="ops-text">{d.text}.</p>}
      <dl>{d.rows.map(([a, b]) => <div key={a}><dt>{a}</dt><dd>{b}</dd></div>)}</dl>
      {d.log.length > 0 && <><h4>Developments</h4><ul className="ops-log">{d.log.slice(0, 8).map((l, i) => <li key={i}><time>{formatShortGameDate(l.turn)}</time>{l.text}</li>)}</ul></>}
      <div className="ops-actions">
        <button onClick={() => (op ? focusOn({ entityId: op.hostId, regionId: null, opId: op.id }) : m && focusOn({ entityId: null, regionId: null, points: [m.at] }))}>Show on the map</button>
        {moving && <label><input type="checkbox" checked={followId === op!.id} onChange={(e) => set({ followId: e.target.checked ? op!.id : null })} /> Follow it</label>}
        {m && op && m.id !== op.id && running(op) && m.opId === op.id && m.type !== 'invasion' && !m.fleetId && <button onClick={() => selectOp(op.id)}>The whole operation</button>}
        {m?.fleetId && <button onClick={() => openNavy(m.fleetId!)}>Orders for this fleet</button>}
        {d.order && <button className="ops-end" disabled={busy} onClick={() => void executePlan({ steps: [{ actor: state.playerEntityId, action: 'civic_order', target: null, organization: null, treatyType: null, quantity: null, unit: null, percent: null, note: `end_operation|${d.order!.opId}` }] }, 'fallback', d.order!.label)}>{d.order.label}</button>}
      </div>
      {others.length > 0 && <><h4>Also here</h4><ul className="ops-also">{others.slice(0, 12).map((x) => <li key={x.id}><button onClick={() => select(x.id, stack)}><MarkerIcon type={x.type} size={20} /><span className={`fi fi-${state.entities[x.ownerId]?.flagCode ?? 'xx'}`} /> {x.title}</button></li>)}</ul></>}
    </aside>
  )
}
