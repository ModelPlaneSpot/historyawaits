import type { WorldState } from '@/domain/schemas'

/** What the website's map and country picker need from a new game, as a small
 *  file (public/data/site-map.json), so the site never loads the game itself.
 *  Rebuild with `npm run gen:site`; siteData.test.ts fails if it goes stale. */
export interface SiteCountry {
  name: string
  color: string
  capital: string
  latlng: [number, number]
  population: number
  gdpUsd: number
  troops: number
}
export interface SiteData {
  countries: Record<string, SiteCountry>
  /** Region id -> the country it belongs to. */
  regions: Record<string, string>
  /** Region id -> who holds it, where that is not its own country. */
  heldBy: Record<string, string>
  disputed: string[]
  /** Countries at war when a campaign starts. */
  atWar: string[]
}

export function buildSiteData(state: WorldState): SiteData {
  const data: SiteData = { countries: {}, regions: {}, heldBy: {}, disputed: [], atWar: [] }
  for (const e of Object.values(state.entities)) {
    data.countries[e.id] = {
      name: e.name,
      color: e.mapColor,
      capital: e.capital,
      latlng: [e.latlng[0], e.latlng[1]],
      population: e.population.total,
      gdpUsd: e.economy.gdpUsd,
      troops: e.military.personnelActive,
    }
  }
  for (const r of Object.values(state.regions)) {
    data.regions[r.id] = r.countryId
    if (r.controllerId !== r.countryId) data.heldBy[r.id] = r.controllerId
    if (r.disputed) data.disputed.push(r.id)
  }
  data.atWar = [...new Set(Object.values(state.wars).filter((w) => w.active).flatMap((w) => [...w.attackerIds, ...w.defenderIds]))]
  return data
}
