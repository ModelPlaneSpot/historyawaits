import { useMemo } from 'react'
import type { ProjectType, WorldState } from '@/domain/schemas'
import { BUDGET_LINES } from '@/domain/schemas'
import { formatShortGameDate, turnToDate } from '@/simulation/gameDate'
import { PROJECTS, projectLabel, projectNeeds, projectProgress } from '@/simulation/modules/projects'
import { developmentNeeds, economicProfile, nationalIndustries, nationalResources, PROFILE_LABEL, venturesOf } from '@/simulation/sim/development'
import { BUDGET_LABEL, budgetLinePct, ratingLabel } from '@/simulation/sim/finance'
import { expenditureUsd, revenueUsd, snapshotValue } from '@/simulation/sim/rankings'
import { CountryPicker } from './common'
import { fmtCount, fmtUsd } from './format'
import { pair, tile, useOrder, type TabProps } from './kit'
import { LineChart } from './LineChart'

/** The megaprojects a government can order from here. */
const MEGA: { type: ProjectType; qty: number }[] = [
  { type: 'airport', qty: 1 }, { type: 'high_speed_rail', qty: 200 }, { type: 'port', qty: 1 }, { type: 'nuclear_plant', qty: 1 },
  { type: 'dam', qty: 1 }, { type: 'artificial_island', qty: 1 }, { type: 'new_city', qty: 1 }, { type: 'industrial_corridor', qty: 1 },
  { type: 'metro', qty: 30 }, { type: 'launch_site', qty: 1 }, { type: 'highway', qty: 300 }, { type: 'shipyard', qty: 1 },
]
const KIND: Record<string, string> = { foreign_factory: 'Foreign-owned factories', joint_venture: 'Joint venture', development_loan: 'Development loan' }
const title = (t: string) => t.replace(/^an? /, '').replace(/^./, (c) => c.toUpperCase())
const tonnes = (t: number) => (t >= 1e6 ? `${(t / 1e6).toFixed(1)}M t` : `${fmtCount(Math.round(t / 1000) * 1000)} t`)

/** History of one snapshot metric for the chart, with today's value last. */
function series(state: WorldState, id: string, field: string, now: number) {
  const pts = (state.sim?.snapshots ?? []).map((s) => ({ x: s.turn, y: snapshotValue(s, id, field) })).filter((p): p is { x: number; y: number } => p.y != null).sort((a, b) => a.x - b.x)
  if (!pts.length || pts[pts.length - 1].x !== state.turn) pts.push({ x: state.turn, y: now })
  return pts
}

/**
 * The economic dashboard: a country's whole economy on one page, from the
 * simulation itself: national accounts, charts over time, the budget,
 * industries and resources, megaprojects and foreign money.
 */
export function EconDashTab({ state, entityId, setEntityId }: TabProps) {
  const id = entityId ?? state.playerEntityId
  const e = state.entities[id]
  const n = state.sim?.nations[id]
  const order = useOrder()
  const industries = useMemo(() => (n ? nationalIndustries(state, id) : []), [state, id, n])
  const resources = useMemo(() => (n ? nationalResources(state, id) : []), [state, id, n])
  if (!e || !n) return <div className="hub-empty">No economic data for this country.</div>
  const ec = e.economy
  const mine = id === state.playerEntityId
  const rev = revenueUsd(e, n)
  const spend = expenditureUsd(e, n)
  const agri = industries.find((x) => x.id === 'agriculture')?.usd ?? 0
  const energy = industries.find((x) => x.id === 'energy')?.usd ?? 0
  const factories = industries.filter((x) => ['automotive', 'aerospace', 'shipbuilding', 'electronics', 'semiconductors', 'pharmaceuticals', 'steel', 'defence'].includes(x.id)).reduce((a, x) => a + x.usd, 0)
  const inv = n.investment
  const f = n.finance
  const projects = (e.projects ?? []).filter((p) => p.status === 'in_progress')
  const ventures = venturesOf(state, id).slice(-12).reverse()
  const needs = mine ? developmentNeeds(state, e).sort((a, b) => b.score - a.score).slice(0, 4) : []
  const topIndustry = industries[0]?.usd ?? 1
  const budget = [...BUDGET_LINES.map((l) => ({ label: BUDGET_LABEL[l], pct: budgetLinePct(e, n, l) })), { label: 'Defence', pct: ec.militarySpendingPctOfGdp }].sort((a, b) => b.pct - a.pct)
  const topBudget = Math.max(0.1, ...budget.map((b) => b.pct))
  const trade = [
    { id: 'exp', label: 'Exports', points: series(state, id, 'exports', n.trade.exportsUsd) },
    { id: 'imp', label: 'Imports', points: series(state, id, 'imports', n.trade.importsUsd) },
  ]
  return (
    <div className="hub-sys econ-dash">
      <div className="hub-row">
        <CountryPicker state={state} value={id} onChange={(x) => setEntityId(x)} includeDead={false} />
        <span className="hub-muted">{PROFILE_LABEL[economicProfile(state, id)]}</span>
      </div>

      <section className="hub-card">
        <div className="hub-card-title">National accounts</div>
        <div className="hub-tiles">
          {tile('GDP', fmtUsd(ec.gdpUsd), `${fmtUsd(ec.gdpPerCapitaUsd)} per person`)}
          {tile('Growth', `${(f?.realGrowthPct ?? ec.growthRatePct).toFixed(1)}%`, 'a year, real')}
          {tile('Inflation', `${ec.inflationPct.toFixed(1)}%`)}
          {tile('Unemployment', `${ec.unemploymentRatePct.toFixed(1)}%`)}
          {tile('Population', fmtCount(e.population.total))}
          {tile('Government revenue', fmtUsd(rev), `${((rev / ec.gdpUsd) * 100).toFixed(0)}% of GDP`)}
          {tile('Government spending', fmtUsd(spend), `${((spend / ec.gdpUsd) * 100).toFixed(0)}% of GDP`)}
          {tile('National debt', fmtUsd((ec.debtToGdpPct / 100) * ec.gdpUsd), `${ec.debtToGdpPct.toFixed(0)}% of GDP`)}
          {tile('Foreign reserves', fmtUsd(n.trade.foreignReservesUsd), n.trade.importsUsd > 0 ? `${((n.trade.foreignReservesUsd / n.trade.importsUsd) * 12).toFixed(1)} months of imports` : undefined)}
          {tile('Exports', fmtUsd(n.trade.exportsUsd))}
          {tile('Imports', fmtUsd(n.trade.importsUsd), `balance ${fmtUsd(n.trade.exportsUsd - n.trade.importsUsd)}`)}
          {tile('Industrial output', fmtUsd(factories))}
          {tile('Farm output', fmtUsd(agri))}
          {tile('Energy production', fmtUsd(energy))}
          {inv && tile('Foreign investment', fmtUsd(inv.inStock), `${fmtUsd(inv.inFlow)} a year coming in`)}
        </div>
      </section>

      <div className="hub-cols hub-cols-wide">
        <div>
          <LineChart title="GDP" series={[{ id: 'gdp', label: e.name, points: series(state, id, 'gdp', ec.gdpUsd) }]} formatX={formatShortGameDate} formatY={fmtUsd} height={170} zeroBased={false} />
        </div>
        <div>
          <LineChart title="Growth, % a year" series={[{ id: 'g', label: e.name, points: series(state, id, 'growth', f?.realGrowthPct ?? ec.growthRatePct) }]} formatX={formatShortGameDate} formatY={(y) => `${y.toFixed(1)}%`} height={170} zeroBased={false} />
        </div>
        <div>
          <LineChart title="Exports and imports a year" series={trade} formatX={formatShortGameDate} formatY={fmtUsd} height={170} zeroBased={false} />
        </div>
        <div>
          <LineChart title="Debt, % of GDP" series={[{ id: 'd', label: e.name, points: series(state, id, 'debt_pct', ec.debtToGdpPct) }]} formatX={formatShortGameDate} formatY={(y) => `${y.toFixed(0)}%`} height={170} zeroBased={false} />
        </div>
      </div>

      <div className="hub-cols hub-cols-wide">
        <section className="hub-card">
          <div className="hub-card-title">Budget (% of GDP)</div>
          {budget.map((b) => (
            <div key={b.label} className="econ-bar-row">
              <span>{b.label}</span>
              <div className="hub-bar"><div style={{ width: `${(b.pct / topBudget) * 100}%` }} /></div>
              <span className="num">{b.pct.toFixed(1)}%</span>
            </div>
          ))}
          {(n.bonuses.upkeepUsd ?? 0) > 0 && pair('Upkeep of new works', `${fmtUsd(n.bonuses.upkeepUsd!)} a year`)}
          {pair('Balance', `${(((rev - spend) / ec.gdpUsd) * 100).toFixed(1)}% of GDP`)}
        </section>
        <section className="hub-card">
          <div className="hub-card-title">Debt</div>
          {pair('Debt', `${fmtUsd((ec.debtToGdpPct / 100) * ec.gdpUsd)} (${ec.debtToGdpPct.toFixed(0)}% of GDP)`)}
          {f && pair('Credit rating', ratingLabel(f.rating))}
          {f && pair('Bond yield', `${f.bondYieldPct.toFixed(2)}%`)}
          {f && pair('Interest a year', fmtUsd((ec.debtToGdpPct / 100) * ec.gdpUsd * (f.bondYieldPct / 100)), 'At today\'s bond yield')}
          {pair('Cash in the treasury', fmtUsd(ec.treasuryUsd))}
        </section>
      </div>

      <section className="hub-card">
        <div className="hub-card-title">Industries</div>
        {industries.filter((x) => x.usd > 0).map((x) => (
          <div key={x.id} className="econ-bar-row econ-bar-wide">
            <span>{x.label}</span>
            <div className="hub-bar"><div style={{ width: `${(x.usd / topIndustry) * 100}%` }} /></div>
            <span className="num">{fmtUsd(x.usd)}</span>
            <span className="hub-muted">{x.rank > 0 && x.rank <= 10 ? `#${x.rank} in the world` : `${x.worldPct.toFixed(1)}% of the world`}</span>
          </div>
        ))}
      </section>

      <section className="hub-card">
        <div className="hub-card-title">Strategic resources</div>
        <div className="econ-table"><table className="hub-table">
          <thead><tr><th>Resource</th><th className="num">Output a year</th><th className="num">World share</th><th className="num">Covers own need</th><th className="num">Stockpile</th></tr></thead>
          <tbody>
            {resources.map((r) => (
              <tr key={r.id}>
                <td>{r.label}</td>
                {r.note && !r.usd ? <td colSpan={4} className="hub-muted">{r.note}</td> : <>
                  <td className="num">{r.usd > 0 ? fmtUsd(r.usd) : '–'}{r.note ? <span className="hub-muted"> ({r.note})</span> : null}</td>
                  <td className="num">{r.worldPct >= 0.05 ? `${r.worldPct.toFixed(1)}%` : '–'}</td>
                  <td className="num">{r.selfPct == null ? '–' : r.selfPct >= 300 ? `${Math.round(r.selfPct / 100)}×` : `${Math.round(r.selfPct)}%`}</td>
                  <td className="num">{r.reservesUsd > 1e8 ? fmtUsd(r.reservesUsd) : '–'}</td>
                </>}
              </tr>
            ))}
          </tbody>
        </table></div>
      </section>

      <section className="hub-card">
        <div className="hub-card-title">Megaprojects under way</div>
        {projects.length === 0 && <div className="hub-muted">Nothing under construction.</div>}
        {projects.map((p) => {
          const def = PROJECTS[p.type]
          const need = projectNeeds(def, p.quantity)
          return (
            <div key={p.id} className="hub-objective econ-project">
              <div className="hub-pair">
                <span><b>{title(projectLabel(def, p.quantity))}</b>{p.note ? ` ${p.note}` : ''}</span>
                <span>{Math.round(projectProgress(p, state.turn) * 100)}% · ready {formatShortGameDate(p.completeTurn)}</span>
              </div>
              <div className="hub-bar"><div style={{ width: `${Math.round(projectProgress(p, state.turn) * 100)}%` }} /></div>
              <div className="hub-muted">
                {fmtUsd(p.costUsd)}{p.overrunUsd ? ` + ${fmtUsd(p.overrunUsd)} overrun` : ''} · {fmtCount(need.workers)} builders · {tonnes(need.steelT)} of steel · upkeep {fmtUsd(need.upkeepUsd)} a year
                {need.co2Mt ? ` · ${need.co2Mt > 0 ? '+' : ''}${need.co2Mt.toFixed(2)} Mt CO2 a year` : ''}
                {p.partnerId ? ` · ${fmtUsd(p.partnerUsd ?? 0)} from ${state.entities[p.partnerId]?.name ?? p.partnerId}` : ''}
                {p.delayMonths ? ` · ${Math.round(p.delayMonths)} months late (${p.delayReason})` : ''}
              </div>
              {need.nature && <div className="hub-muted">Nature: {need.nature}.</div>}
            </div>
          )
        })}
      </section>

      {mine && (
        <section className="hub-card">
          <div className="hub-card-title">Start a megaproject</div>
          {needs.length > 0 && <div className="hub-muted">Your ministers advise: {needs.map((x) => `${PROJECTS[x.type].plural} (${x.why})`).join('; ')}.</div>}
          <div className="econ-mega-grid">
            {MEGA.map((m) => {
              const def = PROJECTS[m.type]
              const need = projectNeeds(def, m.qty)
              const cost = def.costUsd * m.qty
              return (
                <div key={m.type} className="econ-mega">
                  <div><b>{title(projectLabel(def, m.qty))}</b></div>
                  <div className="hub-muted">{fmtUsd(cost)} · {Math.round(def.buildMonths / 12 * 10) / 10} years · {fmtCount(need.workers)} builders</div>
                  <div className="hub-muted">Adds {fmtUsd(def.gdpUsd * m.qty)} a year and {fmtCount(def.jobs * m.qty)} jobs; upkeep {fmtUsd(need.upkeepUsd)} a year</div>
                  <button className="hub-btn" disabled={ec.treasuryUsd < cost} title={ec.treasuryUsd < cost ? 'The treasury cannot pay for it' : `Finished about ${turnToDate(state.turn + Math.round((def.buildMonths * 30.44) / 3)).getUTCFullYear()}`} onClick={() => order(`build ${projectLabel(def, m.qty)}`)}>Build</button>
                </div>
              )
            })}
          </div>
        </section>
      )}

      <section className="hub-card">
        <div className="hub-card-title">Foreign investment</div>
        {inv && <div className="hub-tiles">
          {tile('Foreign-owned here', fmtUsd(inv.inStock))}
          {tile('Owned abroad', fmtUsd(inv.outStock))}
          {tile('Coming in a year', fmtUsd(inv.inFlow))}
          {tile('Going out a year', fmtUsd(inv.outFlow))}
        </div>}
        {ventures.length === 0 && <div className="hub-muted">No foreign-owned factories, joint ventures or development loans yet.</div>}
        {ventures.map((v) => (
          <div key={v.id} className="hub-pair">
            <span>{KIND[v.kind]}: {v.investorId === id ? `${e.name} in ${state.entities[v.hostId]?.name}` : `${state.entities[v.investorId]?.name} in ${e.name}`}, {v.title}</span>
            <span>{fmtUsd(v.usd)} · {formatShortGameDate(v.turn)}</span>
          </div>
        ))}
      </section>
    </div>
  )
}
