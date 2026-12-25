import { useMemo, useState } from 'react'
import type { Company, WorldState } from '@/domain/schemas'
import { AGE_GROUPS, BUDGET_LINES, PRICE_GROUPS, SECTORS, TAX_TYPES } from '@/domain/schemas'
import { formatShortGameDate } from '@/simulation/gameDate'
import { budgetBalancePct } from '@/simulation/modules/economy'
import { policyCostPctOfGdp } from '@/simulation/modules/policies'
import { BUDGET_LABEL, PRICE_LABEL, budgetLinePct, currencyLabel, nationalAccounts, ratingLabel } from '@/simulation/sim/finance'
import { TAX_LABEL, taxPoints, taxRateOf } from '@/simulation/sim/taxes'
import { medianAge, oldAgeRatio, popBetween } from '@/simulation/sim/society'
import { SECTOR_INFO, companiesOf, equityOf, exchangeName, yearChangePct } from '@/simulation/sim/companies'
import { isAlive } from '@/igpt/context'
import { CountryPicker } from './common'
import { NO_DATA, monthly, pair, pct, signed, tile, tone, useOrder, type TabProps } from './kit'
import { LineChart } from './LineChart'
import { fmtCount, fmtUsd } from './format'

// ------------------------------------------------------------------ economy

export function EconomyTab({ state, entityId, setEntityId }: TabProps) {
  const id = entityId ?? state.playerEntityId
  const e = state.entities[id]
  const n = state.sim?.nations[id]
  const f = n?.finance
  const order = useOrder()
  if (!e || !n || !f) return NO_DATA
  const me = id === state.playerEntityId
  const a = nationalAccounts(e, n)
  const share = (v: number) => `${fmtUsd(v)} · ${pct((v / Math.max(1, a.gdp)) * 100)}`
  const balance = budgetBalancePct(e)
  const interest = (e.economy.debtToGdpPct * (e.debtInterestPct ?? 2)) / 100
  const lines = BUDGET_LINES.map((l, i) => ({ l, v: budgetLinePct(e, n, l), d: f.adj[i] }))
  const max = Math.max(...lines.map((x) => x.v))
  return (
    <div className="hub-sys hub-economy">
      <div className="hub-row">
        <CountryPicker state={state} value={id} onChange={setEntityId} includeDead={false} />
        <span className="hub-muted">GDP {fmtUsd(e.economy.gdpUsd)}, in constant prices</span>
      </div>
      <section className="hub-card">
        <div className="hub-tiles">
          {tile('Real growth', pct(f.realGrowthPct), 'recent, a year')}
          {tile('Inflation', pct(e.economy.inflationPct), `target ${pct(f.inflationTargetPct)}`)}
          {tile('Interest rate', pct(f.policyRatePct, 2), f.regime === 'shared' ? 'set jointly with others' : f.independence >= 0.5 ? 'independent central bank' : 'set by the government')}
          {tile('Credit rating', ratingLabel(f.rating), `10-year bonds ${pct(f.bondYieldPct)}`)}
          {tile('Public debt', pct(e.economy.debtToGdpPct, 0), `average interest ${pct(e.debtInterestPct ?? 2)}`)}
          {tile('Budget balance', signed(balance), 'of GDP')}
          {tile('Currency', f.currency, currencyLabel(f))}
          {tile('Unemployment', pct(e.economy.unemploymentRatePct))}
        </div>
      </section>
      <div className="hub-cols hub-cols-wide">
        <section className="hub-card">
          <div className="hub-card-title">Budget (% of GDP a year)</div>
          {lines.map(({ l, v, d }) => (
            <div key={l} className="hub-budget-line">
              <div className="hub-pair">
                <span>{BUDGET_LABEL[l]}</span>
                <span>
                  {pct(v)} {Math.abs(d) > 0.04 && <span className="hub-muted" title="Compared with what this country spent at the start">({signed(d)})</span>}
                  {me && (
                    <>
                      <button className="hub-step" aria-label={`Cut ${BUDGET_LABEL[l]}`} onClick={() => order(`cut ${l === 'administration' ? 'police' : l === 'aid' ? 'foreign aid' : l} spending by 0.5% of GDP`)}>−</button>
                      <button className="hub-step" aria-label={`Raise ${BUDGET_LABEL[l]}`} onClick={() => order(`raise ${l === 'administration' ? 'police' : l === 'aid' ? 'foreign aid' : l} spending by 0.5% of GDP`)}>+</button>
                    </>
                  )}
                </span>
              </div>
              <div className="hub-bar"><div style={{ width: `${(v / max) * 100}%` }} /></div>
            </div>
          ))}
          {pair('Defence', pct(e.economy.militarySpendingPctOfGdp))}
          {pair('Interest on the debt', pct(interest))}
          {pair('Policies in force', pct(policyCostPctOfGdp(e)))}
          {me && <div className="hub-muted hub-hint">Orders: “raise education spending to 6% of GDP”, “set the interest rate to 3%”, “take control of the central bank”. The buttons move a line by 0.5% of GDP.</div>}
        </section>
        <section className="hub-card">
          <div className="hub-card-title">Taxes ({pct(e.economy.taxRatePct)} of GDP a year)</div>
          {f.taxMix && TAX_TYPES.map((t) => {
            const rate = taxRateOf(e, n, t)
            const step = t === 'property' ? 0.2 : 2
            const say = t === 'consumption' ? 'VAT' : t === 'payroll' ? 'payroll tax' : `${t} tax`
            return (
              <div key={t} className="hub-budget-line">
                <div className="hub-pair" title="Average rate actually paid, and what it raises">
                  <span>{TAX_LABEL[t]}</span>
                  <span>
                    {pct(rate)} <span className="hub-muted">raises {pct(taxPoints(e, n, t))} of GDP</span>
                    {me && (
                      <>
                        <button className="hub-step" aria-label={`Cut ${TAX_LABEL[t]}`} onClick={() => order(`cut ${say} by ${Math.min(step, rate).toFixed(1)} percent`)}>−</button>
                        <button className="hub-step" aria-label={`Raise ${TAX_LABEL[t]}`} onClick={() => order(`raise ${say} by ${step} percent`)}>+</button>
                      </>
                    )}
                  </span>
                </div>
                <div className="hub-bar"><div style={{ width: `${(taxPoints(e, n, t) / Math.max(1, ...TAX_TYPES.map((x) => taxPoints(e, n, x)))) * 100}%` }} /></div>
              </div>
            )
          })}
          <div className="hub-muted hub-hint">Rates are averages actually paid; the split between taxes is approximate.{me && ' Orders: “cut corporate tax to 15%”, “raise VAT by 2%”. Most extra tax money goes to public services, not to the deficit.'}</div>
        </section>
        <section className="hub-card">
          <div className="hub-card-title">National accounts</div>
          {pair('Household consumption', share(a.consumption), 'What is left of GDP after the other parts')}
          {pair('Investment', share(a.investment))}
          {pair('Government services', share(a.government))}
          {pair('Exports', share(a.exports))}
          {pair('Imports', share(-a.imports))}
          {pair('= GDP', fmtUsd(a.gdp))}
          {pair('National income (GNI)', fmtUsd(a.gni), 'GDP plus income from abroad and money sent home by emigrants, less interest paid to foreigners')}
          {pair('National savings', share(a.savings))}
          <div className="hub-card-title">Banks</div>
          {pair('Capital', pct(f.bankCapitalPct), 'Below about 6.5% a bank crisis becomes likely')}
          {pair('Bad loans', pct(f.badLoansPct))}
          {pair('Credit to households and firms', `${pct(f.creditPctGdp, 0)} of GDP`)}
          {pair('Foreign reserves', fmtUsd(n.trade.foreignReservesUsd))}
        </section>
        <section className="hub-card">
          <div className="hub-card-title">Prices since the start (= 100)</div>
          {pair('Consumer prices', (f.cpi * 100).toFixed(0))}
          {PRICE_GROUPS.map((g, i) => pair(PRICE_LABEL[g], (f.prices[i] * 100).toFixed(0)))}
        </section>
      </div>
      {f.currency !== 'USD' && f.fxHistory.length > 2 && (
        <section className="hub-card">
          <LineChart title={`${f.currencyName} per US dollar`} series={[{ id: 'fx', label: f.currency, points: monthly(state.turn, f.fxHistory).map((p) => ({ x: p.x, y: p.y * f.fx0 })) }]} formatX={formatShortGameDate} formatY={(y) => (y >= 100 ? y.toFixed(0) : y.toFixed(2))} zeroBased={false} />
        </section>
      )}
    </div>
  )
}

// ------------------------------------------------------------------ society

export function SocietyTab({ state, entityId, setEntityId }: TabProps) {
  const id = entityId ?? state.playerEntityId
  const e = state.entities[id]
  const n = state.sim?.nations[id]
  const s = n?.society
  if (!e || !n || !s) return NO_DATA
  const total = Math.max(1, e.population.total)
  const max = Math.max(...s.cohorts)
  const refugees = Object.entries(s.refugees).sort((a, b) => b[1] - a[1])
  const change = (now: number, then: number, d = 1) => (Math.abs(now - then) < 0.05 ? 'unchanged' : `${now > then ? '+' : ''}${(now - then).toFixed(d)} since the start`)
  return (
    <div className="hub-sys hub-economy">
      <div className="hub-row">
        <CountryPicker state={state} value={id} onChange={setEntityId} includeDead={false} />
        <span className="hub-muted">{s.estimated ? 'Starting figures estimated from income and population; none are published' : 'Starting figures from the CIA World Factbook'}</span>
      </div>
      <section className="hub-card">
        <div className="hub-tiles">
          {tile('Population', fmtCount(total), `${signed(e.population.growthRatePct, 2)} a year`)}
          {tile('Median age', medianAge(s).toFixed(1))}
          {tile('Children per woman', s.tfr.toFixed(2), '2.1 keeps a population stable')}
          {tile('Life expectancy', `${n.demo.lifeExpectancy.toFixed(1)}`, 'years')}
          {tile('Pensioners', `${(oldAgeRatio(s) * 100).toFixed(0)}`, 'per 100 of working age')}
          {tile('Retirement age', String(s.retirementAge))}
        </div>
      </section>
      <div className="hub-cols hub-cols-wide">
        <section className="hub-card">
          <div className="hub-card-title">Age and sex</div>
          <div className="hub-pyramid" role="img" aria-label={`Age pyramid: ${((popBetween(s, 0, 15) / total) * 100).toFixed(0)}% under 15, ${((popBetween(s, 65, 130) / total) * 100).toFixed(0)}% aged 65 and over`}>
            <div className="hub-pyramid-head"><span>Men</span><span /><span>Women</span></div>
            {Array.from({ length: AGE_GROUPS }, (_, k) => AGE_GROUPS - 1 - k).map((i) => (
              <div key={i} className="hub-pyramid-row" title={`${i * 5}${i === AGE_GROUPS - 1 ? ' and over' : `–${i * 5 + 4}`}: ${fmtCount(s.cohorts[i])} men, ${fmtCount(s.cohorts[i + AGE_GROUPS])} women`}>
                <div><i className="m" style={{ width: `${(s.cohorts[i] / max) * 100}%` }} /></div>
                <span>{i * 5}{i === AGE_GROUPS - 1 ? '+' : ''}</span>
                <div><i className="f" style={{ width: `${(s.cohorts[i + AGE_GROUPS] / max) * 100}%` }} /></div>
              </div>
            ))}
          </div>
          <div className="hub-muted">Under 15: {pct((popBetween(s, 0, 15) / total) * 100, 0)} · 15–64: {pct((popBetween(s, 15, 65) / total) * 100, 0)} · 65 and over: {pct((popBetween(s, 65, 130) / total) * 100, 0)}</div>
        </section>
        <section className="hub-card">
          <div className="hub-card-title">Births, deaths and migration (a year)</div>
          {pair('Births', fmtCount(s.births))}
          {pair('Deaths', fmtCount(s.deaths))}
          {pair('Immigrants', fmtCount(s.immigrants))}
          {pair('Emigrants', fmtCount(s.emigrants))}
          {pair('Immigration policy', `${s.immigrationPolicy}/100`, '0 is closed, 100 is open')}
          <div className="hub-card-title">Refugees living here</div>
          {refugees.length ? refugees.slice(0, 6).map(([o, v]) => pair(`From ${state.entities[o]?.name ?? o}`, fmtCount(v))) : <div className="hub-muted">None from wars since the start.</div>}
          {id === state.playerEntityId && <div className="hub-muted hub-hint">Orders: “raise family spending by 0.5% of GDP”, “raise the retirement age to 67”, “open the borders to immigrants”, “restrict immigration”.</div>}
        </section>
        <section className="hub-card">
          <div className="hub-card-title">Living conditions</div>
          {pair('In poverty', `${pct(s.povertyPct)} · ${change(s.povertyPct, s.poverty0)}`, 'By each country’s own poverty line, so levels are not comparable between countries')}
          {pair('Inequality (Gini)', `${s.gini.toFixed(1)} · ${change(s.gini, s.gini0)}`)}
          {pair('Crime', `${s.crime.toFixed(0)}/100 · ${change(s.crime, n.bonuses.crime0 ?? s.crime)}`, 'A simulation index, not a police statistic')}
          {pair('Quality of schooling', `${s.educationQuality.toFixed(0)}/100 · ${change(s.educationQuality, s.education0)}`)}
          {pair('Adults who can read', pct(s.literacyPct))}
          {pair('Access to healthcare', `${s.healthAccess.toFixed(0)}/100 · ${change(s.healthAccess, s.health0)}`)}
          {pair('Doctors per 1,000', s.physiciansPer1000.toFixed(1))}
          {pair('Hospital beds per 1,000', s.bedsPer1000.toFixed(1))}
          {pair('Infant deaths per 1,000 births', s.infantMortality.toFixed(1))}
          {pair('House prices (start = 100)', (s.housePriceIndex * 100).toFixed(0), 'After inflation')}
          {pair('Homes missing', `${pct(s.housingShortagePct)} of households`)}
        </section>
      </div>
    </div>
  )
}

// ------------------------------------------------------------------ companies

type SortKey = 'marketCap' | 'revenue' | 'profit' | 'employees' | 'change'
const SORTS: { id: SortKey; label: string }[] = [
  { id: 'marketCap', label: 'Value' },
  { id: 'revenue', label: 'Revenue' },
  { id: 'profit', label: 'Profit' },
  { id: 'employees', label: 'Employees' },
  { id: 'change', label: '1 year' },
]
const PAGE = 50

export function CompaniesTab({ state, entityId, setEntityId }: TabProps) {
  const [q, setQ] = useState('')
  const [sector, setSector] = useState('')
  const [sort, setSort] = useState<SortKey>('marketCap')
  const [asc, setAsc] = useState(false)
  const [shown, setShown] = useState(PAGE)
  const [open, setOpen] = useState<string | null>(null)
  const all = state.sim?.companies
  const rows = useMemo(() => {
    const v = (c: Company) => (sort === 'change' ? yearChangePct(c.priceHistory) : c[sort])
    const text = q.trim().toLowerCase()
    return Object.values(all ?? {})
      .filter((c) => c.status === 'active' && (!entityId || c.countryId === entityId) && (!sector || c.sector === sector) && (!text || c.name.toLowerCase().includes(text) || c.ceo.toLowerCase().includes(text)))
      .sort((a, b) => (asc ? v(a) - v(b) : v(b) - v(a)))
  }, [all, entityId, sector, q, sort, asc])
  const markets = useMemo(
    () =>
      Object.values(state.entities)
        .filter((e) => isAlive(e) && (state.sim?.nations[e.id]?.stockIndex?.length ?? 0) > 0)
        .map((e) => ({ e, h: state.sim!.nations[e.id].stockIndex!, list: companiesOf(state, e.id) }))
        .filter((m) => m.list.length)
        .map((m) => ({ ...m, cap: m.list.reduce((a, c) => a + c.marketCap, 0) }))
        .sort((a, b) => b.cap - a.cap),
    [state],
  )
  if (!all) return NO_DATA
  const current = entityId ? markets.find((m) => m.e.id === entityId) : null
  const click = (id: SortKey) => {
    if (id === sort) setAsc(!asc)
    else {
      setSort(id)
      setAsc(false)
    }
  }
  return (
    <div className="hub-sys hub-economy">
      <div className="hub-filters">
        <CountryPicker state={state} value={entityId} onChange={setEntityId} allLabel="Whole world" includeDead={false} />
        <select value={sector} onChange={(ev) => setSector(ev.target.value)} aria-label="Industry">
          <option value="">All industries</option>
          {SECTORS.map((s) => <option key={s} value={s}>{SECTOR_INFO[s].label}</option>)}
        </select>
        <input className="hub-search" placeholder="Search companies…" value={q} onChange={(ev) => { setQ(ev.target.value); setShown(PAGE) }} />
        <span className="hub-count">{rows.length} companies</span>
      </div>
      <div className="hub-muted hub-hint">All companies are fictional. Their sales come from what each country’s industries produce in the simulation.</div>
      {current && current.h.length > 2 && (
        <section className="hub-card">
          <LineChart title={`${exchangeName(current.e)} (start = 100)`} series={[{ id: 'idx', label: current.e.name, points: monthly(state.turn, current.h) }]} formatX={formatShortGameDate} formatY={(y) => y.toFixed(0)} zeroBased={false} />
        </section>
      )}
      <section className="hub-card hub-table-wrap">
        <table className="hub-table">
          <thead>
            <tr>
              <th>Company</th>
              <th>Industry</th>
              {SORTS.map((s) => (
                <th key={s.id} className="num" aria-sort={sort === s.id ? (asc ? 'ascending' : 'descending') : 'none'}>
                  <button className="hub-link" onClick={() => click(s.id)}>{s.label}{sort === s.id ? (asc ? ' ▲' : ' ▼') : ''}</button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, shown).flatMap((c) => {
              const ch = yearChangePct(c.priceHistory)
              const row = (
                <tr key={c.id} className={`hub-click${c.countryId === state.playerEntityId ? ' is-player' : ''}`} onClick={() => setOpen(open === c.id ? null : c.id)}>
                  <td><button className="hub-link" aria-expanded={open === c.id}><span className={`fi fi-${state.entities[c.countryId]?.flagCode}`} /> {c.name}</button></td>
                  <td>{SECTOR_INFO[c.sector].label}</td>
                  <td className="num">{fmtUsd(c.marketCap)}</td>
                  <td className="num">{fmtUsd(c.revenue)}</td>
                  <td className={c.profit < 0 ? 'num down' : 'num'}>{fmtUsd(c.profit)}</td>
                  <td className="num">{fmtCount(c.employees)}</td>
                  <td className={tone(ch)}>{signed(ch, 0)}</td>
                </tr>
              )
              return open === c.id ? [row, <tr key={`${c.id}-d`}><td colSpan={7}><CompanyDetail state={state} c={c} /></td></tr>] : [row]
            })}
          </tbody>
        </table>
        {rows.length > shown && <button className="hub-btn" onClick={() => setShown(shown + PAGE)}>Show more</button>}
        {!rows.length && <div className="hub-muted">No company matches. Countries with a GDP under about $8 billion have none large enough to follow.</div>}
      </section>
      {!entityId && (
        <section className="hub-card hub-table-wrap">
          <div className="hub-card-title">Stock exchanges</div>
          <table className="hub-table">
            <thead><tr><th>Exchange</th><th className="num">Index</th><th className="num">1 year</th><th className="num">Companies</th><th className="num">Total value</th></tr></thead>
            <tbody>
              {markets.slice(0, 25).map((m) => {
                const ch = yearChangePct(m.h)
                return (
                  <tr key={m.e.id} className={`hub-click${m.e.id === state.playerEntityId ? ' is-player' : ''}`} onClick={() => setEntityId(m.e.id)}>
                    <td><span className={`fi fi-${m.e.flagCode}`} /> {exchangeName(m.e)}</td>
                    <td className="num">{m.h[m.h.length - 1].toFixed(0)}</td>
                    <td className={tone(ch)}>{signed(ch, 0)}</td>
                    <td className="num">{m.list.length}</td>
                    <td className="num">{fmtUsd(m.cap)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </section>
      )}
    </div>
  )
}

function CompanyDetail({ state, c }: { state: WorldState; c: Company }) {
  const order = useOrder()
  const mine = c.countryId === state.playerEntityId
  const owner = c.ownerId ? state.sim?.companies?.[c.ownerId] : null
  return (
    <div className="hub-cols">
      <div>
        {pair('Sales', fmtUsd(c.revenue))}
        {pair('− Materials and services', fmtUsd(c.inputs))}
        {pair('− Wages', fmtUsd(c.wages))}
        {pair('− Interest', fmtUsd(c.interest))}
        {pair('− Tax', fmtUsd(c.tax))}
        {pair('= Profit', fmtUsd(c.profit))}
      </div>
      <div>
        {pair('Chief executive', c.ceo)}
        {pair('Founded', String(c.foundedYear))}
        {pair('Share of the national market', pct(c.share * 100))}
        {pair('Competitiveness', `${c.quality.toFixed(0)}/100`)}
        {pair('Assets less debt', fmtUsd(equityOf(c)))}
        {pair('Debt', fmtUsd(c.debt))}
        {pair('Owners', owner ? `${owner.name} (${state.entities[owner.countryId]?.name})` : `${c.stateShare > 0 ? `state ${Math.round(c.stateShare * 100)}%, ` : ''}foreign ${Math.round(c.foreignShare * 100)}%`)}
      </div>
      <div>
        {[...c.log].reverse().slice(0, 5).map((l, i) => <div key={i} className="hub-muted">{formatShortGameDate(l.turn)}: {l.text}</div>)}
        {mine && (
          <div className="hub-row">
            {c.stateShare < 1 && <button className="hub-btn" onClick={() => order(`nationalize ${c.name}`)}>Nationalize</button>}
            {c.stateShare > 0 && <button className="hub-btn" onClick={() => order(`privatize ${c.name}`)}>Sell the state’s shares</button>}
            {(c.profit < 0 || c.lossMonths > 0) && <button className="hub-btn primary" onClick={() => order(`bail out ${c.name}`)}>Bail out</button>}
          </div>
        )}
      </div>
    </div>
  )
}
