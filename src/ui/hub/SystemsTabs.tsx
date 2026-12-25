import { useState } from 'react'
import { useGameStore } from '@/state/gameStore'
import { formatShortGameDate } from '@/simulation/gameDate'
import { SECTOR_INFO } from '@/simulation/sim/companies'
import { strikeName } from '@/simulation/sim/labor'
import { MEASURES, activeEpidemic } from '@/simulation/sim/epidemics'
import { fossilShare } from '@/simulation/sim/climate'
import { appeal } from '@/simulation/sim/investment'
import { LOAN_AREAS, loanRefusal, rescueRefusal } from '@/simulation/sim/lending'
import { askText } from '@/simulation/sim/lobbying'
import { movementsIn, regionalGovernment } from '@/simulation/sim/regions'
import { isKnownRegion } from '@/simulation/sim/regionShares'
import { languagesOf, religionsOf } from '@/simulation/sim/culture'
import type { Sector, WorldState } from '@/domain/schemas'
import { CountryChip, CountryPicker } from './common'
import { LineChart } from './LineChart'
import { NO_DATA, monthly, pair, pct, signed, tile, useOrder, type TabProps } from './kit'
import { fmtCount, fmtUsd } from './format'

const sectorName = (s: string | null) => (s ? (SECTOR_INFO[s as Sector]?.label ?? s) : 'All industries')
/** An order button: says what it does, sends plain language. */
function Order({ text, children }: { text: string; children: string }) {
  const order = useOrder()
  return <button className="hub-btn" title={`Order: "${text}"`} onClick={() => order(text)}>{children}</button>
}
const Meter = ({ label, value, text }: { label: string; value: number; text?: string }) => (
  <div className="hub-budget-line">
    <div className="hub-pair"><span>{label}</span><span>{text ?? `${Math.round(value)} / 100`}</span></div>
    <div className="hub-bar"><div style={{ width: `${Math.max(0, Math.min(100, value))}%` }} /></div>
  </div>
)
const Head = ({ state, id, setEntityId, note }: { state: WorldState; id: string; setEntityId: (id: string | null) => void; note: string }) => (
  <div className="hub-row">
    <CountryPicker state={state} value={id} onChange={setEntityId} includeDead={false} />
    <span className="hub-muted">{note}</span>
  </div>
)

// -------------------------------------------------------- work and industry

export function WorkTab({ state, entityId, setEntityId }: TabProps) {
  const id = entityId ?? state.playerEntityId
  const e = state.entities[id]
  const n = state.sim?.nations[id]
  const l = n?.labor
  if (!e || !n || !l) return NO_DATA
  const me = id === state.playerEntityId
  const firm = (x: string) => state.sim?.companies?.[x]?.name ?? 'A former company'
  return (
    <div className="hub-sys hub-economy">
      <Head state={state} id={id} setEntityId={setEntityId} note="Pay follows prices, output per worker and how scarce workers are" />
      <section className="hub-card">
        <div className="hub-tiles">
          {tile('Real wages', `${(l.realWage * 100).toFixed(0)}`, 'start = 100')}
          {tile('Pay rises', `${pct(l.wageGrowthPct)}`, `inflation ${pct(e.economy.inflationPct)}`)}
          {tile('Output per worker', `${(l.productivity * 100).toFixed(0)}`, 'start = 100')}
          {tile('Minimum wage', l.minWagePct ? pct(l.minWagePct, 0) : 'None', l.minWagePct ? 'of the median wage' : undefined)}
          {tile('Working week', `${l.workWeek} h`)}
          {tile('In a union', pct(l.unionPct, 0), 'of workers')}
        </div>
      </section>
      <div className="hub-cols hub-cols-wide">
        <section className="hub-card">
          <div className="hub-card-title">Workers</div>
          <Meter label="Anger at work" value={l.anger} />
          <Meter label="Protection by law" value={l.protection} />
          {l.strike ? (
            <div className="hub-alert">
              <strong>{strikeName(l.strike)}</strong> since {formatShortGameDate(l.strike.startTurn)}: {fmtCount(l.strike.workers)} workers ask for {pct(l.strike.demandPct)} more pay.
              {me && <div className="hub-row"><Order text="meet the strikers' demands">Meet the demands</Order><Order text="break the strike">Send in the police</Order></div>}
            </div>
          ) : <div className="hub-muted">No large strike now. {l.strikesTotal} since the start.</div>}
          {me && (
            <div className="hub-row">
              <Order text={`set the minimum wage to ${Math.min(90, Math.round((l.minWagePct || 40) + 5))}% of the median wage`}>{l.minWagePct ? 'Raise minimum wage' : 'Introduce minimum wage'}</Order>
              <Order text="strengthen worker protection">More protection</Order>
              <Order text="loosen labor laws">Looser rules</Order>
            </div>
          )}
        </section>
        <section className="hub-card">
          {l.history.length > 2 ? <LineChart title="Real wages (start = 100)" series={[{ id: 'w', label: e.name, points: monthly(state.turn, l.history.map((x) => x * 100)) }]} formatX={formatShortGameDate} formatY={(y) => y.toFixed(1)} zeroBased={false} /> : <div className="hub-muted">The wage chart starts after three months.</div>}
        </section>
        <section className="hub-card">
          <div className="hub-card-title">Industrial clusters</div>
          {n.clusters?.length ? n.clusters.map((c) => <Meter key={c.sector + c.regionId} label={`${sectorName(c.sector)} in ${state.regions[c.regionId]?.name ?? 'a lost region'}`} value={c.strength} />) : <div className="hub-muted">None yet. They grow where a strong industry stays for years.</div>}
          <div className="hub-card-title">Special economic zones</div>
          {n.zones?.length ? n.zones.map((z) => pair(`${z.name} · ${sectorName(z.sector)}`, `${fmtUsd(z.investedUsd)}, ${fmtCount(z.jobs)} jobs`)) : <div className="hub-muted">None.</div>}
          {me && <div className="hub-muted hub-hint">Order: “create a special economic zone in (one of your regions)”.</div>}
        </section>
        <section className="hub-card">
          <div className="hub-card-title">Companies and the government</div>
          {(n.lobby ?? []).map((r) => (
            <div key={r.id} className="hub-objective">
              <strong>{firm(r.companyId)}</strong> asks for {askText(r)}. <span className="hub-muted">Until {formatShortGameDate(r.untilTurn)}</span>
              {me && <div className="hub-row"><Order text={`accept the request of ${firm(r.companyId)}`}>Agree</Order><Order text={`reject the request of ${firm(r.companyId)}`}>Refuse</Order></div>}
            </div>
          ))}
          {(n.scandals ?? []).map((r) => (
            <div key={r.id} className="hub-objective">
              Scandal: <strong>{firm(r.companyId)}</strong> is accused of {r.what}.
              {me && <div className="hub-row"><Order text={`investigate ${firm(r.companyId)}`}>Investigate</Order><Order text={`cover up the scandal at ${firm(r.companyId)}`}>Cover it up</Order></div>}
            </div>
          ))}
          {!n.lobby?.length && !n.scandals?.length && <div className="hub-muted">No requests and no scandals now.</div>}
        </section>
      </div>
    </div>
  )
}

// ------------------------------------------------------ climate and health

export function ClimateTab({ state, entityId, setEntityId }: TabProps) {
  const id = entityId ?? state.playerEntityId
  const e = state.entities[id]
  const n = state.sim?.nations[id]
  const c = n?.climate
  const w = state.sim?.climate
  if (!e || !n || !c || !w) return NO_DATA
  const me = id === state.playerEntityId
  const x = activeEpidemic(state)
  const mine = x && n.epidemic?.id === x.id ? n.epidemic : null
  const past = (state.sim?.epidemics ?? []).filter((y) => y.endTurn != null).slice(-5).reverse()
  const top = Object.entries(state.sim!.nations).filter(([k, y]) => y.climate && state.entities[k]).sort((a, b) => b[1].climate!.co2Mt - a[1].climate!.co2Mt).slice(0, 8)
  return (
    <div className="hub-sys hub-economy">
      <Head state={state} id={id} setEntityId={setEntityId} note={`The world is ${w.tempC.toFixed(2)}°C warmer than before industry`} />
      <section className="hub-card">
        <div className="hub-tiles">
          {tile('CO2', `${fmtCount(c.co2Mt * 1e6)} t`, `a year, ${((c.co2Mt / Math.max(0.001, c.co20) - 1) * 100).toFixed(0)}% since the start`)}
          {tile('Per person', `${((c.co2Mt * 1e6) / Math.max(1, e.population.total)).toFixed(1)} t`)}
          {tile('Power from fossil fuel', pct(fossilShare(n) * 100, 0))}
          {tile('Carbon price', c.carbonPrice ? `$${c.carbonPrice.toFixed(0)}` : 'None', c.carbonPrice ? 'per tonne' : undefined)}
          {tile('Fine dust in the air', `${c.pm25.toFixed(0)} µg/m³`, '5 or less is healthy')}
          {tile('Renewable water used', pct(c.waterStress, 0), c.waterStress > 80 ? 'very high stress' : c.waterStress > 40 ? 'high stress' : 'enough water')}
        </div>
      </section>
      <div className="hub-cols hub-cols-wide">
        <section className="hub-card">
          <div className="hub-card-title">Ready for a warmer world</div>
          <Meter label="Protection against floods, heat and drought" value={c.adaptation} />
          {pair('Growth lost to warming', signed(n.bonuses.climateGrowth ?? 0, 2), 'Percentage points a year')}
          {pair('Net zero', c.netZeroYear ? `promised for ${c.netZeroYear}` : 'no promise')}
          {pair('Extra spending: protection, water, clean power', c.spend.map((v) => pct(v, 2)).join(' · '), '% of GDP a year')}
          {c.droughtUntil != null && <div className="hub-alert">Drought until about {formatShortGameDate(c.droughtUntil)}: harvests are down.</div>}
          {me && (
            <div className="hub-row">
              <Order text={`set a carbon price of $${Math.round(c.carbonPrice + 20)} per tonne`}>{c.carbonPrice ? 'Raise carbon price by $20' : 'Carbon price of $20'}</Order>
              <Order text={`spend ${(c.spend[2] + 0.2).toFixed(1)}% of gdp on clean energy`}>More clean power</Order>
              <Order text={`spend ${(c.spend[0] + 0.2).toFixed(1)}% of gdp on climate adaptation`}>More protection</Order>
              <Order text={`spend ${(c.spend[1] + 0.2).toFixed(1)}% of gdp on water supply`}>More water works</Order>
            </div>
          )}
        </section>
        <section className="hub-card">
          <div className="hub-card-title">Epidemic</div>
          {x ? (
            <>
              <div><strong>{x.name}</strong>{x.declaredPandemic ? ' · pandemic' : ''}, first seen in {state.entities[x.originId]?.name} ({formatShortGameDate(x.startTurn)})</div>
              {pair('Deaths worldwide', fmtCount(x.deaths))}
              {pair('Vaccine', x.vaccine >= 1 ? 'available' : `${Math.round(x.vaccine * 100)}% developed`)}
              {mine ? (
                <>
                  {pair(`Infected now in ${e.name}`, fmtCount(mine.infected * e.population.total))}
                  {pair('Deaths here', fmtCount(mine.deaths))}
                  {pair('Vaccinated', pct(mine.vaccinated * 100, 0))}
                  {pair('Measures', MEASURES[mine.measures])}
                </>
              ) : <div className="hub-muted">No cases in {e.name}.</div>}
              {me && mine && (
                <div className="hub-row">
                  <Order text="lift all restrictions">Lift all</Order><Order text="start mass testing">Testing</Order><Order text="close schools and shops">Closures</Order><Order text="impose a lockdown">Lockdown</Order>
                </div>
              )}
            </>
          ) : <div className="hub-muted">No epidemic now.</div>}
          {past.map((y) => pair(`${y.name} (${state.entities[y.originId]?.name})`, `${fmtCount(y.deaths)} deaths`))}
        </section>
        <section className="hub-card">
          {w.history.length > 2 ? <LineChart title="Warming since pre-industrial times (°C)" series={[{ id: 't', label: 'World', points: w.history.map(([y, t]) => ({ x: y, y: t })) }]} formatX={(y) => String(y)} formatY={(y) => y.toFixed(2)} zeroBased={false} /> : <div className="hub-muted">The temperature chart starts after three years.</div>}
          {pair('World emissions', `${(w.emissionsMt / 1000).toFixed(1)} billion tonnes a year`)}
          {pair('CO2 in the air', `${w.co2Ppm.toFixed(0)} parts per million`)}
        </section>
        <section className="hub-card">
          <div className="hub-card-title">Largest emitters</div>
          {top.map(([k, y]) => (
            <div key={k} className="hub-budget-line">
              <div className="hub-pair"><span><CountryChip state={state} id={k} /></span><span>{fmtCount(y.climate!.co2Mt * 1e6)} t</span></div>
              <div className="hub-bar"><div style={{ width: `${(y.climate!.co2Mt / top[0][1].climate!.co2Mt) * 100}%` }} /></div>
            </div>
          ))}
        </section>
      </div>
    </div>
  )
}

// ------------------------------------------------------ investment and loans

export function InvestmentTab({ state, entityId, setEntityId }: TabProps) {
  const id = entityId ?? state.playerEntityId
  const e = state.entities[id]
  const n = state.sim?.nations[id]
  const v = n?.investment
  if (!e || !n || !v) return NO_DATA
  const me = id === state.playerEntityId
  const gdp = Math.max(1, e.economy.gdpUsd)
  const share = (x: number) => `${fmtUsd(x)} · ${pct((x / gdp) * 100)} of GDP`
  const r = n.rescue
  const running = r?.status === 'active' || r?.status === 'suspended'
  const imfNo = rescueRefusal(state, e, n, state.turn)
  const bankNo = loanRefusal(state, e, n)
  return (
    <div className="hub-sys hub-economy">
      <Head state={state} id={id} setEntityId={setEntityId} note="Money that crosses borders: factories, shares, rescue loans and savings" />
      <section className="hub-card">
        <div className="hub-tiles">
          {tile('Invested from abroad', fmtUsd(v.inFlow), 'new, a year')}
          {tile('Invested abroad', fmtUsd(v.outFlow), 'new, a year')}
          {tile('Appeal to investors', `${appeal(e, n).toFixed(2)}`, '1 is typical, higher is better')}
          {tile('Openness by law', `${Math.round(v.openness)} / 100`)}
          {tile('Shares and bonds', fmtUsd(v.hotFlow), v.hotFlow < 0 ? 'leaving, a year' : 'arriving, a year')}
          {tile('Capital controls', v.controls ? 'In force' : 'None')}
        </div>
      </section>
      <div className="hub-cols hub-cols-wide">
        <section className="hub-card">
          <div className="hub-card-title">Factories and firms</div>
          {pair('Foreign-owned here', share(v.inStock))}
          {pair('Owned abroad', share(v.outStock))}
          <div className="hub-subtitle">Largest investors</div>
          {v.from.length ? v.from.slice(0, 5).map(([k, usd]) => pair(state.entities[k]?.name ?? k, `${fmtUsd(usd)} a year`)) : <div className="hub-muted">Known after the first month.</div>}
          <div className="hub-subtitle">Where its own firms invest</div>
          {v.to.slice(0, 5).map(([k, usd]) => pair(state.entities[k]?.name ?? k, `${fmtUsd(usd)} a year`))}
          {me && <div className="hub-row"><Order text="open the country to foreign investors">Welcome investors</Order><Order text="restrict foreign investment">Restrict them</Order><Order text={v.controls ? 'lift capital controls' : 'impose capital controls'}>{v.controls ? 'Lift capital controls' : 'Capital controls'}</Order></div>}
        </section>
        <section className="hub-card">
          <div className="hub-card-title">International Monetary Fund</div>
          {r ? (
            <>
              {pair('Programme', `${r.status}, ${formatShortGameDate(r.startTurn)} to ${formatShortGameDate(r.endTurn)}`)}
              {pair('Paid out', `${fmtUsd(r.paidUsd)} of ${fmtUsd(r.totalUsd)}`)}
              {running && pair('Budget balance promised', `${signed(r.targetPct)} of GDP by ${formatShortGameDate(r.nextReview)}`)}
              {pair('Promises missed', String(r.missed))}
            </>
          ) : <div className="hub-muted">No programme so far.</div>}
          {me && (running ? <div className="hub-row"><Order text="end the IMF programme">Leave the programme</Order></div> : imfNo ? <div className="hub-muted hub-hint">{imfNo}</div> : <div className="hub-row"><Order text="ask the IMF for a rescue loan">Ask for a rescue loan</Order></div>)}
          <div className="hub-card-title">World Bank</div>
          {n.devLoans?.length ? n.devLoans.map((d) => pair(`For ${LOAN_AREAS[d.area]}`, `${fmtUsd(d.usd)}, until ${formatShortGameDate(d.endTurn)}`)) : <div className="hub-muted">No loans.</div>}
          {me && (bankNo ? <div className="hub-muted hub-hint">{bankNo}</div> : <div className="hub-row"><Order text="ask the World Bank for a loan for education">For schools</Order><Order text="ask the World Bank for a loan for health">For clinics</Order><Order text="ask the World Bank for a loan for roads">For roads</Order></div>)}
        </section>
        <section className="hub-card">
          <div className="hub-card-title">National wealth fund</div>
          {n.fund ? (
            <>
              <strong>{n.fund.name}</strong>
              {pair('Value', share(n.fund.usd))}
              {pair('Return', `${signed(n.fund.returnPct)} a year`)}
              {pair('In shares', pct(n.fund.stockPct, 0))}
              {n.fund.history.length > 2 && <LineChart title="Value of the fund" series={[{ id: 'f', label: 'Fund', points: monthly(state.turn, n.fund.history) }]} formatX={formatShortGameDate} formatY={fmtUsd} height={140} zeroBased={false} />}
            </>
          ) : <div className="hub-muted">None. A fund invests savings abroad and pays income to the budget.</div>}
          {me && <div className="hub-row"><Order text={`put $${Math.max(0.1, (gdp * 0.005) / 1e9).toFixed(1)} billion into the national wealth fund`}>{n.fund ? 'Add 0.5% of GDP' : 'Start one with 0.5% of GDP'}</Order>{n.fund && <Order text={`withdraw $${Math.max(0.1, (n.fund.usd * 0.1) / 1e9).toFixed(1)} billion from the national wealth fund`}>Take out 10%</Order>}</div>}
        </section>
        <section className="hub-card">
          <div className="hub-card-title">Development bank</div>
          {n.devBank ? (
            <>
              {pair('Capital', fmtUsd(n.devBank.capitalUsd))}
              {pair('Loans to companies', fmtUsd(n.devBank.loansUsd))}
              {pair('Bad loans', pct(n.devBank.badPct))}
              {pair('Lends to', sectorName(n.devBank.sector))}
            </>
          ) : <div className="hub-muted">None. A state bank lends where private banks do not, and some of it is lost.</div>}
          {me && !n.devBank && <div className="hub-row"><Order text={`create a national development bank with $${Math.max(0.1, (gdp * 0.005) / 1e9).toFixed(1)} billion`}>Found one with 0.5% of GDP</Order></div>}
        </section>
      </div>
    </div>
  )
}

// ------------------------------------------------------ regions and culture

export function RegionsTab({ state, entityId, setEntityId }: TabProps) {
  const [sort, setSort] = useState<'pop' | 'unrest' | 'roads'>('pop')
  const [limit, setLimit] = useState(25)
  const focusOn = useGameStore((s) => s.focusOn)
  const close = useGameStore((s) => s.closeHub)
  const id = entityId ?? state.playerEntityId
  const e = state.entities[id]
  const n = state.sim?.nations[id]
  const c = n?.culture
  if (!e || !n || !c) return NO_DATA
  const me = id === state.playerEntityId
  const all = e.territoryRegionIds.map((r) => state.regions[r]).filter(Boolean)
  const rows = [...all].sort((a, b) => (sort === 'pop' ? b.populationShare - a.populationShare : sort === 'unrest' ? b.unrest - a.unrest : a.infrastructureLevel - b.infrastructureLevel))
  const moves = movementsIn(state, id)
  const past = (state.sim?.movements ?? []).filter((m) => m.countryId === id && m.status === 'independent')
  const list = (x: [string, number | null][]) => x.slice(0, 7).map(([name, p]) => pair(name, p == null ? 'share unknown' : pct(p, p < 10 ? 1 : 0)))
  return (
    <div className="hub-sys hub-economy">
      <Head state={state} id={id} setEntityId={setEntityId} note={`${all.length} regions, ${moves.length} independence movement${moves.length === 1 ? '' : 's'}`} />
      <section className="hub-card">
        <div className="hub-tiles">
          {tile('Foreign visitors', `${c.visitorsM.toFixed(1)}M`, `a year, ${((c.visitorsM / Math.max(0.001, c.visitors0) - 1) * 100).toFixed(0)}% since the start`)}
          {tile('They spend', fmtUsd(c.tourismUsd), `${pct((c.tourismUsd / Math.max(1, e.economy.gdpUsd)) * 100)} of GDP`)}
          {tile('Cultural influence', `${Math.round(c.softPower)} / 100`, 'how admired abroad')}
          {tile('Feel left out', pct(c.excluded, 0), 'by language or religious law')}
        </div>
        {me && <div className="hub-row"><Order text={`promote tourism with ${(c.tourismPct + 0.1).toFixed(1)}% of gdp`}>Promote tourism</Order><Order text={`fund culture with ${(c.culturePct + 0.1).toFixed(1)}% of gdp`}>Fund culture</Order></div>}
      </section>
      {(moves.length > 0 || past.length > 0) && (
        <section className="hub-card">
          <div className="hub-card-title">Independence movements</div>
          <div className="hub-cols hub-cols-wide">
            {moves.map((m) => (
              <div key={m.id} className="hub-objective">
                <div className="hub-pair"><span><strong>{m.name}</strong></span><span>{m.armed ? 'armed' : 'peaceful'}</span></div>
                <Meter label="Want independence" value={m.support} text={pct(m.support, 0)} />
                <Meter label="Self-rule" value={m.autonomy} />
                {m.referendumTurn != null ? <div className="hub-alert">Referendum on {formatShortGameDate(m.referendumTurn)}</div> : m.demandTurn != null ? <div className="hub-alert">Demands a referendum</div> : null}
                {m.lastReferendum && <div className="hub-muted">Last vote ({formatShortGameDate(m.lastReferendum.turn)}): {pct(m.lastReferendum.yesPct)} to leave</div>}
                {me && <div className="hub-row"><Order text={`grant autonomy to ${m.name}`}>More self-rule</Order><Order text={`invest in ${m.name}`}>Invest</Order>{m.referendumTurn == null && <Order text={`hold a referendum in ${m.name}`}>Referendum</Order>}<Order text={`crack down on separatists in ${m.name}`}>Crack down</Order></div>}
              </div>
            ))}
          </div>
          {past.map((m) => <div key={m.id} className="hub-muted">{m.name} became independent{m.lastReferendum ? ` with ${pct(m.lastReferendum.yesPct)} of the vote (${formatShortGameDate(m.lastReferendum.turn)})` : ''}.</div>)}
        </section>
      )}
      <section className="hub-card">
        <div className="hub-row">
          <span className="hub-card-title">Regions</span>
          <label className="hub-muted">Sort by <select value={sort} onChange={(ev) => setSort(ev.target.value as typeof sort)}><option value="pop">population</option><option value="unrest">most unrest</option><option value="roads">poorest roads and services</option></select></label>
        </div>
        <div className="hub-table-wrap">
          <table className="hub-table">
            <thead><tr><th>Region</th><th className="num">People</th><th className="num">Income vs average</th><th className="num">Unrest</th><th className="num">Roads and services</th><th>Regional government</th><th className="num">Its approval</th></tr></thead>
            <tbody>
              {rows.slice(0, limit).map((r) => {
                const g = regionalGovernment(state, r)
                return (
                  <tr key={r.id}>
                    <td><button className="hub-link" onClick={() => { close(); focusOn({ entityId: id, regionId: r.id }) }}>{r.name}</button>{r.isCapitalRegion ? ' · capital' : ''}{r.countryId !== id ? ' · occupied' : ''}</td>
                    <td className="num">{fmtCount(r.populationShare * e.population.total)}</td>
                    <td className="num">{r.populationShare > 0 ? `${Math.round((r.gdpShare / r.populationShare) * 100)}%` : '—'}</td>
                    <td className="num">{Math.round(r.unrest)}</td>
                    <td className="num">{Math.round(r.infrastructureLevel)}</td>
                    <td>{g ? `${g.party} (${g.leaning})${g.opposition ? ' · opposition' : ''}` : 'Appointed by the government'}</td>
                    <td className="num">{g ? `${g.approval}%` : '—'}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        {rows.length > limit && <button className="hub-more hub-btn" onClick={() => setLimit(limit + 50)}>Show more ({rows.length - limit})</button>}
        <div className="hub-muted hub-hint">Regional governments are estimated from the parties in parliament and the mood of each region. {rows.some((r) => !isKnownRegion(r.countryId, r.name)) ? 'The population and income of some regions here are estimates too.' : ''}</div>
      </section>
      <div className="hub-cols hub-cols-wide">
        <section className="hub-card">
          <div className="hub-card-title">Languages</div>
          {list(languagesOf(id))}
          {pair('Official', c.official.join(', ') || 'none')}
          {me && <div className="hub-muted hub-hint">Order: “make (language) an official language”.</div>}
        </section>
        <section className="hub-card">
          <div className="hub-card-title">Religions</div>
          {list(religionsOf(id))}
          {pair('State religion', c.stateReligion ?? 'none')}
          <Meter label="Separation of religion and state" value={c.secular} />
          {me && c.secular < 90 && <div className="hub-row"><Order text="separate religion and state">Separate them further</Order></div>}
        </section>
      </div>
    </div>
  )
}
