import type { WorldState } from '@/domain/schemas'
import { medianAge } from '@/simulation/sim/society'
import { URBAN_PCT } from '@/simulation/sim/cities'
import areas from '@/data/generated/regionAreas.json'
import { transportIndex } from '@/simulation/sim/infra'
import { blocName } from '@/simulation/sim/order/blocs'
import { SERIES_COLORS } from '../hub/format'

/**
 * Data layers for the world map (spec part 15). Each colours every country
 * by one measure from the simulation. Magnitudes use one blue ramp, dark
 * (low) to light (high), so the low end still stands off the dark ocean.
 * Relations use a red-grey-blue diverging ramp around neutral. Crises use
 * an orange ramp by escalation. The ramp poles were checked for contrast
 * and colour-blind separation against the map's ocean (#0c1418).
 */
export type MapLayer = 'political' | 'economy' | 'military' | 'stability' | 'relations' | 'trade' | 'infrastructure' | 'technology' | 'population' | 'density' | 'urban' | 'growth' | 'debt' | 'inflation' | 'age' | 'popgrowth' | 'migration' | 'emissions' | 'air' | 'water' | 'tourism' | 'softpower' | 'separatism' | 'alignment' | 'orgs' | 'crises'

export const MAP_LAYERS: { id: MapLayer; label: string; low: string; high: string }[] = [
  { id: 'political', label: 'Political', low: '', high: '' },
  { id: 'economy', label: 'Economy (GDP per person)', low: 'Poorer', high: 'Richer' },
  { id: 'military', label: 'Military strength', low: 'Weaker', high: 'Stronger' },
  { id: 'stability', label: 'Stability', low: 'Unstable', high: 'Stable' },
  { id: 'relations', label: 'Relations with you', low: 'Hostile', high: 'Friendly' },
  { id: 'trade', label: 'Trade (share of GDP)', low: 'Closed', high: 'Open' },
  { id: 'infrastructure', label: 'Infrastructure', low: 'Poor', high: 'Advanced' },
  { id: 'technology', label: 'Technology', low: 'Fewer', high: 'More' },
  { id: 'population', label: 'Population', low: 'Smaller', high: 'Larger' },
  { id: 'density', label: 'Population density', low: 'Empty', high: 'Crowded' },
  { id: 'urban', label: 'Living in cities', low: 'Rural', high: 'Urban' },
  { id: 'growth', label: 'Economic growth', low: 'Shrinking', high: 'Booming' },
  { id: 'debt', label: 'Public debt (% of GDP)', low: 'Low', high: 'High' },
  { id: 'inflation', label: 'Inflation', low: 'Low', high: 'High' },
  { id: 'age', label: 'Median age', low: 'Young', high: 'Old' },
  { id: 'popgrowth', label: 'Population growth', low: 'Shrinking', high: 'Growing' },
  { id: 'migration', label: 'Net migration', low: 'People leave', high: 'People arrive' },
  { id: 'emissions', label: 'CO2 per person', low: 'Low', high: 'High' },
  { id: 'air', label: 'Air pollution', low: 'Clean', high: 'Dirty' },
  { id: 'water', label: 'Water stress', low: 'Plenty', high: 'Scarce' },
  { id: 'tourism', label: 'Foreign visitors', low: 'Few', high: 'Many' },
  { id: 'softpower', label: 'Cultural influence', low: 'Little', high: 'Great' },
  { id: 'separatism', label: 'Support for independence movements', low: 'Low', high: 'High' },
  { id: 'alignment', label: 'Power blocs', low: '', high: '' },
  { id: 'orgs', label: 'Alliances & unions', low: '', high: '' },
  { id: 'crises', label: 'Crises', low: 'Tension', high: 'Breaking point' },
]

const SEQ = ['#1757ac', '#cce3fd']
const DIV = ['#eb6263', '#383838', '#519ced']
/** The same power keeps the same colour all game long. */
const BLOC_HUE: Record<string, number> = { USA: 0, CHN: 1, RUS: 5, IND: 2 }
const CRISIS = ['#6b3418', '#f0905a']
export const NO_DATA = '#262c33'
export const RAMPS: Record<'seq' | 'div' | 'crisis', string[]> = { seq: SEQ, div: DIV, crisis: CRISIS }

function hex(c: string): [number, number, number] {
  return [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)]
}
function mix(a: string, b: string, t: number): string {
  const x = hex(a)
  const y = hex(b)
  const c = x.map((v, i) => Math.round(v + (y[i] - v) * Math.max(0, Math.min(1, t))))
  return `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`
}
export function rampColor(stops: string[], t: number): string {
  if (stops.length === 2) return mix(stops[0], stops[1], t)
  return t < 0.5 ? mix(stops[0], stops[1], t * 2) : mix(stops[1], stops[2], (t - 0.5) * 2)
}

export interface LayerData {
  colors: Map<string, string>
  values: Map<string, string>
  kind: 'seq' | 'div' | 'crisis'
  /** Named groups instead of a scale. */
  groups?: { label: string; color: string }[]
}

const log = (v: number) => Math.log10(Math.max(1, v))

/** The colour and readable value of every country for a layer. */
export function computeLayer(state: WorldState, layer: MapLayer, orgId = 'NATO'): LayerData | null {
  if (layer === 'political') return null
  const sim = state.sim
  const player = state.playerEntityId
  const colors = new Map<string, string>()
  const values = new Map<string, string>()
  const ents = Object.values(state.entities)
  if (layer === 'relations') {
    for (const e of ents) {
      if (e.id === player) { colors.set(e.id, '#efefef'); values.set(e.id, 'You'); continue }
      const op = state.entities[player]?.relations.find((r) => r.otherEntityId === e.id)?.opinion ?? 0
      colors.set(e.id, rampColor(DIV, (op + 100) / 200))
      values.set(e.id, `Opinion ${op > 0 ? '+' : ''}${Math.round(op)}`)
    }
    return { colors, values, kind: 'div' }
  }
  if (layer === 'alignment') {
    const poles = (sim?.order?.poles ?? []).map((p) => p.id)
    const groups = [...poles.map((p, i) => ({ label: blocName(state, p), color: SERIES_COLORS[BLOC_HUE[p] ?? [3, 4, 5, 2][i % 4]] })), { label: 'Non-aligned', color: '#59636e' }]
    // China and Russia, while they stand together, are drawn as one camp:
    // one hue, a shade for each of the two powers.
    const op = (a: string, b: string) => state.entities[a]?.relations.find((r) => r.otherEntityId === b)?.opinion ?? 0
    const camp = poles.includes('CHN') && poles.includes('RUS') && ((sim?.nations.RUS?.power?.ties.CHN ?? 0) >= 45 || (op('CHN', 'RUS') >= 25 && op('RUS', 'CHN') >= 25)) && op('CHN', 'RUS') >= 0 && op('RUS', 'CHN') >= 0 && !Object.values(state.wars).some((w) => w.active && [w.attackerIds, w.defenderIds].some((x) => x.includes('CHN')) && [w.attackerIds, w.defenderIds].some((x) => x.includes('RUS')) && w.attackerIds.includes('CHN') !== w.attackerIds.includes('RUS'))
    if (camp) {
      const base = groups[poles.indexOf('CHN')].color
      groups[poles.indexOf('CHN')] = { label: 'China–Russia camp: leans to China', color: base }
      groups[poles.indexOf('RUS')] = { label: 'China–Russia camp: leans to Russia', color: mix(base, '#0c1418', 0.45) }
    }
    for (const e of ents) {
      const pw = sim?.nations[e.id]?.power
      const i = pw?.bloc ? poles.indexOf(pw.bloc) : -1
      const near = Object.entries(pw?.ties ?? {}).sort((a, b) => b[1] - a[1])[0]
      colors.set(e.id, pw ? groups[i < 0 ? poles.length : i].color : NO_DATA)
      values.set(e.id, !pw ? 'No data' : i >= 0 ? groups[i].label : `Non-aligned${near ? `, closest to ${state.entities[near[0]]?.name} (${Math.round(near[1])})` : ''}`)
    }
    // The legend lists the camp's two shades together.
    const legend = camp ? [...groups.filter((g) => !g.label.endsWith('leans to Russia')).flatMap((g) => (g.label.endsWith('leans to China') ? [g, groups[poles.indexOf('RUS')]] : [g]))] : groups
    return { colors, values, kind: 'seq', groups: legend }
  }
  if (layer === 'orgs') {
    const org = sim?.orgs[orgId] ?? sim?.orgs.NATO
    const member = SERIES_COLORS[0]
    const groups = [{ label: org ? `Member of ${org.abbrev}` : 'Member', color: member }, { label: 'Your country, a member', color: '#efefef' }, { label: 'Not a member', color: '#3a4149' }]
    const set = new Set(org?.active ? org.memberIds : [])
    for (const e of ents) {
      const isMember = set.has(e.id)
      const chair = org?.chairId === e.id
      colors.set(e.id, isMember ? (e.id === player ? '#efefef' : member) : '#3a4149')
      values.set(e.id, !org ? 'No such organization' : isMember ? `Member of ${org.name}${chair ? ' (chair)' : ''}${org.founderId === e.id ? ', founder' : ''}` : `Not a member of ${org.name}`)
    }
    return { colors, values, kind: 'seq', groups }
  }
  if (layer === 'crises') {
    const esc = new Map<string, { e: number; title: string }>()
    for (const c of Object.values(sim?.crises ?? {})) {
      if (c.status !== 'active') continue
      for (const p of c.partyIds) if ((esc.get(p)?.e ?? -1) < c.escalation) esc.set(p, { e: c.escalation, title: c.title })
    }
    for (const e of ents) {
      const x = esc.get(e.id)
      colors.set(e.id, x ? rampColor(CRISIS, x.e / 100) : NO_DATA)
      values.set(e.id, x ? `${x.title}: escalation ${Math.round(x.e)}` : 'No crisis')
    }
    return { colors, values, kind: 'crisis' }
  }
  const raw = new Map<string, { v: number; label: string }>()
  for (const e of ents) {
    const n = sim?.nations[e.id]
    let v: number | null = null
    let label = ''
    switch (layer) {
      case 'economy': v = log(e.economy.gdpPerCapitaUsd); label = `$${Math.round(e.economy.gdpPerCapitaUsd).toLocaleString()} per person`; break
      case 'military': { const q = e.military.equipment; v = log(e.military.personnelActive + q.tanks * 20 + q.artillery * 10 + q.aircraft * 120 + q.ships * 400); label = `${e.military.personnelActive.toLocaleString()} troops`; break }
      case 'stability': v = e.government.stability; label = `Stability ${Math.round(v)}`; break
      case 'trade': if (n) { const t = n.trade; v = Math.min(200, ((t.importsUsd + t.exportsUsd) / Math.max(1, e.economy.gdpUsd)) * 100); label = `Trade ${Math.round(v)}% of GDP` } break
      case 'infrastructure': if (n) { v = transportIndex(n.infra); label = `Transport index ${v.toFixed(1)}` } break
      case 'technology': if (n) { v = n.tech.done.length; label = `${v} technologies` } break
      case 'growth': v = n?.finance?.realGrowthPct ?? e.economy.growthRatePct; label = `Growth ${v.toFixed(1)}% a year`; break
      case 'debt': v = e.economy.debtToGdpPct; label = `Debt ${Math.round(v)}% of GDP`; break
      case 'inflation': v = e.economy.inflationPct; label = `Inflation ${v.toFixed(1)}%`; break
      case 'age': if (n?.society) { v = medianAge(n.society); label = `Median age ${v.toFixed(0)}` } break
      case 'popgrowth': v = e.population.growthRatePct; label = `Population ${v > 0 ? '+' : ''}${v.toFixed(2)}% a year`; break
      case 'migration': if (n) { v = n.demo.migrationRate; label = `Net migration ${v > 0 ? '+' : ''}${v.toFixed(1)} per 1,000 a year` } break
      case 'emissions': if (n?.climate) { v = (n.climate.co2Mt * 1e6) / Math.max(1, e.population.total); label = `${v.toFixed(1)} tonnes of CO2 per person` } break
      case 'air': if (n?.climate) { v = n.climate.pm25; label = `${v.toFixed(0)} µg/m³ of fine dust` } break
      case 'water': if (n?.climate) { v = Math.min(120, n.climate.waterStress); label = `${v.toFixed(0)}% of renewable water used` } break
      case 'tourism': if (n?.culture) { v = log(n.culture.visitorsM * 1e6); label = `${n.culture.visitorsM.toFixed(1)} million visitors a year` } break
      case 'softpower': if (n?.culture) { v = n.culture.softPower; label = `Influence ${v.toFixed(0)} out of 100` } break
      case 'separatism': { const m = (sim?.movements ?? []).filter((x) => x.countryId === e.id && x.status === 'active').sort((a, b) => b.support - a.support)[0]; if (m) { v = m.support; label = `${m.name}: ${Math.round(m.support)}% want independence` } break }
      case 'population': v = log(e.population.total); label = `${(e.population.total / 1e6).toFixed(1)} million people`; break
      case 'density': {
        const km2 = e.territoryRegionIds.reduce((a, id) => a + ((areas as Record<string, number>)[id] ?? 0), 0)
        if (km2 > 0) { const d = e.population.total / km2; v = log(Math.max(0.5, d)); label = `${d >= 10 ? Math.round(d).toLocaleString() : d.toFixed(1)} people per km²` }
        break
      }
      case 'urban': { const u = (sim?.urban?.[e.id]?.u ?? (URBAN_PCT[e.id] ?? NaN) / 100) * 100; if (Number.isFinite(u)) { v = u; label = `${u.toFixed(0)}% live in towns and cities` } break }
    }
    if (v != null && Number.isFinite(v)) raw.set(e.id, { v, label })
  }
  // Scale between the 5th and 95th percentile, so outliers don't wash out the rest.
  const sorted = [...raw.values()].map((x) => x.v).sort((a, b) => a - b)
  const lo = sorted[Math.floor(sorted.length * 0.05)] ?? 0
  const hi = sorted[Math.floor(sorted.length * 0.95)] ?? 1
  for (const e of ents) {
    const x = raw.get(e.id)
    colors.set(e.id, x ? rampColor(SEQ, (x.v - lo) / Math.max(1e-9, hi - lo)) : NO_DATA)
    values.set(e.id, x?.label ?? 'No data')
  }
  return { colors, values, kind: 'seq' }
}
