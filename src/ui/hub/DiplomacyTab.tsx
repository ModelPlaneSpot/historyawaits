import { useState } from 'react'
import type { IntlOrg, WorldState } from '@/domain/schemas'
import { useGameStore } from '@/state/gameStore'
import { formatShortGameDate } from '@/simulation/gameDate'
import { CONFERENCE_LABEL, RESOLUTION_LABEL } from '@/simulation/sim/conferences'
import { SUMMITS } from '@/simulation/sim/summits'
import { ORG_DEFS, ORG_POLICY_LABEL, duesOf, theOrg } from '@/simulation/sim/organizations'
import { CountryPicker } from './common'
import { fmtUsd } from './format'
import { StatecraftCards } from './StatecraftCards'

interface TabProps {
  state: WorldState
  entityId: string | null
  setEntityId: (id: string | null) => void
}

const RULE_LABEL: Record<IntlOrg['votingRule'], string> = { majority: 'simple majority', two_thirds: 'two-thirds majority', unanimity: 'unanimity', weighted: 'weighted by GDP' }

/** Organizations, memberships and conferences (sim/organizations.ts, sim/conferences.ts). */
export function DiplomacyTab({ state, entityId, setEntityId }: TabProps) {
  const id = entityId ?? state.playerEntityId
  const submit = useGameStore((s) => s.submitCommand)
  const close = useGameStore((s) => s.closeHub)
  const order = (text: string) => {
    close()
    void submit(text)
  }
  const [orgId, setOrgId] = useState<string | null>(null)
  const e = state.entities[id]
  const n = state.sim?.nations[id]
  if (!e || !n || !state.sim) return <div className="hub-empty">No diplomatic data for this country.</div>
  const isPlayer = id === state.playerEntityId
  const orgs = Object.values(state.sim.orgs).filter((o) => o.active).sort((a, b) => b.memberIds.length - a.memberIds.length)
  const mine = orgs.filter((o) => o.memberIds.includes(id))
  const dues = mine.reduce((a, o) => a + duesOf(state, o, id), 0)
  const confs = Object.values(state.sim.conferences).sort((a, b) => b.sessionTurn - a.sessionTurn)
  const scheduled = confs.filter((c) => c.status === 'scheduled')
  const past = confs.filter((c) => c.status !== 'scheduled').slice(0, 12)
  // The regular summits of the clubs this country belongs to.
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
  const mySummits = SUMMITS.filter((x) => x.members(state).includes(id))
  const hosted = confs.filter((c) => c.hostId === id).length
  const atWar = Object.values(state.wars).some((w) => w.active && (w.attackerIds.includes(id) || w.defenderIds.includes(id)))
  const sel = orgId ? state.sim.orgs[orgId] : null
  const eligible = (o: IntlOrg) => {
    const def = ORG_DEFS.find((d) => d.id === o.id)
    return def ? def.eligible(state, id) : true
  }
  const name = (x: string) => state.entities[x]?.name ?? x

  return (
    <div className="hub-sys">
      <div className="hub-row">
        <CountryPicker state={state} value={id} onChange={(x) => setEntityId(x)} includeDead={false} />
        <span className="hub-muted">{mine.length} memberships</span>
      </div>
      <section className="hub-card">
        <div className="hub-tiles">
          <div className="hub-tile"><div className="hub-tile-label">Memberships</div><div className="hub-tile-value">{mine.length}</div><div className="hub-tile-sub">{mine.map((o) => o.abbrev).join(' · ') || 'none'}</div></div>
          <div className="hub-tile"><div className="hub-tile-label">Dues</div><div className="hub-tile-value">{fmtUsd(dues)}</div><div className="hub-tile-sub">a year</div></div>
          <div className="hub-tile"><div className="hub-tile-label">Bloc growth bonus</div><div className="hub-tile-value">+{(n.bonuses.orgGrowth ?? 0).toFixed(2)}%</div><div className="hub-tile-sub">from trade blocs a year</div></div>
          <div className="hub-tile"><div className="hub-tile-label">Conferences hosted</div><div className="hub-tile-value">{hosted}</div><div className="hub-tile-sub">recent</div></div>
        </div>
        {isPlayer && (
          <div className="hub-row hub-actions">
            {atWar && <button className="hub-btn primary" onClick={() => order('host a peace conference')}>Host peace talks</button>}
            <button className="hub-btn" onClick={() => order('host an economic summit')}>Host an economic summit</button>
            <button className="hub-btn" onClick={() => order('host a climate summit')}>Host a climate summit</button>
            <button className="hub-btn" onClick={() => order('host a regional security conference')}>Host a regional summit</button>
          </div>
        )}
      </section>

      <StatecraftCards state={state} entityId={id} setEntityId={setEntityId} />

      <section className="hub-card">
        <div className="hub-card-title">International organizations</div>
        <table className="hub-table hub-orgs">
          <thead>
            <tr><th>Organization</th><th className="num">Members</th><th>Decides by</th><th>Chair</th><th className="num">Budget</th><th>{e.name}</th><th /></tr>
          </thead>
          <tbody>
            {orgs.map((o) => {
              const member = o.memberIds.includes(id)
              return (
                <tr key={o.id} className={`hub-click${o.id === orgId ? ' on' : ''}`} onClick={() => setOrgId(o.id === orgId ? null : o.id)} title={o.name}>
                  <td><strong>{o.abbrev}</strong> <span className="hub-muted">{o.name !== o.abbrev ? o.name : ''}</span></td>
                  <td className="num">{o.memberIds.length}</td>
                  <td>{RULE_LABEL[o.votingRule]}{o.vetoIds.length ? `, ${o.vetoIds.length} vetoes` : ''}</td>
                  <td>{o.chairId ? name(o.chairId) : '—'}</td>
                  <td className="num">{fmtUsd(o.budgetUsd)}</td>
                  <td>{member ? 'Member' : eligible(o) ? <span className="hub-muted">Eligible</span> : <span className="hub-muted">—</span>}</td>
                  <td onClick={(ev) => ev.stopPropagation()}>
                    {isPlayer && member && <button className="hub-btn" onClick={() => order(`leave ${theOrg(o)}`)}>Leave</button>}
                    {isPlayer && !member && eligible(o) && <button className="hub-btn" onClick={() => order(`apply to join ${theOrg(o)}`)}>Apply</button>}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
        {sel && (
          <div className="hub-org-detail">
            <div className="hub-subtitle">{sel.name} · {sel.hq}{sel.foundedTurn != null ? ` · founded ${formatShortGameDate(sel.foundedTurn)} by ${name(sel.founderId ?? '')}` : ''}${sel.against ? ` · formed against ${name(sel.against)}` : ''}</div>
            <div className="hub-pair"><span>Policies</span><span>{sel.policies.map((p) => ORG_POLICY_LABEL[p] ?? p).join(' · ')}</span></div>
            {sel.vetoIds.length > 0 && <div className="hub-pair"><span>Veto</span><span>{sel.vetoIds.map(name).join(', ')}</span></div>}
            {!sel.memberIds.includes(id) && <div className="hub-pair"><span>Dues if {e.name} joined</span><span>{fmtUsd(duesOf(state, sel, id))} a year</span></div>}
            <div className="hub-members">{sel.memberIds.map((m) => <button key={m} className="hub-chip" onClick={() => setEntityId(m)}>{name(m)}</button>)}</div>
          </div>
        )}
        <div className="hub-muted hub-hint">Orders: “apply to join NATO”, “leave the WTO”, “found a free trade area with Chile, Peru and Colombia”. Applications go to a vote of the members, and each member votes by its own interests. Under unanimity a single “no” blocks it.</div>
      </section>

      <section className="hub-card">
        <div className="hub-card-title">Conferences</div>
        {scheduled.map((c) => (
          <div key={c.id} className="hub-objective">
            <div className="hub-pair"><span><strong>{c.title}</strong> · {CONFERENCE_LABEL[c.kind]} · hosted by {name(c.hostId)}</span><span>meets {formatShortGameDate(c.sessionTurn)}</span></div>
            <div className="hub-muted">{c.participantIds.length} attending{c.declinedIds.length ? ` · declined: ${c.declinedIds.map(name).join(', ')}` : ''} · agenda: {c.agenda.join('; ')}</div>
          </div>
        ))}
        {scheduled.length === 0 && <div className="hub-muted">No conference scheduled.</div>}
        {mySummits.length > 0 && <div className="hub-muted">{e.name} sits at: {mySummits.map((x) => `${x.name} (${MONTHS[x.month]})`).join(', ')}. The chair rotates among the members; each one brings its own priorities and the agenda follows what most of them want.</div>}
        {past.length > 0 && <div className="hub-subtitle">Recent</div>}
        {past.map((c) => (
          <details key={c.id} className="hub-conf">
            <summary>
              <span><strong>{c.title}</strong> · {formatShortGameDate(c.sessionTurn)} · {c.participantIds.length} countries</span>
              <span className={c.status === 'concluded' ? 'hub-good' : 'hub-bad'}>{c.status === 'concluded' ? 'Agreement' : 'No deal'}</span>
            </summary>
            <div className="hub-muted">{c.declaration}</div>
            {c.resolutions.map((r) => {
              const yes = Object.values(r.votes).filter((v) => v === 'yes').length
              const no = Object.values(r.votes).filter((v) => v === 'no').length
              return (
                <div key={r.id} className="hub-pair">
                  <span>{RESOLUTION_LABEL[r.effect] ?? r.effect}: {r.text}{r.votes[id] ? ` · ${e.name}: ${r.votes[id]}` : ''}</span>
                  <span>{r.passed ? 'Adopted' : 'Rejected'} {yes}–{no}</span>
                </div>
              )
            })}
            {c.positions[id] && <div className="hub-muted">{e.name}'s position: {c.positions[id]}</div>}
          </details>
        ))}
        <div className="hub-muted hub-hint">Orders: “host peace talks between Russia and Ukraine”, “hold a climate summit with France, Spain and Italy”, “invite Poland and Czechia to a security conference”. A conference meets a month after it is called. A resolution binds only the countries that vote for it, and a ceasefire needs both warring sides.</div>
      </section>
    </div>
  )
}
