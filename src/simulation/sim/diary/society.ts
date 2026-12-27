import type { WorldState } from '@/domain/schemas'
import { adjustOpinion } from '../../modules/diplomacy'
import { turnToDate } from '../../gameDate'
import { clamp, round } from '../ids'
import { nudgeMood } from '../politics'
import { medianAge } from '../society'
import { celebrating, isMourning } from '../life/home'
import { lifeOf } from '../life/store'
import { NATIONAL_DAY } from '../life/days'
import { fighting, listed, living, nameOf, op } from '../order/base'
import { add, foes, isPlayer, monthOf, recently, weighted, yearOf, type Day } from './base'
import { CENSUS, CUPS, FESTIVALS, type Cup } from './data'
import { diaryOf } from './store'

/** Entries 27-30: counting people, sport, festivals, days abroad. */
const spread = (id: string) => [...id].reduce((a, c) => a * 31 + c.charCodeAt(0), 7)
export const censusOf = (id: string): { year: number; every: number } => CENSUS[id] ?? { year: 2027 + (spread(id) % 10), every: 10 }
export const nextCensus = (id: string, year: number): number => { const c = censusOf(id); return c.year >= year ? c.year : year + ((c.every - ((year - c.year) % c.every)) % c.every) }
const millions = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e8 ? 0 : 1)} million` : Math.round(n).toLocaleString('en-US'))
/** The real figures of the country, compared with the last count. */
export function count(state: WorldState, id: string, turn: number): string {
  const e = state.entities[id]
  const d = diaryOf(state)
  const was = d.censuses[id]
  d.censuses[id] = { turn, people: e.population.total }
  const s = state.sim!.nations[id].society
  const change = was ? (e.population.total / was.people - 1) * 100 : 0
  const years = was ? Math.round((turn - was.turn) / 121.75) : 0
  return `${millions(e.population.total)} people live in the country${was && years > 0 ? `, ${Math.abs(change).toFixed(1)}% ${change >= 0 ? 'more' : 'fewer'} than ${years === 1 ? 'a year' : `${years} years`} ago` : ''}. ${Math.round(e.population.urbanizationPct)}% live in cities${s ? `, and half of all people are younger than ${Math.round(medianAge(s))}` : ''}. The population is ${e.population.growthRatePct >= 0 ? 'growing' : 'shrinking'} by ${Math.abs(e.population.growthRatePct).toFixed(1)}% a year.`
}
export function censuses(r: Day): void {
  const d = diaryOf(r.state)
  if (d.counting != null && d.counting <= r.turn) {
    d.counting = null
    const me = r.state.entities[r.state.playerEntityId]
    me.population.unrest = clamp(me.population.unrest - 0.5, 0, 100)
    nudgeMood(r.state, me.id, 0.3)
    add(r, 'census', [me.id], `${me.name} Publishes the Results of Its Census`, `${count(r.state, me.id, r.turn)} Schools, hospitals and housing can now be planned better.`, 2)
  }
  const y = yearOf(r.turn)
  const m = monthOf(r.turn)
  for (const e of r.alive) {
    const c = censusOf(e.id)
    if (y < c.year || (y - c.year) % c.every !== 0 || m < 1 + (spread(e.id) % 12) || r.turn - (d.censuses[e.id]?.turn ?? -999) < 240 || r.atWar.has(e.id)) continue
    add(r, 'census', [e.id], `${e.name} Publishes the Results of Its Census`, count(r.state, e.id, r.turn), e.population.total > 5e7 ? 2 : 1)
  }
}

/** Who wins: the strength of the teams, and luck. A country at war or no
 *  longer on the map does not take part. */
export function playCup(r: Day, c: Cup): [string, string] | null {
  const war = fighting(r.state)
  const l = Object.keys(c.teams).filter((x) => living(r.state, x) && !(war.has(x) && r.state.entities[x].population.unrest > 60))
  const w = (x: string) => c.teams[x] ** 2
  const first = weighted(r, l, w)
  const second = first && weighted(r, l.filter((x) => x !== first), w)
  return first && second ? [first, second] : null
}
export function cups(r: Day): void {
  const now = turnToDate(r.turn)
  const y = now.getUTCFullYear()
  const m = now.getUTCMonth() + 1
  const before = turnToDate(Math.max(0, r.from))
  for (const c of CUPS) {
    // Decided in the look that first reaches the month of the final.
    if (y < c.year || (y - c.year) % c.every !== 0 || m < c.month || (r.from > 0 && before.getUTCFullYear() === y && before.getUTCMonth() + 1 >= c.month)) continue
    const x = playCup(r, c)
    if (!x) continue
    const [a, b] = x
    nudgeMood(r.state, a, 1.2 * c.crowd)
    nudgeMood(r.state, b, 0.3 * c.crowd)
    const k = r.state.sim!.nations[a].culture
    if (k) k.softPower = round(clamp(k.softPower + 0.5 * c.crowd, 0, 98), 2)
    const table = c.name.startsWith('the medal')
    add(r, 'sport', [a, b], `${nameOf(r.state, a)} Wins ${c.name} ${y}`, `${nameOf(r.state, b)} comes second. ${table ? 'The athletes are welcomed home as heroes.' : `People celebrate in the streets of ${r.state.entities[a].capital} all night.`}`, 2 + c.crowd)
  }
}

/** A festival with guests from friendly countries. */
export function celebrate(state: WorldState, id: string, guests: string[], k = 1): void {
  const c = state.sim!.nations[id].culture
  if (c) c.softPower = round(clamp(c.softPower + 0.25 * k, 0, 98), 2)
  for (const g of guests) adjustOpinion(state, id, g, 0.7 * k)
  nudgeMood(state, id, 0.4 * k)
}
export const guestsOf = (state: WorldState, id: string, n: number): string[] => state.entities[id].relations.filter((x) => x.opinion > 15 && living(state, x.otherEntityId) && !foes(state, id, x.otherEntityId)).sort((a, b) => b.opinion - a.opinion || a.otherEntityId.localeCompare(b.otherEntityId)).slice(0, n * 3).filter((_, i) => i % 3 === 0).map((x) => x.otherEntityId)
export function festivals(r: Day): void {
  const m = monthOf(r.turn)
  const l = FESTIVALS.filter((f) => f[1] === m && living(r.state, f[0]) && !r.atWar.has(f[0]) && !isMourning(r.state, f[0]) && !recently(r.state, 'festival', [f[0]], 25))
  if (!l.length) return
  const f = l[Math.floor(r.rng() * l.length)]
  const guests = guestsOf(r.state, f[0], 3)
  celebrate(r.state, f[0], guests)
  add(r, 'festival', [f[0], ...guests], `${nameOf(r.state, f[0])} Celebrates ${f[2]}`, `Visitors and artists from many countries take part${guests.length ? `, with guests of honour from ${listed(guests.map((x) => nameOf(r.state, x)))}` : ''}.`, 1)
}

/** National days are also celebrated in the embassies abroad. */
export function feastsAbroad(r: Day): void {
  for (let t = r.from + 1; t <= r.turn; t++) for (const id of celebrating(t)) {
    const e = r.state.entities[id]
    if (!e || !living(r.state, id) || isMourning(r.state, id) || (e.economy.gdpUsd < 5e11 && !isPlayer(r, id))) continue
    const l = (lifeOf(r.state).posts[id] ?? []).filter((x) => living(r.state, x) && op(r, id, x) > 15).sort((a, b) => op(r, id, b) - op(r, id, a) || a.localeCompare(b)).slice(0, 3)
    if (!l.length) continue
    for (const x of l) adjustOpinion(r.state, id, x, 0.3)
    add(r, 'embassy_feast', [id, ...l], `${e.name} Celebrates ${NATIONAL_DAY[id].name} Abroad`, `Its embassies invited guests to receptions in ${listed(l.map((x) => r.state.entities[x].capital))}.`, 0.8)
  }
}
