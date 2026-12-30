import type { ConferenceKind, WorldState } from '@/domain/schemas'
import { isAlive } from '@/igpt/context'
import { ENERGY_GOODS } from './goods'
import { importDependence } from './markets'
import { organizeConference } from './conferences'
import { opinionOf } from './negotiation'
import { atWarTogether, conductOf, threatOf } from './relations'

/**
 * The world's regular summits: the G7, the G20, NATO, the European Council,
 * the Arab League, the African Union, ASEAN, BRICS and the SCO, each in its
 * month, hosted in turn by its members. Every member arrives with its own
 * priorities, taken from its situation (a threat on its border, a war, a
 * stalling economy, dependence on imported energy, poverty), and the agenda
 * is what most of them want to talk about. Resolutions are voted on as at
 * any conference (conferences.ts).
 */
export interface SummitSeries {
  id: string
  name: string
  kind: ConferenceKind
  /** Month of the year, 0 = January. */
  month: number
  members: (s: WorldState) => string[]
  /** What the club is for, if no member brings anything bigger. */
  default: Theme
}
type Theme = 'security' | 'ceasefire' | 'sanctions' | 'trade' | 'clean' | 'development' | 'arms'

const alive = (s: WorldState, ids: string[]) => ids.filter((id) => s.entities[id] && isAlive(s.entities[id]))
const org = (id: string) => (s: WorldState) => alive(s, s.sim?.orgs[id]?.active ? s.sim.orgs[id].memberIds : [])
const fixed = (...ids: string[]) => (s: WorldState) => alive(s, ids)

export const G7 = ['USA', 'JPN', 'DEU', 'GBR', 'FRA', 'ITA', 'CAN']
export const G20 = ['ARG', 'AUS', 'BRA', 'CAN', 'CHN', 'FRA', 'DEU', 'IND', 'IDN', 'ITA', 'JPN', 'KOR', 'MEX', 'RUS', 'SAU', 'ZAF', 'TUR', 'GBR', 'USA']

export const SUMMITS: SummitSeries[] = [
  { id: 'AU', name: 'African Union Summit', kind: 'regional', month: 1, members: org('AU'), default: 'development' },
  { id: 'EU', name: 'European Council', kind: 'economic', month: 2, members: org('EU'), default: 'trade' },
  { id: 'ARAB', name: 'Arab League Summit', kind: 'regional', month: 4, members: org('ARAB'), default: 'security' },
  { id: 'G7', name: 'G7 Summit', kind: 'economic', month: 5, members: fixed(...G7), default: 'trade' },
  { id: 'NATO', name: 'NATO Summit', kind: 'security', month: 6, members: org('NATO'), default: 'security' },
  { id: 'BRICS', name: 'BRICS Summit', kind: 'economic', month: 7, members: org('BRICS'), default: 'development' },
  { id: 'G20', name: 'G20 Summit', kind: 'economic', month: 8, members: fixed(...G20), default: 'trade' },
  { id: 'SCO', name: 'SCO Summit', kind: 'security', month: 9, members: org('SCO'), default: 'security' },
  { id: 'ASEAN', name: 'ASEAN Summit', kind: 'regional', month: 11, members: org('ASEAN'), default: 'trade' },
]

export interface Priority { theme: Theme; text: string; about: string | null }
const N = (s: WorldState, id: string) => s.entities[id]?.name ?? id

/** What one government wants to raise, most pressing first. */
export function prioritiesOf(s: WorldState, id: string, members: string[]): Priority[] {
  const e = s.entities[id]
  if (!e) return []
  const out: Priority[] = []
  const wars = Object.values(s.wars).filter((w) => w.active && !w.isCivilWar && (w.attackerIds.includes(id) || w.defenderIds.includes(id)))
  for (const w of wars.slice(0, 1)) {
    const foe = (w.attackerIds.includes(id) ? w.defenderIds : w.attackerIds)[0]
    const attacked = w.defenderIds.includes(id)
    out.push({ theme: attacked && !members.includes(foe) ? 'sanctions' : 'ceasefire', text: attacked ? `support against ${N(s, foe)}, which attacked it` : `an end to its war with ${N(s, foe)} on its terms`, about: foe })
  }
  // The biggest danger from outside the club.
  const fear = Object.values(s.entities)
    // A big army counts as a threat only in unfriendly hands.
    .filter((x) => x.id !== id && isAlive(x) && !members.includes(x.id) && opinionOf(s, id, x.id) < 0)
    .map((x) => ({ id: x.id, t: threatOf(s, id, x.id).value }))
    .filter((x) => x.t >= 45)
    .sort((a, b) => b.t - a.t)[0]
  if (fear && !wars.length) out.push({ theme: 'security', text: `the threat from ${N(s, fear.id)} (${fear.t}/100)`, about: fear.id })
  const rival = Object.values(s.entities).find((x) => x.id !== id && isAlive(x) && opinionOf(s, id, x.id) <= -40 && conductOf(s, x.id).aggression >= 20)
  if (rival && !out.some((p) => p.about === rival.id)) out.push({ theme: 'arms', text: `the arms build-up of ${N(s, rival.id)}`, about: rival.id })
  const ec = e.economy
  if (ec.growthRatePct < 1.5 || ec.inflationPct >= 7) out.push({ theme: 'trade', text: ec.inflationPct >= 7 ? `prices: inflation is ${ec.inflationPct.toFixed(1)}%` : `growth: its economy grows ${ec.growthRatePct.toFixed(1)}%`, about: null })
  const n = s.sim?.nations[id]
  if (n && importDependence(n, ENERGY_GOODS) >= 0.45) out.push({ theme: 'clean', text: `energy security: it imports ${Math.round(importDependence(n, ENERGY_GOODS) * 100)}% of its energy`, about: null })
  if (ec.gdpPerCapitaUsd < 6000) out.push({ theme: 'development', text: 'development finance and debt relief', about: null })
  return out
}

/** The agenda of a summit: what most members came to talk about. */
export function summitAgenda(s: WorldState, series: SummitSeries, ids: string[]): { agenda: string[]; positions: Record<string, string> } {
  const positions: Record<string, string> = {}
  const votes = new Map<string, { theme: Theme; about: string | null; n: number }>()
  for (const id of ids) {
    const p = prioritiesOf(s, id, ids).slice(0, 2)
    if (p.length) positions[id] = `Came to discuss ${p.map((x) => x.text).join(', and ')}.`
    for (const x of p) {
      const k = `${x.theme}|${x.about ?? ''}`
      const v = votes.get(k) ?? { theme: x.theme, about: x.about, n: 0 }
      v.n += 1
      votes.set(k, v)
    }
  }
  const items: string[] = []
  const add = (t: string) => { if (!items.includes(t)) items.push(t) }
  // A war among the members comes first.
  const war = Object.values(s.wars).find((w) => w.active && !w.isCivilWar && w.attackerIds.some((x) => ids.includes(x)) && w.defenderIds.some((x) => ids.includes(x)))
  if (war) add(`Ceasefire between ${N(s, war.attackerIds[0])} and ${N(s, war.defenderIds[0])}`)
  // Concerns of one kind are pooled (the most-cited country names it), and a
  // club weighs most what it exists for.
  const security = series.kind === 'security'
  const economic = series.kind === 'economic'
  const weight = (t: Theme) => (security && (t === 'security' || t === 'sanctions' || t === 'arms') ? 2 : economic && (t === 'trade' || t === 'clean' || t === 'development') ? 1.5 : 1) + (t === series.default ? 0.5 : 0)
  const pooled = new Map<Theme, { n: number; about: Map<string, number> }>()
  for (const v of votes.values()) {
    const t = v.theme === 'ceasefire' ? 'ceasefire' : v.theme
    const p = pooled.get(t) ?? { n: 0, about: new Map() }
    p.n += v.n
    if (v.about) p.about.set(v.about, (p.about.get(v.about) ?? 0) + v.n)
    pooled.set(t, p)
  }
  const top = (p: { about: Map<string, number> }) => [...p.about.entries()].sort((x, y) => y[1] - x[1])[0]?.[0] ?? null
  const need = Math.max(1, Math.ceil(ids.length * 0.15))
  for (const [theme, p] of [...pooled.entries()].sort((x, y) => y[1].n * weight(y[0]) - x[1].n * weight(x[0]))) {
    if (items.length >= 3) break
    if (p.n < need && items.length) continue
    const about = top(p)
    if (theme === 'sanctions' && about) { add(`Sanctions on ${N(s, about)}`); add('Security cooperation') }
    else if (theme === 'security') add(about ? `Security cooperation against ${N(s, about)}` : 'Security cooperation')
    else if (theme === 'ceasefire' && about && !war) { const w = Object.values(s.wars).find((x) => x.active && [...x.attackerIds, ...x.defenderIds].includes(about)); if (w) add(`Ceasefire between ${N(s, w.attackerIds[0])} and ${N(s, w.defenderIds[0])}`) }
    else if (theme === 'trade') add('Tariff reductions')
    else if (theme === 'clean') add('Clean-energy pledge')
    else if (theme === 'development') add('Development fund')
    else if (theme === 'arms') add('Arms-control pledge')
  }
  if (!items.length) add({ security: 'Security cooperation', ceasefire: 'Security cooperation', sanctions: 'Security cooperation', trade: 'Tariff reductions', clean: 'Clean-energy pledge', development: 'Development fund', arms: 'Arms-control pledge' }[series.default])
  return { agenda: items, positions }
}

const YEAR = 121.75
const MONTH = 10.15
/** Monthly: the summit due this month meets (it is called a month ahead). */
export function advanceSummits(state: WorldState, turn: number, rng: () => number): boolean {
  const sim = state.sim
  if (!sim) return false
  const month = Math.floor((turn % YEAR) / MONTH)
  const year = Math.floor(turn / YEAR)
  for (const series of SUMMITS) {
    // Called the month before it meets.
    if ((series.month + 11) % 12 !== month) continue
    if (Object.values(sim.conferences).some((c) => c.series === series.id && turn - c.createdTurn < 100)) continue
    const members = series.members(state)
    if (members.length < 3) continue
    // The chair rotates among the members, not counting the player's country
    // (whose government calls its own summits).
    const order = [...members].sort().filter((id) => !state.entities[id].isPlayerControlled)
    const host = order[year % order.length]
    if (!host) continue
    // Members at war with the host stay away; the rest are invited.
    const invited = members.filter((id) => id !== host && !atWarTogether(state, id, host))
    organizeConference(state, host, series.kind, invited, turn, rng, `${state.entities[host].capital} ${series.name}`, undefined, { series: series.id, agenda: (ids) => summitAgenda(state, series, ids) })
    return true
  }
  return false
}
