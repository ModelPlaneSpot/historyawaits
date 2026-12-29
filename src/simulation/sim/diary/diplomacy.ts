import type { WorldEntity, WorldState } from '@/domain/schemas'
import { adjustOpinion } from '../../modules/diplomacy'
import { changeConduct } from '../relations'
import { generateName } from '../people'
import { nudgeMood } from '../politics'
import { hasEmbassy, isRecalled } from '../life/abroad'
import { lifeOf } from '../life/store'
import { adjectiveless as of, fighting, listed, living, nameOf, op } from '../order/base'
import { leaderOf } from '../order/leaders'
import { add, boss, cap, daysPassed, foes, matter, minister, partner, recently, someone, talking, yearOf, type Day } from './base'
import { PACTS } from './data'
import { diaryOf } from './store'

/** Entries 1-10: what governments say to and about each other. */
const nm = (r: Day, id: string) => nameOf(r.state, id)

export function ministersMeet(r: Day): void {
  for (let i = 0; i < 2; i++) {
    const a = someone(r)
    const b = a && partner(r, a, (e, o) => o > -60 && talking(r.state, a.id, e.id) && !recently(r.state, 'ministers_meet', [a.id, e.id], 90))
    if (!a || !b) continue
    const cold = op(r, a.id, b.id) < -15
    const good = r.rng() < (cold ? 0.55 : 0.88)
    adjustOpinion(r.state, a.id, b.id, good ? (cold ? 2 : 1) : -1)
    add(r, 'ministers_meet', [a.id, b.id], `Foreign Ministers of ${a.name} and ${b.name} Meet in ${b.capital}`, `${cap(minister(r.state, a.id, 'foreign'))} and ${minister(r.state, b.id, 'foreign')} spoke about ${matter(r.state, a.id, b.id, r.rng)}. ${good ? (cold ? 'Both sides called the talks a first step.' : 'Relations are a little closer.') : 'They parted without agreeing.'}`, cold ? 2 : 1)
  }
}

export const wonRecently = (state: WorldState, id: string, ticks = 20): boolean => { const t = state.sim?.nations[id]?.politics.lastElectionTurn; return t != null && t > 0 && state.turn - t <= ticks }
export function congratulations(r: Day): void {
  for (const e of r.alive) {
    const t = r.state.sim!.nations[e.id].politics.lastElectionTurn
    if (t == null || t <= r.from || t > r.turn || t === 0) continue
    const l = r.alive.filter((x) => x.id !== e.id && !x.isPlayerControlled && op(r, x.id, e.id) > 15).sort((a, b) => b.economy.gdpUsd - a.economy.gdpUsd).slice(0, 5)
    if (!l.length || (e.economy.gdpUsd < 1e11 && !e.isPlayerControlled)) continue
    for (const x of l) adjustOpinion(r.state, x.id, e.id, 0.5)
    add(r, 'win_congrats', [e.id, ...l.map((x) => x.id)], `World Leaders Congratulate ${boss(r.state, e.id)} of ${e.name}`, `After the election in ${e.name}, congratulations came from ${listed(l.map((x) => x.name))}.`, 1)
  }
}

export function sendAmbassador(state: WorldState, a: string, b: string, turn: number): string {
  const d = diaryOf(state)
  const name = generateName(state, a, `amb|${a}|${b}|${turn}`, turn % 2 ? 'f' : 'm')
  d.ambassadors[`${a}|${b}`] = { name, turn }
  const keys = Object.keys(d.ambassadors)
  if (keys.length > 400) delete d.ambassadors[keys.sort((x, y) => d.ambassadors[x].turn - d.ambassadors[y].turn)[0]]
  delete lifeOf(state).recalled[`${a}|${b}`]
  adjustOpinion(state, a, b, 0.5)
  return name
}
export function ambassadors(r: Day): void {
  for (let i = 0; i < 2; i++) {
    const a = someone(r)
    // An ambassador usually stays for some three years.
    const b = a && partner(r, a, (e) => hasEmbassy(r.state, a.id, e.id) && !isRecalled(r.state, a.id, e.id) && !foes(r.state, a.id, e.id) && r.turn - (diaryOf(r.state).ambassadors[`${a.id}|${e.id}`]?.turn ?? -999) > 360)
    if (!a || !b) continue
    const old = diaryOf(r.state).ambassadors[`${a.id}|${b.id}`]?.name
    const name = sendAmbassador(r.state, a.id, b.id, r.turn)
    add(r, 'ambassador', [a.id, b.id], `${a.name} Appoints a New Ambassador to ${b.name}`, `${name} takes over the embassy in ${b.capital}${old ? ` from ${old}` : ''} and has presented the letters of appointment to ${boss(r.state, b.id)}.`, 1)
  }
}

export interface Pact { name: string; years: number; ids: string[]; big: boolean }
const round = (n: number) => n % 5 === 0 || n === 1
export function anniversariesIn(state: WorldState, from: number, turn: number): Pact[] {
  const days = daysPassed(from, turn)
  const old = PACTS.filter((p) => days.includes(p.md)).map((p) => ({ name: p.name, years: yearOf(turn) - p.year, ids: p.ids.filter((x) => living(state, x)) }))
  // The same day of the year, for what was signed during the game.
  const young = Object.values(state.treaties).filter((t) => t.active && t.signedTurn > 0 && turn - t.signedTurn > 60).flatMap((t) => {
    const years = Math.floor((turn - t.signedTurn) / 121.75)
    const mine = t.memberIds.includes(state.playerEntityId)
    if (!mine && (years % 10 !== 0 || t.memberIds.reduce((a, x) => a + (state.entities[x]?.economy.gdpUsd ?? 0), 0) < 1e12)) return []
    return years > 0 && years > Math.floor((from - t.signedTurn) / 121.75) && round(years) ? [{ name: `their ${t.type.replace(/_/g, ' ').replace('defense', 'defence')} agreement`, years, ids: t.memberIds.filter((x) => living(state, x)) }] : []
  })
  return [...old, ...young].filter((p) => p.ids.length > 1).map((p) => ({ ...p, big: p.years % 25 === 0 || p.years % 10 === 0 }))
}
export function anniversaries(r: Day): void {
  for (const p of anniversariesIn(r.state, r.from, r.turn)) {
    const [a] = p.ids
    const cold = p.ids.some((x) => p.ids.some((y) => x !== y && (foes(r.state, x, y) || op(r, x, y) < -40)))
    if (!cold) for (const x of p.ids.slice(1, 5)) adjustOpinion(r.state, a, x, p.big ? 1.5 : 0.7)
    const who = p.ids.length > 6 ? `${p.ids.length} countries` : listed(p.ids.map((x) => nm(r, x)))
    add(r, 'anniversary', p.ids, `${p.years} ${p.years === 1 ? 'Year' : 'Years'} Since ${p.name}`, cold ? `${cap(who)} let the day pass without a common ceremony: relations are too poor.` : `${cap(who)} commemorate the day with ${p.big ? 'a large ceremony and speeches by their leaders' : 'a short ceremony'}.`, p.big ? 2.5 : 1)
  }
}

/** Public disagreement: opposite votes at the UN, or friends of opposite
 *  sides in a war. */
export function disagreements(r: Day): void {
  const l: { a: WorldEntity; b: WorldEntity; why: string }[] = []
  const E = r.state.entities
  for (const x of r.order.un.resolutions) {
    if (x.passed == null || x.voteTurn <= r.from || x.voteTurn > r.turn) continue
    const side = (v: string) => Object.keys(x.votes).filter((k) => x.votes[k] === v && living(r.state, k) && k !== r.state.playerEntityId).sort((a, b) => E[b].economy.gdpUsd - E[a].economy.gdpUsd).slice(0, 5)
    for (const a of side('yes')) for (const b of side('no')) l.push({ a: E[a], b: E[b], why: `the UN resolution “${x.title}”. ${E[a].name} voted yes and ${E[b].name} no` })
  }
  for (const w of Object.values(r.state.wars)) {
    const [x, y] = [w.attackerIds[0], w.defenderIds[0]]
    if (!w.active || !living(r.state, x) || !living(r.state, y)) continue
    const inIt = new Set([...w.attackerIds, ...w.defenderIds])
    const for_ = (p: string, q: string) => r.alive.filter((e) => !inIt.has(e.id) && !e.isPlayerControlled && op(r, e.id, p) > 25 && op(r, e.id, q) < 0).sort((a, b) => b.economy.gdpUsd - a.economy.gdpUsd).slice(0, 3)
    for (const a of for_(x, y)) for (const b of for_(y, x)) l.push({ a, b, why: `the war between ${nm(r, x)} and ${nm(r, y)}. ${a.name} understands ${nm(r, x)}, while ${b.name} stands by ${nm(r, y)}` })
  }
  const open = l.filter((x) => x.a.id !== x.b.id && !recently(r.state, 'disagreement', [x.a.id, x.b.id], 90))
  if (!open.length || r.rng() > 0.6) return
  const x = open[Math.floor(r.rng() * open.length)]
  adjustOpinion(r.state, x.a.id, x.b.id, -1)
  add(r, 'disagreement', [x.a.id, x.b.id], `${x.a.name} and ${x.b.name} Disagree in Public`, `The two governments are at odds over ${x.why}.`, 2)
}

/** What a government can be proud of, or has to explain. */
export function record(e: WorldEntity): { text: string; good: boolean } {
  const c = e.economy
  const l: [number, string, boolean][] = [
    [c.growthRatePct > 2 ? c.growthRatePct : 0, `the economy, which is growing by ${c.growthRatePct.toFixed(1)}% a year`, true],
    [c.growthRatePct < 0 ? 2 - c.growthRatePct * 2 : 0, `the economy, which is shrinking by ${Math.abs(c.growthRatePct).toFixed(1)}% a year`, false],
    [c.inflationPct > 6 ? c.inflationPct / 3 : 0, `prices, which are rising by ${c.inflationPct.toFixed(1)}% a year`, false],
    [c.unemploymentRatePct > 9 ? c.unemploymentRatePct / 4 : 0, `unemployment of ${c.unemploymentRatePct.toFixed(1)}%`, false],
    [c.unemploymentRatePct < 4 ? 2 : 0, `unemployment of only ${c.unemploymentRatePct.toFixed(1)}%`, true],
    [e.population.unrest > 50 ? 4 : 0, 'the protests in the country', false],
  ]
  const top = l.sort((a, b) => b[0] - a[0])[0]
  return top[0] > 0 ? { text: top[1], good: top[2] } : { text: 'the work of the government', good: true }
}
export function pressTopics(state: WorldState, id: string, turn: number): string {
  const n = [...state.news].reverse().find((x) => turn - x.turn <= 15 && x.entityIds.includes(id) && x.importance !== 'minor')
  return n ? `“${n.headline}”` : ''
}
export function pressConferences(r: Day): void {
  const e = someone(r, (x) => x.economy.gdpUsd > 2e11 && !recently(r.state, 'press', [x.id], 100))
  if (!e) return
  const x = record(e)
  const news = pressTopics(r.state, e.id, r.turn)
  nudgeMood(r.state, e.id, x.good ? 0.4 : -0.2)
  add(r, 'press', [e.id], `${boss(r.state, e.id)} Faces the Press in ${e.capital}`, `Journalists asked about ${x.text}${news ? `, and about the news ${news}` : ''}. ${x.good ? 'The government sees its course confirmed.' : 'The government promised to do more.'}`, 1)
}

export interface Stand { pro: string[]; contra: string[]; calm: number }
/** Where every uninvolved government stands on a war. */
export function stands(state: WorldState, a: string, b: string, inIt: string[]): Stand {
  const s: Stand = { pro: [], contra: [], calm: 0 }
  for (const e of Object.values(state.entities)) {
    if (inIt.includes(e.id) || e.isPlayerControlled || !e.territoryRegionIds.length) continue
    const o = (x: string) => e.relations.find((y) => y.otherEntityId === x)?.opinion ?? 0
    const d = o(a) - o(b)
    if (d > 28) s.pro.push(e.id)
    else if (d < -28) s.contra.push(e.id)
    else s.calm += 1
  }
  const by = (l: string[]) => l.sort((x, y) => state.entities[y].economy.gdpUsd - state.entities[x].economy.gdpUsd)
  by(s.pro); by(s.contra)
  return s
}
export function positions(r: Day): void {
  const some = (l: string[]) => (l.length ? `${listed([...l.slice(0, 4).map((x) => nm(r, x)), ...(l.length > 4 ? [`${l.length - 4} more`] : [])])}` : 'nobody')
  for (const w of Object.values(r.state.wars)) {
    if (!w.active || w.startTurn <= r.from || w.startTurn > r.turn) continue
    const [a, b] = [w.attackerIds[0], w.defenderIds[0]]
    const s = stands(r.state, a, b, [...w.attackerIds, ...w.defenderIds])
    add(r, 'position', [a, b, ...s.pro.slice(0, 3), ...s.contra.slice(0, 3)], `Governments Take Positions on the War Between ${nm(r, a)} and ${nm(r, b)}`, `Behind ${nm(r, a)}: ${some(s.pro)}. Behind ${nm(r, b)}: ${some(s.contra)}. ${s.calm} governments call for calm.`, 3)
  }
  const ev = (r.state.sim!.events ?? []).filter((e) => e.turn > r.from && e.turn <= r.turn && ['major', 'critical'].includes(e.severity) && e.status === 'active' && e.ids.length > 1 && e.ids.every((x) => living(r.state, x)))[0]
  if (!ev) return
  const [a, b] = ev.ids
  const s = stands(r.state, a, b, ev.ids)
  if (s.pro.length + s.contra.length < 3) return
  add(r, 'position', [a, b, ...s.pro.slice(0, 2), ...s.contra.slice(0, 2)], `Official Statements on: ${ev.title}`, `Closer to ${nm(r, a)}: ${some(s.pro)}. Closer to ${nm(r, b)}: ${some(s.contra)}. ${s.calm} governments take no side.`, 1.5)
}

export function condolences(r: Day): void {
  // Great losses move the whole world: sim/affairs/world.ts.
  for (const t of lifeOf(r.state).tragedies.filter((x) => x.turn > r.from && x.turn <= r.turn && x.deaths < 100)) {
    const e = r.state.entities[t.countryId]
    if (!e || !living(r.state, e.id) || recently(r.state, 'condolence', [e.id], 10)) continue
    const l = r.alive.filter((x) => x.id !== e.id && !x.isPlayerControlled && op(r, x.id, e.id) > 0).sort((a, b) => b.economy.gdpUsd * (0.3 + op(r, b.id, e.id) / 100) - a.economy.gdpUsd * (0.3 + op(r, a.id, e.id) / 100)).slice(0, 5)
    if (!l.length) continue
    for (const x of l) adjustOpinion(r.state, x.id, e.id, 0.6)
    add(r, 'condolence', [e.id, ...l.map((x) => x.id)], `Condolences for ${e.name}`, `After ${t.why}, messages of sympathy came from the leaders of ${listed(l.map((x) => x.name))}.`, t.deaths > 500 || t.deaths === 0 ? 2 : 1)
  }
}

/** Leaders ring each other when something is urgent. */
export function phoneCalls(r: Day): void {
  const war = fighting(r.state)
  for (let i = 0; i < 2; i++) {
    const a = someone(r, (e) => leaderOf(r.state, e.id) != null)
    const b = a && partner(r, a, (e, o) => (war.has(e.id) || (o < -30 && o > -85) || e.population.unrest > 65) && !recently(r.state, 'phone', [a.id, e.id], 60))
    if (!a || !b) continue
    const o = op(r, a.id, b.id)
    const enemy = foes(r.state, a.id, b.id)
    const why = enemy ? 'the fighting between their countries' : war.has(b.id) ? `the war ${b.name} is fighting` : o < -30 ? 'the tension between their countries' : `the unrest in ${b.name}`
    adjustOpinion(r.state, a.id, b.id, enemy ? 0.5 : 1)
    if (o < -30) changeConduct(r.state, a.id, { credibility: 0.2 })
    add(r, 'phone', [a.id, b.id], `${boss(r.state, a.id)} Calls ${boss(r.state, b.id)}`, `The leaders of ${a.name} and ${b.name} spoke by telephone about ${why}. ${enemy ? 'Neither side gave way, but the line stays open.' : 'They agreed to stay in touch.'}`, enemy ? 3 : 1)
  }
}

export function delegations(r: Day): void {
  const a = someone(r)
  const b = a && partner(r, a, (e, o) => o > 0 && talking(r.state, a.id, e.id) && !recently(r.state, 'delegation', [a.id, e.id], 120))
  if (!a || !b) return
  adjustOpinion(r.state, a.id, b.id, 1)
  const t = matter(r.state, a.id, b.id, r.rng)
  add(r, 'delegation', [a.id, b.id], `Delegation From ${a.name} Arrives in ${b.name}`, `${8 + Math.floor(r.rng() * 40)} officials and experts are in ${b.capital} for talks about ${t}. ${of(b.name)} government hopes for closer cooperation.`, 0.8)
}
