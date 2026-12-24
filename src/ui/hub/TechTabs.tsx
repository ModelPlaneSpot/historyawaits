import { useMemo, useState } from 'react'
import type { WorldState } from '@/domain/schemas'
import { useGameStore } from '@/state/gameStore'
import { formatShortGameDate } from '@/simulation/gameDate'
import { PROJECTS, projectLabel, projectProgress } from '@/simulation/modules/projects'
import { BRANCH_LABEL, TECHS, TECH_BY_ID, type TechBranch, type TechNode } from '@/simulation/sim/techTree'
import { canResearch, effectSummary, knownShares, monthsToFinish, researchEfficiency, researchPerMonthB, techCostB } from '@/simulation/sim/research'
import { MISSIONS, MISSION_BY_ID, missionCost, missionOdds, missionProblem } from '@/simulation/sim/space'
import { powerSupplyTwh, totalGw } from '@/simulation/sim/infra'
import { GOOD_INDEX } from '@/simulation/sim/goods'
import { CountryPicker } from './common'
import { fmtCount, fmtUsd, SERIES_COLORS } from './format'

interface TabProps {
  state: WorldState
  entityId: string | null
  setEntityId: (id: string | null) => void
}

/** Sends an order through the normal command pipeline and shows the console. */
function useOrder() {
  const submit = useGameStore((s) => s.submitCommand)
  const close = useGameStore((s) => s.closeHub)
  return (text: string) => {
    close()
    void submit(text)
  }
}

const tile = (label: string, value: string, sub?: string) => (
  <div className="hub-tile" key={label}>
    <div className="hub-tile-label">{label}</div>
    <div className="hub-tile-value">{value}</div>
    {sub && <div className="hub-tile-sub">{sub}</div>}
  </div>
)

const eta = (m: number) => (!Number.isFinite(m) ? 'never at this budget' : m >= 24 ? `${(m / 12).toFixed(1)} years` : `${m} months`)

// ------------------------------------------------------------------ research

export function ResearchTab({ state, entityId, setEntityId }: TabProps) {
  const id = entityId ?? state.playerEntityId
  const e = state.entities[id]
  const n = state.sim?.nations[id]
  const order = useOrder()
  const [open, setOpen] = useState<string | null>(null)
  const shares = useMemo(() => knownShares(state), [state])
  if (!e || !n) return <div className="hub-empty">No research data for this country.</div>
  const isPlayer = id === state.playerEntityId
  const cur = n.tech.current ? TECH_BY_ID[n.tech.current.id] : null
  const branches = Object.keys(BRANCH_LABEL) as TechBranch[]
  const leaders = Object.entries(state.sim!.nations)
    .filter(([x]) => state.entities[x])
    .map(([x, nn]) => ({ id: x, held: nn.tech.done.length, firsts: Object.keys(nn.tech.doneTurns ?? {}).length }))
    .sort((a, b) => b.held - a.held)
    .slice(0, 10)
  const unknown = TECHS.filter((t) => !(shares[t.id] > 0))

  const status = (t: TechNode) => {
    if (n.tech.done.includes(t.id)) return n.tech.doneTurns?.[t.id] != null ? `Developed ${formatShortGameDate(n.tech.doneTurns[t.id])}` : 'Held'
    if (cur?.id === t.id) return `Researching · ${Math.round((n.tech.current!.progress / Math.max(1, techCostB(t, shares))) * 100)}%`
    if (!canResearch(n, t)) return `Needs ${t.prereqs.filter((p) => !n.tech.done.includes(p)).map((p) => TECH_BY_ID[p].name).join(', ')}`
    return `$${techCostB(t, shares)}B · ${eta(monthsToFinish(e, n, t, shares))}`
  }

  return (
    <div className="hub-sys">
      <div className="hub-row">
        <CountryPicker state={state} value={id} onChange={(x) => setEntityId(x)} includeDead={false} />
        <span className="hub-muted">{n.tech.done.length} of {TECHS.length} technologies</span>
      </div>
      <section className="hub-card">
        <div className="hub-tiles">
          {tile('Research spending', `${n.tech.budgetPctGdp.toFixed(1)}% of GDP`, `${fmtUsd(researchPerMonthB(e, n) * 1e9 * 12 / researchEfficiency(e, n))} a year`)}
          {tile('Efficiency', `${Math.round(researchEfficiency(e, n) * 100)}%`, 'universities, labs, minister, technology')}
          {tile('Research bought', `${fmtUsd(researchPerMonthB(e, n) * 1e9)}`, 'a month')}
          {tile('Patents', fmtCount(n.tech.patents), 'since 2027')}
        </div>
        {cur && (
          <div className="hub-objective">
            <div className="hub-pair">
              <span>
                Now researching: <strong>{cur.name}</strong>
                <span className="hub-muted"> · {n.tech.chosen ? 'ordered by the government' : 'chosen by advisers (no order given)'}</span>
              </span>
              <span>ready in {eta(monthsToFinish(e, n, cur, shares))}</span>
            </div>
            <div className="hub-bar"><div style={{ width: `${Math.min(100, (n.tech.current!.progress / Math.max(1, techCostB(cur, shares))) * 100)}%` }} /></div>
          </div>
        )}
        <div className="hub-muted hub-hint">Orders: “research quantum computing”, “raise research spending to 4% of GDP”. Knowledge spreads: technologies most of the world already uses cost far less to adopt.</div>
      </section>

      <div className="hub-tech-grid">
        {branches.map((b, bi) => (
          <section key={b} className="hub-card hub-tech-branch">
            <div className="hub-card-title"><span className="hub-swatch" style={{ background: SERIES_COLORS[bi % SERIES_COLORS.length] }} /> {BRANCH_LABEL[b]}</div>
            {TECHS.filter((t) => t.branch === b)
              .sort((a, c) => a.tier - c.tier)
              .map((t) => {
                const held = n.tech.done.includes(t.id)
                const can = canResearch(n, t)
                return (
                  <div key={t.id} className={`hub-tech${held ? ' held' : can ? ' open' : ' locked'}${cur?.id === t.id ? ' current' : ''}`} onClick={() => setOpen(open === t.id ? null : t.id)}>
                    <div className="hub-pair">
                      <span>{held ? '✓ ' : ''}{t.name}</span>
                      <span className="hub-muted">T{t.tier}</span>
                    </div>
                    <div className="hub-muted">{status(t)}</div>
                    {open === t.id && (
                      <div className="hub-tech-detail">
                        <div>{t.description}</div>
                        <div className="hub-muted">{effectSummary(t).join(' · ') || 'Prestige only'}</div>
                        <div className="hub-muted">Held by {Math.round((shares[t.id] ?? 0) * 100)}% of the world economy</div>
                        {isPlayer && can && cur?.id !== t.id && (
                          <button className="hub-btn primary" onClick={(ev) => { ev.stopPropagation(); order(`research ${t.name}`) }}>
                            Research this
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )
              })}
          </section>
        ))}
      </div>

      <div className="hub-cols hub-cols-wide">
        <section className="hub-card">
          <div className="hub-card-title">Technology leaders</div>
          {leaders.map((l) => (
            <div key={l.id} className="hub-pair hub-click" onClick={() => setEntityId(l.id)}>
              <span>{state.entities[l.id].name}</span>
              <span>{l.held} held{l.firsts ? ` · ${l.firsts} since 2027` : ''}</span>
            </div>
          ))}
        </section>
        <section className="hub-card">
          <div className="hub-card-title">Not yet invented anywhere ({unknown.length})</div>
          <div className="hub-muted">{unknown.map((t) => t.name).join(' · ')}</div>
        </section>
      </div>
    </div>
  )
}

// ------------------------------------------------------------ infrastructure

export function InfrastructureTab({ state, entityId, setEntityId }: TabProps) {
  const id = entityId ?? state.playerEntityId
  const e = state.entities[id]
  const n = state.sim?.nations[id]
  if (!e || !n) return <div className="hub-empty">No infrastructure data for this country.</div>
  const i = n.infra
  const gw = totalGw(i)
  const sources: [string, number][] = [['Fossil', i.fossilGw], ['Nuclear', i.nuclearGw], ['Hydro', i.hydroGw], ['Solar', i.solarGw], ['Wind', i.windGw]]
  const g = n.bonuses.infraGrowth ?? 0
  const projects = (e.projects ?? []).filter((p) => p.status === 'in_progress')
  const done = (e.projects ?? []).filter((p) => p.status === 'completed').slice(-8).reverse()
  const elecShort = n.trade.shortage[GOOD_INDEX.electricity] ?? 0
  return (
    <div className="hub-sys">
      <div className="hub-row">
        <CountryPicker state={state} value={id} onChange={(x) => setEntityId(x)} includeDead={false} />
        <span className="hub-muted">Effect on growth: {g >= 0 ? '+' : ''}{g.toFixed(2)}% a year {g < -0.05 ? '(the network lags the economy)' : g > 0.05 ? '(new capacity relieves bottlenecks)' : ''}</span>
      </div>
      <section className="hub-card">
        <div className="hub-card-title">Transport and logistics</div>
        <div className="hub-tiles">
          {tile('Roads', `${fmtCount(i.roadKm)} km`)}
          {tile('Highways', `${fmtCount(i.highwayKm)} km`)}
          {tile('Railways', `${fmtCount(i.railKm)} km`)}
          {tile('High-speed rail', `${fmtCount(i.hsrKm)} km`)}
          {tile('Commercial ports', String(i.commercialPorts), `${i.navalPorts} naval`)}
          {tile('Airports', String(i.intlAirports), `${i.regionalAirports} regional`)}
          {tile('Logistics hubs', String(i.logisticsHubs))}
          {tile('Industrial zones', String(i.industrialZones))}
        </div>
      </section>
      <div className="hub-cols hub-cols-wide">
        <section className="hub-card">
          <div className="hub-card-title">Power: {Math.round(gw)} GW, {fmtCount(powerSupplyTwh(i))} TWh a year</div>
          <div className="hub-seats">
            {sources.map(([label, v], k) => (v > 0 ? <div key={label} title={`${label}: ${Math.round(v)} GW`} style={{ width: `${(v / Math.max(1, gw)) * 100}%`, background: SERIES_COLORS[k] }} /> : null))}
          </div>
          {sources.map(([label, v], k) => (
            <div key={label} className="hub-pair">
              <span><span className="hub-swatch" style={{ background: SERIES_COLORS[k] }} /> {label}</span>
              <span>{v.toFixed(1)} GW · {Math.round((v / Math.max(1, gw)) * 100)}%</span>
            </div>
          ))}
          {elecShort > 0.01 && <div className="hub-alert">Electricity shortage: demand exceeds supply. Build power plants, solar or wind farms.</div>}
        </section>
        <section className="hub-card">
          <div className="hub-card-title">Knowledge, health and digital</div>
          <div className="hub-pair"><span>Universities</span><span>{fmtCount(i.universities)}</span></div>
          <div className="hub-pair"><span>Research centres</span><span>{fmtCount(i.researchCenters)}</span></div>
          <div className="hub-pair"><span>Hospitals</span><span>{fmtCount(i.hospitals)}</span></div>
          <div className="hub-pair"><span>Telecom coverage</span><span>{Math.round(i.telecom)}/100</span></div>
          <div className="hub-pair"><span>Launch sites</span><span>{i.launchSites}</span></div>
        </section>
      </div>
      <section className="hub-card">
        <div className="hub-card-title">Construction</div>
        {projects.length === 0 && <div className="hub-muted">Nothing under construction.</div>}
        {projects.map((p) => (
          <div key={p.id} className="hub-objective">
            <div className="hub-pair">
              <span>{projectLabel(PROJECTS[p.type], p.quantity)} · {fmtUsd(p.costUsd)}</span>
              <span>ready {formatShortGameDate(p.completeTurn)}</span>
            </div>
            <div className="hub-bar"><div style={{ width: `${Math.round(projectProgress(p, state.turn) * 100)}%` }} /></div>
          </div>
        ))}
        {done.length > 0 && <div className="hub-subtitle">Recently completed</div>}
        {done.map((p) => (
          <div key={p.id} className="hub-pair"><span>{projectLabel(PROJECTS[p.type], p.quantity)}</span><span>{formatShortGameDate(p.completeTurn)}</span></div>
        ))}
        <div className="hub-muted hub-hint">Orders: “build 500 km of high-speed rail”, “build 2 nuclear power plants”, “build 20 solar farms”, “build 3 logistics hubs”, “build a spaceport”, “build 10 research centres”.</div>
      </section>
    </div>
  )
}

// --------------------------------------------------------------------- space

export function SpaceTab({ state, entityId, setEntityId }: TabProps) {
  const id = entityId ?? state.playerEntityId
  const order = useOrder()
  const e = state.entities[id]
  const n = state.sim?.nations[id]
  if (!e || !n) return <div className="hub-empty">No space data for this country.</div>
  const s = n.space
  const isPlayer = id === state.playerEntityId
  const race = Object.entries(state.sim!.nations)
    .filter(([x, nn]) => nn.space.agency && state.entities[x])
    .sort((a, b) => b[1].space.prestige - a[1].space.prestige)
    .slice(0, 15)
  const sats = s.satellites
  const satTotal = sats.comm + sats.nav + sats.weather + sats.science + sats.recon
  const active = s.programs.filter((p) => p.status === 'in_progress')
  const past = s.programs.filter((p) => p.status !== 'in_progress').slice(-10).reverse()
  return (
    <div className="hub-sys">
      <div className="hub-row">
        <CountryPicker state={state} value={id} onChange={(x) => setEntityId(x)} includeDead={false} />
        <span className="hub-muted">{s.agency ?? 'No space agency'}</span>
      </div>
      <section className="hub-card">
        <div className="hub-tiles">
          {tile('Prestige', `${Math.round(s.prestige)}/100`)}
          {tile('Budget', `${s.budgetPctGdp.toFixed(2)}% of GDP`, `${fmtUsd((s.budgetPctGdp / 100) * e.economy.gdpUsd)} a year`)}
          {tile('Mission fund', fmtUsd(s.fundUsd ?? 0))}
          {tile('Satellites', fmtCount(satTotal), `${sats.comm} comm · ${sats.nav} nav · ${sats.recon} recon`)}
          {tile('Launches', fmtCount(s.launches))}
          {tile('Crewed flight', s.crewed ? 'Yes' : 'No', `${s.stations} station${s.stations === 1 ? '' : 's'}`)}
        </div>
        {!s.agency && isPlayer && (
          <button className="hub-btn primary" onClick={() => order('found a national space agency')}>Found a space agency</button>
        )}
      </section>
      {s.agency && (
        <section className="hub-card">
          <div className="hub-card-title">Missions</div>
          {active.map((p) => (
            <div key={p.id} className="hub-objective">
              <div className="hub-pair">
                <span><strong>{MISSION_BY_ID[p.kind]?.name ?? p.kind}</strong> · {fmtUsd(p.costUsd)}{p.launchedBy ? ` · launch by ${state.entities[p.launchedBy]?.name}` : ''}</span>
                <span>due {formatShortGameDate(p.completeTurn)}</span>
              </div>
              <div className="hub-bar"><div style={{ width: `${Math.min(100, ((state.turn - p.startTurn) / Math.max(1, p.completeTurn - p.startTurn)) * 100)}%` }} /></div>
            </div>
          ))}
          {active.length === 0 && <div className="hub-muted">No mission under way.</div>}
          <table className="hub-table">
            <thead>
              <tr><th>Mission</th><th className="num">Cost</th><th className="num">Time</th><th className="num">Odds</th><th>Status</th><th /></tr>
            </thead>
            <tbody>
              {MISSIONS.map((m) => {
                const problem = missionProblem(state, e, n, m)
                return (
                  <tr key={m.id} title={m.description}>
                    <td>{m.name}</td>
                    <td className="num">{fmtUsd(missionCost(n, m))}</td>
                    <td className="num">{m.months >= 24 ? `${(m.months / 12).toFixed(1)} y` : `${m.months} mo`}</td>
                    <td className="num">{Math.round(missionOdds(e, n, m) * 100)}%</td>
                    <td className="hub-muted">{problem ? problem.replace(`${e.name} `, '') : 'Ready'}</td>
                    <td>{isPlayer && !problem && <button className="hub-btn" onClick={() => order(`launch a ${m.name.toLowerCase()} mission`)}>Launch</button>}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          {past.length > 0 && <div className="hub-subtitle">Record</div>}
          {past.map((p) => (
            <div key={p.id} className="hub-pair"><span>{MISSION_BY_ID[p.kind]?.name ?? p.kind}</span><span>{p.status === 'success' ? 'Success' : 'Failed'} · {formatShortGameDate(p.completeTurn)}</span></div>
          ))}
          <div className="hub-muted hub-hint">Orders: “launch a spy satellite”, “send a probe to Mars”, “send astronauts to the Moon”, “set the space budget to 0.2% of GDP”. Half the budget runs the agency; the other half builds the mission fund.</div>
        </section>
      )}
      <section className="hub-card">
        <div className="hub-card-title">The space race</div>
        <table className="hub-table">
          <thead>
            <tr><th>Country</th><th>Agency</th><th className="num">Prestige</th><th className="num">Satellites</th><th>Crewed</th><th className="num">Moon</th><th className="num">Deep space</th></tr>
          </thead>
          <tbody>
            {race.map(([x, nn]) => {
              const q = nn.space.satellites
              return (
                <tr key={x} className="hub-click" onClick={() => setEntityId(x)}>
                  <td>{state.entities[x].name}</td>
                  <td>{nn.space.agency}</td>
                  <td className="num">{Math.round(nn.space.prestige)}</td>
                  <td className="num">{fmtCount(q.comm + q.nav + q.weather + q.science + q.recon)}</td>
                  <td>{nn.space.crewed ? 'Yes' : '—'}</td>
                  <td className="num">{nn.space.lunarMissions}</td>
                  <td className="num">{nn.space.deepSpaceMissions}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </section>
    </div>
  )
}
