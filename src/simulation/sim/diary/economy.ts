import type { Company, Site, WorldEntity, WorldState } from '@/domain/schemas'
import { adjustOpinion } from '../../modules/diplomacy'
import { budgetBalancePct } from '../../modules/economy'
import { defenceBudgetUsd } from '../../modules/military'
import { PROJECTS, projectLabel } from '../../modules/projects'
import { formatGameDate } from '../../gameDate'
import { usdText } from '../civicOrders'
import { clamp, nextSimId, round } from '../ids'
import { findCities } from '../cities'
import { nudgeMood } from '../politics'
import { lifeOf } from '../life/store'
import { living, nameOf } from '../order/base'
import { a_, add, headline, monthOf, recently, someone, weighted, yearOf, type Day } from './base'
import { CITIES } from './data'
import { diaryOf } from './store'

/** Entries 19-26: what is built, opened, delayed and paid for. */
const PLANTS: Partial<Record<Company['sector'], string>> = { industrials: 'machine factory', automotive: 'car factory', semiconductors: 'chip factory', pharmaceuticals: 'medicine factory', food: 'food factory', consumer: 'consumer goods factory', defense: 'arms factory', technology: 'electronics factory' }
export const builders = (state: WorldState, id: string): Company[] => Object.values(state.sim!.companies ?? {}).filter((c) => c.countryId === id && c.status === 'active' && PLANTS[c.sector] && c.fixed > 0)
const jobless = (e: WorldEntity, jobs: number) => { e.economy.unemploymentRatePct = round(clamp(e.economy.unemploymentRatePct - (jobs / Math.max(1, e.population.total * 0.5)) * 100, 0.5, 100), 3) }

/** Opens a plant with the company's own money (and perhaps the state's). */
export function openFactory(state: WorldState, c: Company, usd: number, grant: number, turn: number, rng: () => number): { place: string; plant: string; jobs: number } {
  const e = state.entities[c.countryId]
  const jobs = Math.max(50, Math.round(usd / 6e5 / 10) * 10)
  c.cash = Math.round(c.cash - (usd - grant))
  c.fixed = Math.round(c.fixed + usd)
  c.employees += jobs
  jobless(e, jobs)
  const regions = e.territoryRegionIds.map((x) => state.regions[x]).filter(Boolean)
  const place = regions.length ? regions[Math.floor(rng() * regions.length)].name : e.capital
  c.log = [...c.log, { turn, text: `Opened a plant in ${place}` }].slice(-20)
  return { place, plant: PLANTS[c.sector]!, jobs }
}
export function factories(r: Day): void {
  for (let i = 0; i < 2; i++) {
    const c = weighted(r, r.alive.filter((e) => !r.atWar.has(e.id)).flatMap((e) => builders(r.state, e.id)).filter((x) => x.profit > 0 && x.cash > x.fixed * 0.04 && x.cash > 5e7), (x) => Math.sqrt(x.revenue))
    if (!c || r.rng() > 0.7 || recently(r.state, 'factory', [c.countryId], 40)) continue
    const usd = Math.round(Math.min(c.cash * 0.35, c.fixed * 0.06, 8e9))
    if (usd < 2e7) continue
    const f = openFactory(r.state, c, usd, 0, r.turn, r.rng)
    add(r, 'factory', [c.countryId], `${c.name} Opens ${headline(a_(f.plant))} in ${nameOf(r.state, c.countryId)}`, `The new plant in ${f.place} cost ${usdText(usd)} and gives work to ${f.jobs.toLocaleString('en-US')} people.`, usd > 2e9 ? 2 : 1)
  }
}

/** Kilometres between two cities by rail: about a quarter more than the
 *  straight line. */
export function railKm(a: [string, number, number], b: [string, number, number]): number {
  const k = Math.PI / 180
  const c = Math.sin(a[1] * k) * Math.sin(b[1] * k) + Math.cos(a[1] * k) * Math.cos(b[1] * k) * Math.cos((a[2] - b[2]) * k)
  return Math.max(20, Math.round((Math.acos(clamp(c, -1, 1)) * 6371 * 1.25) / 10) * 10)
}
/** What a building project costs, how long it takes and what it brings. */
export const SITE: Record<Site['kind'], { months: number; usd: (e: WorldEntity, km: number) => number }> = {
  airport: { months: 30, usd: (e) => clamp(e.economy.gdpUsd * 6e-4, 1.5e8, 3e9) },
  rail_link: { months: 48, usd: (e, km) => km * clamp(e.economy.gdpPerCapitaUsd * 180 + 1.5e6, 1.5e6, 1.2e7) },
  university: { months: 24, usd: (e) => clamp(e.economy.gdpUsd * 2e-4, 6e7, 1.2e9) },
}
export function startSite(state: WorldState, id: string, kind: Site['kind'], place: string, title: string, turn: number, size = 1): Site {
  const e = state.entities[id]
  const d = diaryOf(state)
  const costUsd = Math.round(SITE[kind].usd(e, size))
  e.economy.treasuryUsd -= costUsd
  const s: Site = { id: `S${d.nextNo}`, countryId: id, kind, title, place, turn, dueTurn: turn + Math.round((SITE[kind].months * 30.44) / 3), costUsd, size, delayed: false }
  d.nextNo += 1
  d.sites.push(s)
  return s
}
function finish(state: WorldState, s: Site): string {
  const e = state.entities[s.countryId]
  const n = state.sim!.nations[s.countryId]
  nudgeMood(state, s.countryId, 0.4)
  if (s.kind === 'airport') {
    if (n.culture) n.culture.visitors0 = round(n.culture.visitors0 * 1.01, 3)
    e.economy.gdpUsd += s.costUsd * 0.05
    return 'It can now receive far more passengers, and more visitors are expected.'
  }
  if (s.kind === 'rail_link') {
    n.infra.railKm = Math.round(n.infra.railKm + s.size)
    // The line joins two real cities on the map.
    const [a, b] = s.place.split('–').map((x) => findCities(state, x, s.countryId)[0])
    if (a && b) (state.sim!.cityLinks ??= []).push({ id: nextSimId(state, 'LNK-'), a: a.id, b: b.id, kind: 'railway', km: s.size, turn: state.turn })
    e.economy.gdpUsd += s.costUsd * 0.05
    return `The line is ${s.size.toLocaleString('en-US')} kilometres long. The first trains were full.`
  }
  n.infra.universities += 1
  if (n.society) n.society.educationQuality = round(clamp(n.society.educationQuality + clamp(1e7 / e.population.total, 0.01, 0.4), 0, 100), 2)
  return 'The first students have arrived. In time, research and industry will benefit.'
}
export const KIND_DONE: Record<Site['kind'], string> = { airport: 'Opens', rail_link: 'Opens', university: 'Opens Its Doors' }

/** The unspent places a country could connect or enlarge. */
export function freeLinks(state: WorldState, id: string): [string, string, number][] {
  const c = CITIES[id] ?? []
  const done = diaryOf(state).sites.filter((s) => s.countryId === id && s.kind === 'rail_link').map((s) => s.place)
  return c.flatMap((a, i) => c.slice(i + 1).map((b): [string, string, number] => [a[0], b[0], railKm(a, b)])).filter((x) => x[2] <= 900 && !done.includes(`${x[0]}–${x[1]}`))
}
export function sites(r: Day): void {
  const d = diaryOf(r.state)
  for (const s of d.sites) {
    if (!living(r.state, s.countryId)) { s.dueTurn = -1; continue }
    if (s.dueTurn > r.turn) continue
    add(r, s.kind, [s.countryId], `${s.title} ${KIND_DONE[s.kind]}`, finish(r.state, s), s.costUsd > 1.5e9 ? 2 : 1)
  }
  d.sites = d.sites.filter((s) => s.dueTurn > r.turn)
  const plan = (kind: Site['kind'], chance: number) => {
    if (r.rng() > chance) return
    const rich = (e: WorldEntity, km = 300) => e.economy.treasuryUsd * 0.12 > SITE[kind].usd(e, km)
    const e = someone(r, (x) => !r.atWar.has(x.id) && rich(x) && !d.sites.some((s) => s.countryId === x.id && s.kind === kind) && !recently(r.state, kind, [x.id], 240) && (kind !== 'rail_link' || freeLinks(r.state, x.id).length > 0))
    if (!e) return
    if (kind === 'rail_link') {
      const l = freeLinks(r.state, e.id).filter((x) => rich(e, x[2]))
      if (!l.length) return
      const x = l[Math.floor(r.rng() * l.length)]
      const s = startSite(r.state, e.id, kind, `${x[0]}–${x[1]}`, `New Railway Between ${x[0]} and ${x[1]}`, r.turn, x[2])
      add(r, kind, [e.id], `${e.name} Connects ${x[0]} and ${x[1]} by a New Railway`, `The line of ${x[2].toLocaleString('en-US')} kilometres costs ${usdText(s.costUsd)}. The first train should run in ${yearOf(s.dueTurn)}.`, 1.5)
      return
    }
    const c = CITIES[e.id]
    const place = c ? c[Math.floor(r.rng() * c.length)][0] : e.capital
    const s = startSite(r.state, e.id, kind, place, kind === 'airport' ? `Enlarged Airport of ${place}` : `New University of ${place}`, r.turn)
    add(r, kind, [e.id], kind === 'airport' ? `${e.name} Enlarges the Airport of ${place}` : `${e.name} Founds a New University in ${place}`, `The government spends ${usdText(s.costUsd)}. The work should be finished in ${yearOf(s.dueTurn)}.`, 1)
  }
  plan('airport', 0.45)
  plan('rail_link', 0.4)
  plan('university', 0.35)
}

/** Large projects sometimes miss their deadline -- once each. */
export function delays(r: Day): void {
  const d = diaryOf(r.state)
  const hit = (e: WorldEntity, title: string, usd: number, due: number, start: number): { due: number; more: number } => {
    const due2 = due + Math.max(8, Math.round((due - start) * (0.15 + r.rng() * 0.25)))
    const more = Math.round(usd * (0.04 + r.rng() * 0.08))
    e.economy.treasuryUsd -= more
    nudgeMood(r.state, e.id, -0.4)
    const why = ['a shortage of skilled workers', 'dearer building materials', 'problems with the ground', 'a legal dispute with residents', 'mistakes in the planning'][Math.floor(r.rng() * 5)]
    add(r, 'delay', [e.id], `Delay in ${e.name}: ${title}`, `It will not be ready before ${formatGameDate(due2)} and costs ${usdText(more)} more. The reason is ${why}.`, usd > 5e9 ? 2 : 1)
    return { due: due2, more }
  }
  for (const s of d.sites) {
    const e = r.state.entities[s.countryId]
    if (s.delayed || s.dueTurn - r.turn > 12 || s.dueTurn - r.turn < 1) continue
    s.delayed = true // each deadline is looked at once
    if (r.rng() > 0.2) continue
    const x = hit(e, s.title, s.costUsd, s.dueTurn, s.turn)
    s.dueTurn = x.due
    s.costUsd += x.more
  }
  for (const e of r.alive) for (const p of e.projects ?? []) {
    if (p.status !== 'in_progress' || p.costUsd < 2e9 || PROJECTS[p.type].category !== 'infrastructure' || p.completeTurn - r.turn > 12 || p.completeTurn - r.turn < 1 || d.late.includes(p.id)) continue
    d.late.push(p.id)
    if (r.rng() > 0.15) continue
    const x = hit(e, projectLabel(PROJECTS[p.type], p.quantity), p.costUsd, p.completeTurn, p.startTurn)
    for (const w of lifeOf(r.state).works) if (w.countryId === e.id && w.turn === p.startTurn && w.completeTurn === p.completeTurn) w.completeTurn = x.due
    p.completeTurn = x.due
    p.costUsd += x.more
  }
  if (d.late.length > 120) d.late.splice(0, d.late.length - 120)
}

/** A foreign company opens a regional headquarters. */
export function openOffice(state: WorldState, c: Company, hostId: string, turn: number, rng: () => number): number {
  const jobs = 100 + Math.round(rng() * 14) * 50
  const usd = Math.min(Math.max(0, c.cash) * 0.05, jobs * 1e5)
  c.cash = Math.round(c.cash - usd)
  c.quality = round(clamp(c.quality + 0.3, 0, 100), 1)
  c.log = [...c.log, { turn, text: `Opened a regional headquarters in ${nameOf(state, hostId)}` }].slice(-20)
  jobless(state.entities[hostId], jobs)
  const d = diaryOf(state)
  d.offices.push({ companyId: c.id, hostId, turn, jobs })
  if (d.offices.length > 250) d.offices.shift()
  adjustOpinion(state, c.countryId, hostId, 0.4)
  return jobs
}
/** How inviting a country is for foreign companies, 0-1. */
export const appeal = (e: WorldEntity): number => clamp((e.government.stability - 35) / 60, 0, 1) * clamp(1.1 - e.population.unrest / 100, 0, 1) * clamp(1.2 - e.economy.taxRatePct / 80, 0.3, 1)
export function suitors(state: WorldState, hostId: string): Company[] {
  const d = diaryOf(state)
  return Object.values(state.sim!.companies ?? {}).filter((c) => c.status === 'active' && c.countryId !== hostId && living(state, c.countryId) && c.cash > 1e8 && state.entities[c.countryId].economy.gdpUsd > 3e11 && (state.entities[c.countryId].relations.find((x) => x.otherEntityId === hostId)?.opinion ?? 0) > -15 && !d.offices.some((o) => o.companyId === c.id && o.hostId === hostId))
}
export function headquarters(r: Day): void {
  const host = weighted(r, r.alive.filter((e) => !r.atWar.has(e.id) && e.economy.gdpUsd > 2e10), (e) => appeal(e) ** 2 * Math.pow(e.economy.gdpUsd / 1e9, 0.35))
  if (!host || r.rng() > 0.7 || recently(r.state, 'headquarters', [host.id], 120)) return
  const c = weighted(r, suitors(r.state, host.id), (x) => Math.sqrt(x.revenue))
  if (!c) return
  const jobs = openOffice(r.state, c, host.id, r.turn, r.rng)
  add(r, 'headquarters', [host.id, c.countryId], `${c.name} Opens a Regional Headquarters in ${host.capital}`, `The company from ${nameOf(r.state, c.countryId)} brings ${jobs} well-paid jobs to ${host.name}.`, 1)
}

export interface BudgetView { balancePct: number; balanceUsd: number; text: string; sound: boolean }
export function budgetView(e: WorldEntity): BudgetView {
  const b = budgetBalancePct(e)
  const usd = Math.abs((b / 100) * e.economy.gdpUsd)
  return { balancePct: b, balanceUsd: usd, sound: b > -4, text: `${b >= 0 ? `A surplus of ${usdText(usd)} (${b.toFixed(1)}% of GDP)` : `New debt of ${usdText(usd)} (${Math.abs(b).toFixed(1)}% of GDP)`} is expected. ${usdText(defenceBudgetUsd(e))} goes to defence. Public debt stands at ${Math.round(e.economy.debtToGdpPct)}% of GDP.` }
}
/** The largest economies present their budgets at the start of the year. */
export function budgets(r: Day): void {
  const d = diaryOf(r.state)
  const y = yearOf(r.turn)
  if (d.budgetYear >= y || monthOf(r.turn) < 2) return
  d.budgetYear = y
  const l = r.alive.filter((e) => !e.isPlayerControlled).sort((a, b) => b.economy.gdpUsd - a.economy.gdpUsd).slice(0, 15)
  l.forEach((e, i) => {
    const v = budgetView(e)
    nudgeMood(r.state, e.id, v.sound ? 0.2 : -0.3)
    add(r, 'budget', [e.id], `${e.name} Presents Its Budget for ${y}`, v.text, i < 2 ? 2 : 1)
  })
}

export const campaignCost = (e: WorldEntity): number => clamp(e.economy.gdpUsd * 5e-5, 2e6, 8e8)
/** More visitors for some years; the effect fades like any advertising. */
export function advertise(state: WorldState, id: string, k = 1): void {
  const b = state.sim!.nations[id].bonuses
  b.tourismPush = round(clamp((b.tourismPush ?? 0) + 0.1 * k, 0, 0.8), 4)
  state.entities[id].economy.treasuryUsd -= campaignCost(state.entities[id])
}
export function tourismDrives(r: Day): void {
  if (r.rng() > 0.5) return
  const e = someone(r, (x) => { const c = r.state.sim!.nations[x.id].culture; return !!c && !r.atWar.has(x.id) && x.economy.treasuryUsd > campaignCost(x) * 5 && (c.tourismUsd / x.economy.gdpUsd > 0.025 || c.visitorsM < c.visitors0 * 0.95) && !recently(r.state, 'tourism', [x.id], 300) })
  if (!e) return
  const c = r.state.sim!.nations[e.id].culture!
  advertise(r.state, e.id)
  add(r, 'tourism', [e.id], `${e.name} Invites the World`, `A campaign in many countries shows its beaches, cities and food. ${c.visitorsM.toFixed(1)} million visitors a year come at the moment${c.visitorsM < c.visitors0 * 0.95 ? ', fewer than in earlier years' : ''}.`, 1)
}
