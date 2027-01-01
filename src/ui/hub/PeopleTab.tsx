import { useMemo } from 'react'
import areas from '@/data/generated/regionAreas.json'
import { CITIES, cityPop, citiesIn, demographicsOf, migrationMix } from '@/simulation/sim/cities'
import { useGameStore } from '@/state/gameStore'
import { CountryPicker } from './common'
import { fmtCount, fmtUsd } from './format'
import { pair, tile, useOrder, type TabProps } from './kit'

const pct = (v: number, of: number) => `${((v / Math.max(1, of)) * 100).toFixed(1)}%`

/** Population & Cities: a country's people (age, births, deaths, towns and
 *  countryside, who arrives and who leaves), its homes, schools and
 *  hospitals, its regions and its cities. */
export function PeopleTab({ state, entityId, setEntityId }: TabProps) {
  const id = entityId ?? state.playerEntityId
  const e = state.entities[id]
  const n = state.sim?.nations[id]
  const order = useOrder()
  const openCity = useGameStore((s) => s.openCity)
  const close = useGameStore((s) => s.closeHub)
  const km2 = useMemo(() => (e ? e.territoryRegionIds.reduce((a, r) => a + ((areas as Record<string, number>)[r] ?? 0), 0) : 0), [e])
  const d = useMemo(() => demographicsOf(state, id, km2 || null), [state, id, km2])
  const mix = useMemo(() => migrationMix(state, id), [state, id])
  const cities = useMemo(() => (e ? citiesIn(state, id).map((c) => ({ c, pop: cityPop(state, c), x: state.sim?.cities?.[c.id] })).sort((a, b) => b.pop - a.pop) : []), [state, id, e])
  if (!e || !n?.society || !d) return <div className="hub-empty">No population figures for this country.</div>
  const s = n.society
  const mine = id === state.playerEntityId
  const regions = e.territoryRegionIds.map((r) => state.regions[r]).filter((r) => r && r.countryId === id)
  const regionRows = regions.map((r) => ({
    r, people: r.populationShare * e.population.total, output: r.gdpShare * e.economy.gdpUsd,
    cities: cities.filter((x) => x.c.regionId === r.id).length, km2: (areas as Record<string, number>)[r.id] ?? 0,
  })).sort((a, b) => b.people - a.people)
  const avgPc = e.economy.gdpUsd / Math.max(1, e.population.total)
  const top = cities.slice(0, 15)
  const inCities = cities.reduce((a, x) => a + x.pop, 0)
  const topMix = Math.max(1, ...mix.map((m) => m.people))
  const refugeesOut = Object.values(state.sim?.nations ?? {}).reduce((a, o) => a + (o.society?.refugees?.[id] ?? 0), 0)
  const programmes = (e.projects ?? []).filter((p) => p.status === 'in_progress' && p.type === 'regional_programme')
  const show = (cityId: string) => { close(); openCity(cityId) }
  const ages = [
    { label: 'Children (under 15)', v: d.youth },
    { label: 'Working age (15–64)', v: d.working },
    { label: 'Elderly (65 and over)', v: d.elderly },
  ]
  return (
    <div className="hub-sys econ-dash">
      <div className="hub-row">
        <CountryPicker state={state} value={id} onChange={(x) => setEntityId(x)} includeDead={false} />
        <span className="hub-muted">{CITIES.filter((c) => c.countryId === id).length} cities and towns in the atlas</span>
      </div>

      <section className="hub-card">
        <div className="hub-card-title">People</div>
        <div className="hub-tiles">
          {tile('Population', fmtCount(d.total), `${e.population.growthRatePct >= 0 ? '+' : ''}${e.population.growthRatePct.toFixed(2)}% a year`)}
          {tile('Births', `${d.birthRate.toFixed(1)} per 1,000`, `${d.tfr.toFixed(2)} children a woman`)}
          {tile('Deaths', `${d.deathRate.toFixed(1)} per 1,000`)}
          {tile('Life expectancy', `${d.lifeExp.toFixed(1)} years`)}
          {tile('Median age', `${d.medianAge.toFixed(1)} years`)}
          {tile('In towns and cities', `${d.urbanPct.toFixed(0)}%`, `${fmtCount(d.rural)} in the countryside`)}
          {tile('Density', d.density != null ? `${Math.round(d.density).toLocaleString()} a km²` : '—', km2 ? `${Math.round(km2).toLocaleString()} km²` : undefined)}
          {tile('Could be called up', fmtCount(d.callUp), 'fit men aged 18–49')}
        </div>
      </section>

      <div className="hub-cols">
        <section className="hub-card">
          <div className="hub-card-title">Age</div>
          {ages.map((a) => (
            <div key={a.label} className="econ-bar-row">
              <span>{a.label}</span>
              <div className="hub-bar"><div style={{ width: pct(a.v, d.total) }} /></div>
              <span className="num">{pct(a.v, d.total)}</span>
            </div>
          ))}
          {pair('Working people per person over 65', (d.working / Math.max(1, d.elderly)).toFixed(1))}
          {pair('Share of working age in work', `${(n.demo.participation * 100).toFixed(0)}%`)}
          {mine && d.tfr < 1.6 && <button className="hub-btn" onClick={() => order('expand childcare')}>Support families with children</button>}
        </section>
        <section className="hub-card">
          <div className="hub-card-title">Migration (a year)</div>
          {pair('Arriving', fmtCount(d.immigrants))}
          {pair('Leaving', fmtCount(d.emigrants))}
          {pair('Net', `${d.immigrants - d.emigrants >= 0 ? '+' : ''}${fmtCount(d.immigrants - d.emigrants)}`)}
          {mix.map((m) => (
            <div key={m.label} className="econ-bar-row">
              <span>{m.label}</span>
              <div className="hub-bar"><div style={{ width: `${(m.people / topMix) * 100}%` }} /></div>
              <span className="num">{fmtCount(m.people)}</span>
            </div>
          ))}
          {pair('Refugees living here', fmtCount(d.refugeesHosted))}
          {refugeesOut > 0 && pair('Refugees from here abroad', fmtCount(refugeesOut))}
          {mine && (
            <div className="hub-row">
              <button className="hub-btn" onClick={() => order('open immigration for skilled workers')}>Welcome skilled workers</button>
              <button className="hub-btn" onClick={() => order('restrict immigration')}>Restrict immigration</button>
            </div>
          )}
        </section>
      </div>

      <div className="hub-cols">
        <section className="hub-card">
          <div className="hub-card-title">Homes</div>
          {pair('Households without a home of their own', `${s.housingShortagePct.toFixed(1)}%`)}
          {pair('House prices', `${s.housePriceIndex >= 1 ? '+' : ''}${Math.round((s.housePriceIndex - 1) * 100)}% on the start`)}
          {pair('Sleeping rough in the large cities', fmtCount(cities.reduce((a, x) => a + (x.x?.homeless ?? 0), 0)))}
          {pair('Living in poverty', `${s.povertyPct.toFixed(1)}%`)}
          {mine && (
            <div className="hub-row">
              <button className="hub-btn" onClick={() => order(`introduce an affordable housing programme in ${top[0]?.c.name ?? e.capital}`)}>Affordable homes in {top[0]?.c.name ?? 'the capital'}</button>
              <button className="hub-btn" onClick={() => order('fund urban renewal')}>Urban renewal</button>
            </div>
          )}
        </section>
        <section className="hub-card">
          <div className="hub-card-title">Schools and hospitals</div>
          {pair('Quality of education', `${s.educationQuality.toFixed(0)} of 100`)}
          {pair('Universities', `${n.infra.universities.toLocaleString()}`)}
          {pair('Access to healthcare', `${s.healthAccess.toFixed(0)} of 100`)}
          {pair('Hospitals', `${n.infra.hospitals.toLocaleString()}`)}
          {mine && (
            <div className="hub-row">
              <button className="hub-btn" onClick={() => order('build 5 universities')}>Build universities</button>
              <button className="hub-btn" onClick={() => order('build 20 hospitals')}>Build hospitals</button>
            </div>
          )}
        </section>
      </div>

      <section className="hub-card">
        <div className="hub-card-title">Largest cities ({pct(inCities, d.total)} of the people live in the {cities.length} in the atlas)</div>
        <div className="econ-table">
          <table className="hub-table">
            <thead><tr><th>City</th><th className="num">People</th><th className="num">Growth</th><th className="num">Income a person</th><th className="num">Out of work</th><th className="num">Short of homes</th></tr></thead>
            <tbody>
              {top.map(({ c, pop, x }) => (
                <tr key={c.id}>
                  <td><button className="hub-link" onClick={() => show(c.id)}>{c.name}</button>{c.capital ? ' ★' : ''}</td>
                  <td className="num">{fmtCount(pop)}</td>
                  <td className="num">{x ? `${x.growth >= 0 ? '+' : ''}${x.growth.toFixed(1)}%` : '—'}</td>
                  <td className="num">{x ? fmtUsd(x.income) : '—'}</td>
                  <td className="num">{x ? `${x.unemp.toFixed(1)}%` : '—'}</td>
                  <td className="num">{x ? `${x.shortage.toFixed(1)}%` : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="hub-card">
        <div className="hub-card-title">Regions</div>
        {programmes.length > 0 && <p className="hub-muted">Development programmes under way: {programmes.map((p) => p.note?.replace(/^in /, '') ?? 'a region').join(', ')}.</p>}
        <div className="econ-table">
          <table className="hub-table">
            <thead><tr><th>Region</th><th className="num">People</th><th className="num">Income vs average</th><th className="num">Infrastructure</th><th className="num">Density</th><th className="num">Cities</th>{mine && <th />}</tr></thead>
            <tbody>
              {regionRows.slice(0, 40).map(({ r, people, output, cities: nc, km2: a }) => {
                const rel = output / Math.max(1, people) / Math.max(1, avgPc)
                return (
                  <tr key={r.id}>
                    <td>{r.name}{r.isCapitalRegion ? ' ★' : ''}</td>
                    <td className="num">{fmtCount(people)}</td>
                    <td className="num">{Math.round(rel * 100)}%</td>
                    <td className="num">{Math.round(r.infrastructureLevel)}</td>
                    <td className="num">{a ? Math.round(people / a).toLocaleString() : '—'}</td>
                    <td className="num">{nc}</td>
                    {mine && <td>{rel < 0.85 && <button className="hub-btn" onClick={() => order(`launch a regional development programme in ${r.name}`)}>Develop</button>}</td>}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        {regionRows.length > 40 && <p className="hub-muted">The 40 most populous of {regionRows.length} regions.</p>}
      </section>
    </div>
  )
}
