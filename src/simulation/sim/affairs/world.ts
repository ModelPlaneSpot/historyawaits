import type { FlagDesign, HistoryRecord, WorldEntity, WorldState } from '@/domain/schemas'
import { adjustOpinion } from '../../modules/diplomacy'
import { campaignYear, formatGameDate } from '../../gameDate'
import { usdText } from '../civicOrders'
import { languagesOf, religionsOf } from '../culture'
import { clamp, hash01, round } from '../ids'
import { changeConduct } from '../relations'
import { snapshotForYear, snapshotValue } from '../rankings'
import { lifeOf } from '../life/store'
import { NATIONAL_DAY } from '../life/days'
import { nextCensus } from '../diary/society'
import { listed, living, nameOf, op } from '../order/base'
import { add, foes, headline, monthOf, recently, weighted, yearOf, type Day } from '../diary/base'
import { byGdp } from './abroad'
import { CAPITAL_PEOPLE, IDENTITY, NEW_FLAGS, UNIVERSITIES, WORKS } from './data'
import { affairsOf, newId, put } from './store'

/** Items 33-40: flags, capitals, universities, national identity, loans of
 *  museums, censuses, sympathy after disasters, and looking back. */
// ---------------------------------------------------------------- 33 flags
export const flagKey = (id: string): string => `x${id.toLowerCase().replace(/[^a-z0-9]/g, '')}`
/** A new flag everywhere: the pages show it by its code (ui/FlagStyles). */
export function changeFlag(state: WorldState, id: string, design: FlagDesign, why: string, turn: number): void {
  const e = state.entities[id]
  const a = affairsOf(state).flags
  a[id] = { turn, old: a[id]?.old ?? e.flagCode, design, why }
  e.flagCode = flagKey(id)
}
export function restoreFlag(state: WorldState, id: string): boolean {
  const a = affairsOf(state).flags
  if (!a[id]) return false
  state.entities[id].flagCode = a[id].old
  delete a[id]
  return true
}
const NAMES: Record<string, string> = { '#c8102e': 'red', '#00843d': 'green', '#0033a0': 'blue', '#ffffff': 'white', '#101010': 'black', '#fcd116': 'yellow', '#e5b700': 'gold', '#ff7900': 'orange', '#5b2d8e': 'purple', '#6ab2e7': 'light blue', '#6b4423': 'brown', '#8a8d8f': 'grey' }
export const flagText = (d: FlagDesign): string => `${listed([...new Set(d.colors.map((c) => NAMES[c] ?? 'coloured'))])}, with ${d.dir === 'h' ? 'horizontal' : 'vertical'} stripes${d.emblem === 'none' ? '' : ` and a ${NAMES[d.emblemColor] ?? ''} ${d.emblem}`.replace('  ', ' ')}`
/** After a change of system some countries want a new flag; new countries
 *  always do. `before` holds the systems of last month. */
export function flags(r: Day, before: Record<string, string>): void {
  const a = affairsOf(r.state)
  for (const id of Object.keys(a.flags)) if (!r.state.entities[id]) delete a.flags[id]
  for (const e of r.alive) {
    if (a.flags[e.id]) continue
    const was = before[e.id]
    const now = e.government.type
    const born = !was && r.from > 0 && Object.values(r.state.entities).some((x) => x.id !== e.id && x.flagCode === e.flagCode)
    if (!born && (!was || was === now || e.isPlayerControlled || r.rng() > 0.45)) continue
    const l = NEW_FLAGS[now] ?? NEW_FLAGS.other
    const base = born ? [...l, ...NEW_FLAGS.other] : l
    const d = base[Math.floor(hash01(`${e.id}|${r.turn}|flag`) * base.length)]
    changeFlag(r.state, e.id, structuredClone(d), born ? 'independence' : 'the change of government', r.turn)
    add(r, 'flag', [e.id], born ? `A Flag of Its Own for ${e.name}` : `${e.name} Adopts a New Flag`, `It is ${flagText(d)}. ${born ? 'The first flag was raised over the government building in front of a large crowd.' : 'The new government wants to show a break with the past.'}`, 3)
  }
}

// ------------------------------------------------------------- 34 capitals
export function seedCapitals(state: WorldState): void {
  const c = affairsOf(state).capitals
  for (const e of Object.values(state.entities)) if (c[e.id] == null && living(state, e.id)) c[e.id] = round(CAPITAL_PEOPLE[e.id] ?? Math.max(0.005, (e.population.total / 1e6) * clamp(e.population.urbanizationPct / 100, 0.2, 1) * (e.population.total < 2e6 ? 0.5 : 0.22)), 4)
}
export function growCapitals(r: Day): void {
  seedCapitals(r.state)
  const c = affairsOf(r.state).capitals
  const months = (r.turn - r.from) / 121.75
  for (const e of r.alive) {
    // Poorer countries move to the city faster; war drives people away.
    const pull = e.population.growthRatePct + clamp((75 - e.population.urbanizationPct) * 0.035, -0.2, 2) - (r.atWar.has(e.id) ? 1.5 : 0) - Math.max(0, e.population.unrest - 60) * 0.03
    c[e.id] = round(clamp(c[e.id] * (1 + (pull / 100) * months), 0.001, e.population.total / 1e6), 4)
  }
  for (const id of Object.keys(c)) if (!r.state.entities[id]) delete c[id]
  if (monthOf(r.turn) !== 1 || recently(r.state, 'capitals', [], 60)) return
  const l = capitalRanking(r.state).slice(0, 5)
  add(r, 'capitals', l.map((x) => x.id), `${l[0].city} Is the World’s Largest Capital`, `With its suburbs it has ${l[0].millions.toFixed(1)} million people, ahead of ${listed(l.slice(1).map((x) => `${x.city} (${x.millions.toFixed(1)} million)`))}.`, 1.5)
}
export const capitalRanking = (state: WorldState): { id: string; city: string; millions: number }[] => Object.entries(state.sim?.affairs?.capitals ?? {}).filter(([id]) => living(state, id) && state.entities[id].capital && state.entities[id].capital !== 'N/A').map(([id, m]) => ({ id, city: state.entities[id].capital, millions: m })).sort((a, b) => b.millions - a.millions)

// --------------------------------------------------------- 35 universities
export function seedUniversities(state: WorldState): void {
  const a = affairsOf(state)
  if (a.universities.length) return
  a.universities = UNIVERSITIES.filter(([, id]) => state.entities[id]).map(([name, countryId, score]) => ({ name, countryId, score, base: score, rank: 0, was: 0 })).sort((x, y) => y.score - x.score).map((x, i) => ({ ...x, rank: i + 1, was: i + 1 }))
  for (const id of new Set(a.universities.map((x) => x.countryId))) a.school0[id] = round(state.sim!.nations[id]?.society?.educationQuality ?? 60, 2)
  a.uniYear = yearOf(state.turn)
}
/** A new table every September: money, schools and peace make the difference. */
export function universities(r: Day): void {
  seedUniversities(r.state)
  const a = affairsOf(r.state)
  const y = yearOf(r.turn)
  if (monthOf(r.turn) < 9 || a.uniYear >= y) return
  a.uniYear = y
  const top = a.universities[0]
  for (const u of a.universities) {
    const e = r.state.entities[u.countryId]
    const n = r.state.sim!.nations[u.countryId]
    if (!e || !n || !living(r.state, u.countryId)) { u.score = round(u.score * 0.95, 1); continue }
    const goal = u.base + ((n.society?.educationQuality ?? 60) - (a.school0[u.countryId] ?? 60)) * 0.8 + (n.tech.budgetPctGdp - 1.5) * 0.8 - (r.atWar.has(e.id) ? 5 : 0) - Math.max(0, e.population.unrest - 50) * 0.08
    u.score = round(clamp(u.score + (goal - u.score) * 0.3 + (r.rng() - 0.5) * 1.6, 30, 100), 1)
  }
  a.universities.sort((p, q) => q.score - p.score || p.name.localeCompare(q.name))
  a.universities.forEach((u, i) => { u.was = u.rank; u.rank = i + 1 })
  const best = a.universities[0]
  const climb = [...a.universities].sort((p, q) => q.was - q.rank - (p.was - p.rank))[0]
  const c = r.state.sim!.nations[climb.countryId]?.culture
  if (c && climb.was > climb.rank) c.softPower = round(clamp(c.softPower + 0.3, 0, 98), 2)
  changeConduct(r.state, best.countryId, { prestige: 0.5 })
  add(r, 'uni_rank', [best.countryId, climb.countryId], best.name !== top.name ? `${best.name} Is the New Number One` : `World University Rankings ${y}: ${best.name} Stays First`, `Second and third are ${a.universities[1].name} and ${a.universities[2].name}.${climb.was > climb.rank ? ` ${climb.name} climbs ${climb.was - climb.rank} ${climb.was - climb.rank === 1 ? 'place' : 'places'} to number ${climb.rank}.` : ''}`, 1.5)
}

// ------------------------------------------------------------- 36 identity
export interface Profile { symbol: string | null; known: string | null; languages: string; religions: string; day: string | null; official: string }
export function identityOf(state: WorldState, id: string): Profile {
  const parts = (l: [string, number | null][]) => listed(l.slice(0, 4).map(([name, pct]) => (pct != null && pct >= 1 ? `${name} ${Math.round(pct)}%` : name))) || 'No figures'
  const d = NATIONAL_DAY[id]
  return { symbol: IDENTITY[id]?.symbol ?? null, known: IDENTITY[id]?.known ?? null, languages: parts(languagesOf(id)), religions: parts(religionsOf(id)), day: d ? `${d.name}, ${new Date(`2027-${d.md}T00:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' })}` : null, official: state.entities[id].officialName }
}

// --------------------------------------------------------- 37 museum loans
export const awayNow = (state: WorldState, work: string) => (state.sim?.affairs?.loans ?? []).find((x) => x.work === work && x.untilTurn > state.turn)
export const worksOf = (state: WorldState, id: string) => WORKS.filter((w) => w.owner === id && !awayNow(state, w.name))
export function lend(state: WorldState, work: string, fromId: string, toId: string, turn: number): void {
  put(affairsOf(state).loans, { id: newId(state, 'ART'), turn, work, fromId, toId, untilTurn: turn + 122 }, 60)
  adjustOpinion(state, toId, fromId, 3)
  adjustOpinion(state, fromId, toId, 1)
  const [a, b] = [state.sim!.nations[fromId]?.culture, state.sim!.nations[toId]?.culture]
  if (a) a.softPower = round(clamp(a.softPower + 0.3, 0, 98), 2)
  if (b) b.visitors0 = round(b.visitors0 * 1.002, 3)
}
export function museumLoans(r: Day): void {
  for (const x of affairsOf(r.state).loans) if (x.untilTurn > r.from && x.untilTurn <= r.turn && living(r.state, x.fromId) && living(r.state, x.toId)) add(r, 'loan', [x.fromId, x.toId], `The Loan of ${headline(x.work)} to ${nameOf(r.state, x.toId)} Ends`, `The exhibition in ${nameOf(r.state, x.toId)} is over. Large crowds came to see it.`, 1)
  if (r.rng() > 0.3) return
  const w = weighted(r, WORKS.filter((x) => x.owner !== r.state.playerEntityId && living(r.state, x.owner) && !r.atWar.has(x.owner) && !awayNow(r.state, x.name)), () => 1)
  if (!w) return
  const to = weighted(r, r.alive.filter((e) => e.id !== w.owner && !r.atWar.has(e.id) && op(r, w.owner, e.id) > 15 && e.economy.gdpUsd > 5e10 && !recently(r.state, 'loan', [e.id], 150)), (e) => Math.sqrt(e.economy.gdpUsd) * (1 + op(r, w.owner, e.id) / 50))
  if (!to) return
  lend(r.state, w.name, w.owner, to.id, r.turn)
  add(r, 'loan', [w.owner, to.id], `${nameOf(r.state, w.owner)} Lends ${headline(w.name)} to ${to.name}`, `The ${w.from} sends them to ${to.capital} for a year. It is a sign of friendship between the two countries.`, 1.5)
}

// ------------------------------------------------------- 38 census announced
export function censusCalls(r: Day): void {
  if (![1, 2].includes(monthOf(r.turn))) return
  const y = yearOf(r.turn)
  const c = affairsOf(r.state).censusCalls
  const l = r.alive.filter((e) => nextCensus(e.id, y) === y && (c[e.id] ?? 0) < y && !r.atWar.has(e.id)).sort((a, b) => b.population.total - a.population.total)
  for (const e of l) c[e.id] = y
  for (const e of l.slice(0, 4)) add(r, 'census_call', [e.id], `${e.name} Will Count Its People This Year`, `Every household will be visited or asked online. The last estimate is ${(e.population.total / 1e6).toFixed(1)} million people.`, e.population.total > 5e7 ? 2 : 1)
}

// ------------------------------------------------- 39 sympathy after disasters
/** After a great loss: who wrote, and who sent help. */
export function sympathy(r: Day): void {
  const a = affairsOf(r.state)
  for (const t of lifeOf(r.state).tragedies.filter((x) => x.turn > r.from && x.turn <= r.turn && x.deaths >= 100)) {
    const e = r.state.entities[t.countryId]
    if (!e || !living(r.state, e.id)) continue
    const l = byGdp(r.alive.filter((x) => x.id !== e.id && !x.isPlayerControlled && !foes(r.state, x.id, e.id) && op(r, x.id, e.id) > -10))
    if (!l.length) continue
    for (const x of l) if (op(r, x.id, e.id) > 0) adjustOpinion(r.state, e.id, x.id, 0.4)
    const aid = l.filter((x) => op(r, x.id, e.id) > 20 && x.economy.gdpPerCapitaUsd > 15000 && x.economy.gdpPerCapitaUsd > e.economy.gdpPerCapitaUsd * 0.8 && x.economy.treasuryUsd > 0).slice(0, 4).map((x): [string, number] => [x.id, Math.round(clamp(t.deaths * 4000 + x.economy.gdpUsd * 2e-7, 5e5, 8e7) / 1e5) * 1e5])
    for (const [id, usd] of aid) { r.state.entities[id].economy.treasuryUsd -= usd; e.economy.treasuryUsd += usd; adjustOpinion(r.state, e.id, id, 1.5) }
    put(a.sympathy, { countryId: e.id, turn: r.turn, why: t.why, deaths: t.deaths, fromIds: l.map((x) => x.id), aid }, 50)
    add(r, 'sympathy', [e.id, ...aid.map((x) => x[0]), ...l.slice(0, 3).map((x) => x.id)], `The World Mourns With ${e.name}`, `After ${t.why}, ${l.length} governments sent their condolences, among them ${listed(l.slice(0, 4).map((x) => x.name))}.${aid.length ? ` Help comes from ${listed(aid.map(([id, usd]) => `${nameOf(r.state, id)} (${usd < 1e6 ? `$${usd.toLocaleString('en-US')}` : usdText(usd)})`))}.` : ''}`, 3)
  }
}

// ------------------------------------------------------------- 40 looking back
export interface YearPage { year: number; turn: number; events: HistoryRecord[]; figures: { label: string; then: number; start: number; kind: 'usd' | 'count' | 'pct' }[]; rank: number | null; top: { id: string; usd: number }[] }
const WEIGHT = { minor: 0, medium: 1, major: 3, critical: 5 }
/** One year of the campaign, for the world or one country: what mattered
 *  most, and the figures then compared with the start. */
export function yearPage(state: WorldState, id: string | null, year: number, max = 8): YearPage {
  const all = (state.sim?.history ?? []).filter((h) => campaignYear(h.turn) === year && (!id || h.entityIds.includes(id)))
  const seen = new Map<string, number>()
  const events = all.map((h) => ({ h, v: WEIGHT[h.importance] + (id && h.entityIds[0] === id ? 1.2 : 0) + (['war', 'peace', 'territorial', 'leadership', 'election'].includes(h.category) ? 0.6 : 0) })).sort((a, b) => b.v - a.v || a.h.turn - b.h.turn)
    // Not ten reports of the same kind.
    .filter(({ h }) => { const k = (seen.get(h.category) ?? 0) + 1; seen.set(h.category, k); return k <= 3 }).slice(0, max).map((x) => x.h).sort((a, b) => a.turn - b.turn)
  const snaps = state.sim?.snapshots ?? []
  const now = year === campaignYear(state.turn)
  const s = now ? (snaps[snaps.length - 1] ?? null) : (snapshotForYear(state, year + 1) ?? snapshotForYear(state, year))
  const first = snaps[0] ?? null
  const total = (x: { rows: Record<string, number[]> }, f: string) => (id ? (snapshotValue(x, id, f) ?? 0) : Object.keys(x.rows).reduce((a, k) => a + (snapshotValue(x, k, f) ?? 0), 0))
  const F: [string, string, 'usd' | 'count' | 'pct'][] = [['gdp', 'Economy', 'usd'], ['population', 'People', 'count'], ['defense', 'Defence spending', 'usd'], ['active', 'Soldiers', 'count'], ...(id ? ([['gdp_pc', 'Output per person', 'usd'], ['debt_pct', 'Public debt', 'pct']] as [string, string, 'usd' | 'pct'][]) : [])]
  const order = s ? Object.keys(s.rows).map((k) => ({ id: k, usd: snapshotValue(s, k, 'gdp') ?? 0 })).sort((a, b) => b.usd - a.usd) : []
  return { year, turn: s?.turn ?? state.turn, events, figures: s && first ? F.map(([f, label, kind]) => ({ label, kind, then: total(s, f), start: total(first, f) })) : [], rank: id ? order.findIndex((x) => x.id === id) + 1 || null : null, top: order.slice(0, 5) }
}
/** Who led a country, from its people's careers. */
export function leadersOf(state: WorldState, id: string): { name: string; title: string; turn: number; text: string }[] {
  return Object.values(state.sim?.people ?? {}).filter((p) => p.countryId === id).flatMap((p) => p.career.filter((c) => /^(?:Became|Won the election|Acceded|Sworn in|Elected Pope)/.test(c.text)).map((c) => ({ name: p.name, title: p.title, turn: c.turn, text: c.text }))).sort((a, b) => a.turn - b.turn)
}
export type { WorldEntity }
export { formatGameDate }
