import type { ProjectType, WorldState } from '@/domain/schemas'
import { CITY_BY_ID, CITIES, cityPop, controllerOf, kmBetween } from '@/simulation/sim/cities'
import { nationalIndustries } from '@/simulation/sim/development'
import { PROJECTS } from '@/simulation/modules/projects'
import { TICKS_PER_YEAR, formatShortGameDate, turnToDate } from '@/simulation/gameDate'
import { useGameStore } from '@/state/gameStore'
import { LineChart } from '../hub/LineChart'

const usd = (v: number) => (v >= 1e12 ? `$${(v / 1e12).toFixed(2)}T` : v >= 1e9 ? `$${(v / 1e9).toFixed(1)}B` : `$${Math.round(v / 1e6).toLocaleString()}M`)
const people = (v: number) => (v >= 1e6 ? `${(v / 1e6).toFixed(2)} million` : `${Math.round(v).toLocaleString()}`)

/** What the player can build in a city, and the order that asks for it. */
const INVEST: { type: ProjectType; label: string; order: (city: string) => string }[] = [
  { type: 'residential_district', label: 'Residential district', order: (c) => `build a residential district in ${c}` },
  { type: 'commercial_district', label: 'Commercial district', order: (c) => `build a commercial district in ${c}` },
  { type: 'industrial_district', label: 'Industrial district', order: (c) => `build an industrial district in ${c}` },
  { type: 'financial_district', label: 'Financial district', order: (c) => `build a financial district in ${c}` },
  { type: 'tech_park', label: 'Technology park', order: (c) => `build a technology park in ${c}` },
  { type: 'university_district', label: 'University district', order: (c) => `build a university district in ${c}` },
  { type: 'logistics_district', label: 'Logistics hub', order: (c) => `build a logistics district in ${c}` },
  { type: 'tourism_district', label: 'Tourism district', order: (c) => `build a tourism district in ${c}` },
  { type: 'government_district', label: 'Government district', order: (c) => `build a government district in ${c}` },
  { type: 'metro', label: '20 km of metro', order: (c) => `build 20 km of metro in ${c}` },
]
const DISTRICT_NAME: Record<string, string> = Object.fromEntries(INVEST.map((i) => [i.type, i.label]))

function Bar({ label, value }: { label: string; value: number }) {
  return (
    <div className="city-bar" title={`${label}: ${Math.round(value)} of 100`}>
      <span>{label}</span>
      <div><i style={{ width: `${Math.max(2, Math.min(100, value))}%` }} /></div>
      <b>{Math.round(value)}</b>
    </div>
  )
}

/** A city's page: its people, work, homes and services, what is built
 *  there and what the player can build. */
export function CityPanel({ state, cityId }: { state: WorldState; cityId: string }) {
  const close = () => useGameStore.getState().openCity(null)
  const submit = useGameStore((s) => s.submitCommand)
  const busy = useGameStore((s) => s.busy)
  const c = CITY_BY_ID.get(cityId)
  const owner = c ? controllerOf(state, c) : null
  const e = owner ? state.entities[owner] : null
  const x = state.sim?.cities?.[cityId] ?? null
  const mine = owner === state.playerEntityId
  const industries = owner ? nationalIndustries(state, owner).slice(0, 4) : []
  if (!c || !e) return null
  const pop = cityPop(state, c)
  const projects = Object.values(state.entities).flatMap((o) => (o.projects ?? []).filter((p) => p.status === 'in_progress' && (p.cityId === cityId || p.toCityId === cityId)))
  const links = (state.sim?.cityLinks ?? []).filter((l) => l.a === cityId || l.b === cityId)
  const news = state.news.filter((n) => n.headline.includes(c.name) || n.body?.includes(` ${c.name}`)).slice(-6).reverse()
  // A line to the largest city of the country not yet joined to this one.
  const linked = new Set([...links.flatMap((l) => [l.a, l.b]), ...projects.flatMap((p) => [p.cityId, p.toCityId])])
  const partner = CITIES.filter((o) => o.id !== cityId && !linked.has(o.id) && controllerOf(state, o) === owner && kmBetween(c, o) > 60 && kmBetween(c, o) < 900).sort((a, b) => b.pop0 - a.pop0)[0]
  const treasury = e.economy.treasuryUsd
  const year = (t: number) => turnToDate(t).getUTCFullYear()
  const order = (text: string) => { close(); void submit(text) }
  const industriesHere = [
    c.port && 'Port and shipping', c.capital && 'Government and public services',
    ...Object.entries(x?.districts ?? {}).filter(([t, q]) => q > 0 && DISTRICT_NAME[t]).map(([t, q]) => `${DISTRICT_NAME[t]}${q > 1 && t !== 'metro' ? ` ×${q}` : t === 'metro' ? ` (${q} km)` : ''}`),
  ].filter(Boolean) as string[]

  return (
    <aside className="city-panel" aria-label={`The city of ${c.name}`}>
      <div className="city-head">
        <span className={`fi fi-${e.flagCode}`} />
        <div>
          <h3>{c.name}</h3>
          <div className="city-sub">{e.name}{c.regionId && state.regions[c.regionId] ? ` · ${state.regions[c.regionId].name}` : ''}{c.capital ? ' · capital' : ''}{c.port ? ' · port' : ''}{c.countryId !== owner ? ` · held by ${e.name}` : ''}</div>
        </div>
        <button onClick={close} aria-label="Close the city page">✕</button>
      </div>
      <dl className="city-figures">
        <div><dt>People</dt><dd>{people(pop)}</dd></div>
        {x && <div><dt>Growth</dt><dd>{x.growth >= 0 ? '+' : ''}{x.growth.toFixed(1)}% a year</dd></div>}
        {x && <div><dt>Economy</dt><dd>{usd(x.gdp)}</dd></div>}
        {x && <div><dt>Income a person</dt><dd>${x.income.toLocaleString()}</dd></div>}
        {x && <div><dt>Out of work</dt><dd>{x.unemp.toFixed(1)}%</dd></div>}
        {x && <div><dt>Built-up area</dt><dd>{Math.round(x.area).toLocaleString()} km² · {Math.round(pop / Math.max(1, x.area)).toLocaleString()} a km²</dd></div>}
        {x && <div><dt>Short of homes</dt><dd>{x.shortage.toFixed(1)}% of households</dd></div>}
        {x && <div><dt>Rents</dt><dd>{x.rent >= 1 ? '+' : ''}{Math.round((x.rent - 1) * 100)}% on the start</dd></div>}
        {x && <div><dt>Sleeping rough</dt><dd>{x.homeless.toLocaleString()}</dd></div>}
        {!x && <div><dt>Share of the country</dt><dd>{((pop / e.population.total) * 100).toFixed(1)}% of its people</dd></div>}
      </dl>
      {x ? (
        <div className="city-bars">
          <Bar label="Infrastructure" value={x.infra} />
          <Bar label="Education" value={x.edu} />
          <Bar label="Healthcare" value={x.health} />
          <Bar label="Transport" value={x.transport} />
          <Bar label="Industry" value={x.industry} />
        </div>
      ) : <p className="city-note">A smaller place: it grows with the towns of {e.name}. Building here makes it a city the game follows in detail.</p>}
      <h4>Work and industry</h4>
      <p className="city-note">{[...industriesHere, ...industries.map((i) => i.label)].slice(0, 8).join(' · ') || 'Services and trade'}</p>
      {links.length > 0 && <><h4>Connected to</h4><ul className="city-list">{links.map((l) => { const o = CITY_BY_ID.get(l.a === cityId ? l.b : l.a); return <li key={l.id}>{o?.name} by {l.kind === 'high_speed_rail' ? 'high-speed rail' : l.kind}, {l.km} km</li> })}</ul></>}
      {projects.length > 0 && <><h4>Being built</h4><ul className="city-list">{projects.map((p) => <li key={p.id}>{PROJECTS[p.type]?.name ?? p.type}{p.toCityId ? ` ${p.note ?? ''}` : ''}, ready {formatShortGameDate(p.completeTurn)}{p.delayReason ? ` (delayed: ${p.delayReason})` : ''}</li>)}</ul></>}
      {x && x.hist.length >= 2 && (
        <div className="city-chart">
          <LineChart title={`People in ${c.name} (thousands)`} height={130} zeroBased={false} series={[{ id: 'pop', label: 'People', points: [...x.hist.map(([t, p]) => ({ x: t, y: p })), { x: state.turn, y: Math.round(x.pop / 1000) }] }]} formatX={(t) => String(year(t))} formatY={(v) => Math.round(v).toLocaleString()} />
        </div>
      )}
      {news.length > 0 && <><h4>In the news</h4><ul className="city-list">{news.map((n) => <li key={n.id}><time>{formatShortGameDate(n.turn)}</time> {n.headline}</li>)}</ul></>}
      {mine && (
        <>
          <h4>Invest in {c.name}</h4>
          <div className="city-invest">
            {INVEST.filter((i) => PROJECTS[i.type]).map((i) => {
              const def = PROJECTS[i.type]
              const cost = def.costUsd * (i.type === 'metro' ? 20 : 1)
              const low = def.minGdpUsd && e.economy.gdpUsd < def.minGdpUsd
              return (
                <button key={i.type} className="hub-btn" disabled={busy || treasury < cost || !!low} onClick={() => order(i.order(c.name))} title={low ? 'The economy is too small for this' : `${usd(cost)}, about ${Math.round(def.buildMonths / 12 * 10) / 10} years to build; ${def.jobs.toLocaleString()} jobs`}>
                  {i.label}<small>{usd(cost)}</small>
                </button>
              )
            })}
            {partner && (
              <button className="hub-btn" disabled={busy || treasury < PROJECTS.high_speed_rail.costUsd * kmBetween(c, partner)} onClick={() => order(`build a high-speed rail line from ${c.name} to ${partner.name}`)} title={`${kmBetween(c, partner)} km of line`}>
                High-speed rail to {partner.name}<small>{usd(PROJECTS.high_speed_rail.costUsd * kmBetween(c, partner))}</small>
              </button>
            )}
            {c.regionId && <button className="hub-btn" disabled={busy || treasury < PROJECTS.regional_programme.costUsd} onClick={() => order(`launch a regional development programme in ${c.name}`)} title={`Five years of roads, schools and business grants for ${state.regions[c.regionId]?.name}`}>Regional programme<small>{usd(PROJECTS.regional_programme.costUsd)}</small></button>}
          </div>
        </>
      )}
      {x && <p className="city-foot">Figures followed since {year(Math.max(0, state.turn - Math.round((x.hist.length - 1) * TICKS_PER_YEAR)))}.</p>}
    </aside>
  )
}
