import { grieve } from '../life/store'
import type { ConferenceKind, CrisisKind, DealKind, Good, HistoryRecord, LastingEffect, MemoryKind, NationSim, Region, WorldEntity, WorldEvent, WorldState } from '@/domain/schemas'
import graphData from '@/data/generated/regionGraph.json'
import { isAlive } from '@/igpt/context'
import { doctrineFor, type Doctrine } from '@/igpt/doctrines'
import { TICKS_PER_YEAR, turnToDate } from '../../gameDate'
import { adjustOpinion, applyLiftSanction, applySanction, isSanctioning } from '../../modules/diplomacy'
import { possessive } from '../../modules/dispatch'
import { forcesOf } from '../../modules/military'
import { draftTerms, termText } from '../../modules/peace'
import { LANDLOCKED } from '../../modules/projects'
import { answerDeal, blocked, newDeal, signDeal } from '../agreements'
import { usdText } from '../civicOrders'
import { organizeConference } from '../conferences'
import { startCrisis } from '../crises'
import { GOOD_INDEX, GOOD_INFO } from '../goods'
import { clamp, hash01, nextSimId, round } from '../ids'
import { opinionOf } from '../negotiation'
import { nudgeMood } from '../politics'
import { areAllied, atWarTogether, changeConduct, conductOf, endTreaty, remember, threatOf, TREATY_NAME, treatiesBetween } from '../relations'
import { setBilateralTariff } from '../tradePolicy'

/**
 * What an event can see and what it can do.
 *
 * Every condition of an event is a question to this class, and every change
 * it makes goes through one of the "effects" below. An effect both changes
 * the world and writes the sentence that says so, so the text the player
 * reads cannot differ from what happened. In a dry run (`dry`) it writes the
 * sentence only: that is how a proposal or a button shows its consequences.
 */
const GRAPH = graphData as unknown as Record<string, (number | string)[]>
export const MONTH = 10
export const months = (n: number): number => Math.round(n * MONTH)

/** Facts about the whole world, worked out once per event. */
export interface Scene {
  state: WorldState
  turn: number
  alive: WorldEntity[]
  /** Countries sharing a land border today. */
  borders: Map<string, Set<string>>
  /** Recent history records of each country. */
  news: Map<string, HistoryRecord[]>
  wars: Map<string, Set<string>>
  /** Land in dispute: "claimant|holder" and one such region. */
  claims: Map<string, string>
}
const RECENT = 150

export function buildScene(state: WorldState, turn: number): Scene {
  const alive = Object.values(state.entities).filter((e) => isAlive(e) && e.population.total > 0 && state.sim?.nations[e.id])
  const borders = new Map<string, Set<string>>()
  // Land can be held by somebody who is no working country (rebels, a state
  // that has just fallen). Events are only about countries.
  const real = new Set(alive.map((e) => e.id))
  for (const [id, row] of Object.entries(GRAPH)) {
    const a = state.regions[id]?.controllerId
    if (!a || !real.has(a)) continue
    for (let i = 2; i < row.length; i++) {
      const b = state.regions[row[i] as string]?.controllerId
      if (!b || b === a || !real.has(b)) continue
      let s = borders.get(a)
      if (!s) borders.set(a, (s = new Set()))
      s.add(b)
    }
  }
  const news = new Map<string, HistoryRecord[]>()
  const h = state.sim!.history
  for (let i = h.length - 1; i >= 0 && turn - h[i].turn <= RECENT; i--) for (const id of h[i].entityIds) {
    const l = news.get(id)
    if (l) l.push(h[i])
    else news.set(id, [h[i]])
  }
  const wars = new Map<string, Set<string>>()
  for (const w of Object.values(state.wars)) {
    if (!w.active) continue
    for (const [us, them] of [[w.attackerIds, w.defenderIds], [w.defenderIds, w.attackerIds]]) for (const id of us) {
      const s = wars.get(id) ?? new Set()
      for (const x of them) s.add(x)
      wars.set(id, s)
    }
  }
  const claims = new Map<string, string>()
  for (const r of Object.values(state.regions)) for (const c of r.contestedByIds) if (c !== r.controllerId && !claims.has(`${c}|${r.controllerId}`)) claims.set(`${c}|${r.controllerId}`, r.id)
  return { state, turn, alive, borders, news, wars, claims }
}

/** Goods in running text. */
const good = (g: Good) => GOOD_INFO[g].label.toLowerCase()
export { good as goodName }
const sign = (v: number, d = 1) => `${v > 0 ? '+' : '−'}${Math.abs(v).toFixed(d).replace(/\.0$/, '')}`

export class Ctx {
  why: string[] = []
  effects: string[] = []
  lasting: LastingEffect[] = []
  undo: WorldEvent['undo'] = []
  dry = false
  /** Months its lasting effects stay. */
  span = 6
  /** Set by effects that settle the matter. */
  settled: string | null = null

  readonly scene: Scene
  readonly ids: string[]
  readonly rng: () => number
  data: Record<string, string | number>

  constructor(scene: Scene, ids: string[], rng: () => number, data: Record<string, string | number> = {}) {
    this.scene = scene
    this.ids = ids
    this.rng = rng
    this.data = data
  }

  // ------------------------------------------------------------- who and where
  get s(): WorldState { return this.scene.state }
  get turn(): number { return this.scene.turn }
  get a(): WorldEntity { return this.s.entities[this.ids[0]] }
  get b(): WorldEntity { return this.s.entities[this.ids[1]] ?? this.a }
  /** A third country, where the event has one. */
  get x(): WorldEntity { return this.s.entities[this.ids[2]] ?? this.b }
  get A(): string { return this.a.name }
  get B(): string { return this.b.name }
  get X(): string { return this.x.name }
  get As(): string { return possessive(this.A) }
  get Bs(): string { return possessive(this.B) }
  get year(): number { return turnToDate(this.turn).getUTCFullYear() }
  n(e: WorldEntity): NationSim { return this.s.sim!.nations[e.id] }
  str(k: string): string { return String(this.data[k] ?? '') }
  num(k: string): number { return Number(this.data[k] ?? 0) }
  region(k = 'region'): Region | undefined { return this.s.regions[this.str(k)] }

  // --------------------------------------------------------------- conditions
  /** Points for a condition; remembers it as a reason. */
  f(cond: boolean, points: number, why: string): number {
    if (!cond) return 0
    if (why) this.why.push(why)
    return points
  }
  opinion(a: WorldEntity, b: WorldEntity): number { return opinionOf(this.s, a.id, b.id) }
  get op(): number { return Math.min(this.opinion(this.a, this.b), this.opinion(this.b, this.a)) }
  /** Points for bad (or good) relations, more the worse (better) they are. */
  bad(from = -10): number { const o = this.op; return this.f(o < from, 1 + (from - o) / 25, `Relations between ${this.A} and ${this.B} at ${Math.round(o)}`) }
  good(from = 15): number { const o = this.op; return this.f(o > from, 1 + (o - from) / 40, `Good relations between ${this.A} and ${this.B} (${Math.round(o)})`) }
  borderBetween(a: WorldEntity, b: WorldEntity): boolean { return this.scene.borders.get(a.id)?.has(b.id) ?? false }
  get border(): boolean { return this.borderBetween(this.a, this.b) }
  /** Land one of the two holds and the other claims. */
  get claimed(): Region | undefined { return this.s.regions[this.scene.claims.get(`${this.a.id}|${this.b.id}`) ?? this.scene.claims.get(`${this.b.id}|${this.a.id}`) ?? ''] }
  allied(a = this.a, b = this.b): boolean { return areAllied(this.s, a.id, b.id) }
  get fighting(): boolean { return atWarTogether(this.s, this.a.id, this.b.id) }
  atWar(e: WorldEntity): boolean { return this.scene.wars.has(e.id) }
  /** The country it fights a war started by it against, if any. */
  attacker(e: WorldEntity): string | null { return Object.values(this.s.wars).find((w) => w.active && !w.isCivilWar && w.attackerIds[0] === e.id)?.defenderIds[0] ?? null }
  civilWar(e: WorldEntity): boolean { return Object.values(this.s.wars).some((w) => w.active && w.isCivilWar && w.defenderIds[0] === e.id) }
  sanctions(a = this.a, b = this.b): boolean { return isSanctioning(this.s, a.id, b.id) }
  dem(e: WorldEntity): boolean { return e.government.type === 'democracy' }
  doc(e: WorldEntity): Doctrine { return doctrineFor(e) }
  get rivals(): boolean { return (this.doc(this.a).rivals ?? []).includes(this.b.id) || (this.doc(this.b).rivals ?? []).includes(this.a.id) }
  /** How much `o` fears `x`, 0-100. */
  fear(o: WorldEntity, x: WorldEntity): number { return threatOf(this.s, o.id, x.id).value }
  aggression(e: WorldEntity): number { return conductOf(this.s, e.id).aggression }
  approval(e: WorldEntity): number { return this.n(e).politics.approval }
  coast(e: WorldEntity): boolean { return !LANDLOCKED.has(e.id) }
  warheads(e: WorldEntity): number { return forcesOf(e).warheads }
  /** Output and use of a good, $ billion a year at starting prices. */
  makes(e: WorldEntity, g: Good): number { return this.n(e).trade.prod[GOOD_INDEX[g]] }
  uses(e: WorldEntity, g: Good): number { return this.n(e).trade.cons[GOOD_INDEX[g]] }
  /** Share of world output. */
  share(e: WorldEntity, g: Good): number { return this.makes(e, g) / Math.max(0.001, this.s.sim!.markets[g]?.supply ?? 1) }
  /** Share of its use that a country has to import, 0-1. */
  needs(e: WorldEntity, g: Good): number { return clamp(1 - this.makes(e, g) / Math.max(0.01, this.uses(e, g)), 0, 1) }
  lacks(e: WorldEntity, g: Good): number { return this.n(e).trade.shortage[GOOD_INDEX[g]] / Math.max(0.5, this.uses(e, g)) }
  price(g: Good): number { return this.s.sim!.markets[g]?.price ?? 1 }
  partners(a = this.a, b = this.b): boolean { const t = this.n(a).trade; return t.importPartners.includes(b.id) || t.exportPartners.includes(b.id) }
  /** Something in the recent history of a country, within so many ticks. */
  lately(e: WorldEntity, category: string, ticks: number, re?: RegExp): HistoryRecord | undefined {
    return this.scene.news.get(e.id)?.find((h) => this.turn - h.turn <= ticks && h.category === category && (!re || re.test(h.title)))
  }
  /** Ticks since the same two countries (or this one) saw such an event. */
  since(def: string, ...of: WorldEntity[]): number {
    const key = of.length ? `${def}|${of.map((e) => e.id).sort().join('|')}` : `${def}|${this.ids.slice(0, 2).sort().join('|')}`
    const t = this.s.sim!.eventLog?.[key]
    return t == null ? Infinity : this.turn - t
  }
  /** One of these happened between the two, no longer ago than `ticks`. */
  after(ticks: number, ...defs: string[]): string | null { return defs.find((d) => this.since(d) <= ticks) ?? null }
  treaty(type: string, a = this.a, b = this.b) { return treatiesBetween(this.s, a.id, b.id).find((t) => t.type === type && t.memberIds.length === 2) }
  crisis(a = this.a, b?: WorldEntity) { return Object.values(this.s.sim!.crises).find((c) => c.status === 'active' && c.partyIds.includes(a.id) && (!b || c.partyIds.includes(b.id))) }
  /** Organizations both belong to. */
  clubs(a = this.a, b = this.b) { return Object.values(this.s.sim!.orgs).filter((o) => o.active && o.memberIds.includes(a.id) && o.memberIds.includes(b.id)) }
  /** A deal the other side would sign as it stands, or with its conditions. */
  wouldSign(kind: DealKind): boolean {
    const d = this.offer(kind, this.a, this.b)
    if (blocked(this.s, d)) return false
    const v = answerDeal(this.s, d)
    return v.answer === 'accept' || (v.answer === 'counter' && !!v.counter && !blocked(this.s, v.counter))
  }

  private offer(kind: DealKind, a: WorldEntity, b: WorldEntity) {
    const w = kind === 'peace' ? this.war(a, b) : null
    return newDeal(kind, a.id, b.id, w ? { terms: draftTerms(this.s, w, a.id) } : {})
  }

  // ------------------------------------------------------------------ choices
  pick<T>(list: T[]): T { return list[Math.min(list.length - 1, Math.floor(this.rng() * list.length))] }
  /** A region of a country: the same for the same event kind and year. */
  pickRegion(e: WorldEntity, border?: WorldEntity, k = 'region'): Region | undefined {
    let ids = e.territoryRegionIds
    if (border) {
      const near = ids.filter((id) => (GRAPH[id] ?? []).some((x, i) => i > 1 && this.s.regions[x as string]?.controllerId === border.id))
      if (near.length) ids = near
    }
    const id = this.pick(ids)
    if (id) this.data[k] = id
    return this.s.regions[id]
  }
  /** A random share of the time; both ways are described in a dry run. */
  try(p: number, win: () => void, lose: () => void): void {
    const q = clamp(p, 0.05, 0.95)
    if (this.dry) {
      const part = (fn: () => void) => { const keep = this.effects; this.effects = []; fn(); const t = this.effects; this.effects = keep; return t.join(' ') }
      const was = this.settled
      this.effects.push(`${Math.round(q * 100)}% chance: ${part(win)}`)
      const bad = part(lose)
      if (bad) this.effects.push(`Otherwise: ${bad}`)
      this.settled = was
      return
    }
    if (this.rng() < q) win()
    else lose()
  }

  // ------------------------------------------------------------------ effects
  note(text: string): void { this.effects.push(text) }
  private act(text: string, fn: () => void): void {
    if (text) this.effects.push(text)
    if (!this.dry) fn()
  }
  rel(d: number, a = this.a, b = this.b, about?: string): void {
    if (a.id === b.id) return
    this.act(`Relations between ${a.name} and ${b.name} ${d > 0 ? 'improve' : 'worsen'} (${sign(d, 0)}).`, () => {
      adjustOpinion(this.s, a.id, b.id, d)
      if (Math.abs(d) < 6) return
      const kind: MemoryKind = d > 0 ? 'support' : 'dispute'
      const text = about ?? this.str('title')
      if (!text) return
      remember(this.s, a.id, b.id, kind, d * 0.5, text, this.turn)
      remember(this.s, b.id, a.id, kind, d * 0.5, text, this.turn)
    })
  }
  stab(e: WorldEntity, d: number): void { this.act(`Stability in ${e.name} ${sign(d)}.`, () => { e.government.stability = clamp(e.government.stability + d, 0, 100) }) }
  unrest(e: WorldEntity, d: number): void { this.act(`Unrest in ${e.name} ${sign(d)}.`, () => { e.population.unrest = clamp(e.population.unrest + d, 0, 100) }) }
  mood(e: WorldEntity, d: number): void { this.act(`Public support for ${possessive(e.name)} government ${sign(d)}.`, () => nudgeMood(this.s, e.id, d)) }
  fame(e: WorldEntity, d: number): void { this.act(`${possessive(e.name)} standing in the world ${d > 0 ? 'rises' : 'falls'}.`, () => changeConduct(this.s, e.id, { prestige: d })) }
  trust(e: WorldEntity, d: number): void { this.act(`${possessive(e.name)} word counts for ${d > 0 ? 'more' : 'less'} abroad.`, () => changeConduct(this.s, e.id, { credibility: d })) }
  blame(e: WorldEntity, d: number): void { this.act(d > 0 ? `Others see ${e.name} as more aggressive.` : `Others see ${e.name} as less of a danger.`, () => changeConduct(this.s, e.id, { aggression: d })) }
  /** Money from or to the treasury, in % of the country's yearly output. */
  cash(e: WorldEntity, pct: number, what = ''): void {
    const usd = (e.economy.gdpUsd * Math.abs(pct)) / 100
    this.act(`${e.name} ${pct < 0 ? 'spends' : 'earns'} ${usdText(usd)}${what ? ` ${what}` : ''}.`, () => this.move(e, pct < 0 ? -usd : usd))
  }
  /** What the treasury lacks is borrowed. */
  private move(e: WorldEntity, usd: number): void {
    const t = e.economy.treasuryUsd + usd
    if (usd < 0 && t < 0) {
      const own = Math.max(0, e.economy.treasuryUsd)
      e.economy.debtToGdpPct += ((-usd - own) / Math.max(1, e.economy.gdpUsd)) * 100
      e.economy.treasuryUsd -= own
    } else e.economy.treasuryUsd = t
  }
  pay(from: WorldEntity, to: WorldEntity, usd: number, what = ''): void {
    this.act(`${from.name} pays ${to.name} ${usdText(usd)}${what ? ` ${what}` : ''}.`, () => { this.move(from, -usd); this.move(to, usd) })
  }
  debt(e: WorldEntity, pts: number): void { this.act(`${possessive(e.name)} public debt ${sign(pts)}% of GDP.`, () => { e.economy.debtToGdpPct = Math.max(0, e.economy.debtToGdpPct + pts) }) }
  /** One-off loss (or gain) of output, %. */
  output(e: WorldEntity, pct: number): void { this.act(`${possessive(e.name)} economy ${pct < 0 ? 'loses' : 'gains'} ${usdText((e.economy.gdpUsd * Math.abs(pct)) / 100)} of output.`, () => { e.economy.gdpUsd *= 1 + pct / 100 }) }
  private last(e: WorldEntity, key: LastingEffect['key'], v: number, text: string): void { this.effects.push(`${text} for ${this.span >= 24 ? `${Math.round(this.span / 12)} years` : `${this.span} months`}.`); this.lasting.push({ id: e.id, key, v: round(v, 3) }) }
  growth(e: WorldEntity, v: number): void { if (Math.abs(v) >= 0.01) this.last(e, 'growth', v, `Growth in ${e.name} ${sign(v, 2)} points a year`) }
  prices(e: WorldEntity, v: number): void { if (Math.abs(v) >= 0.05) this.last(e, 'inflation', v, `Inflation in ${e.name} ${sign(v)} points`) }
  cost(e: WorldEntity, v: number, what = ''): void { this.last(e, 'cost', v, `It ${v > 0 ? 'costs' : 'saves'} ${e.name} ${Math.abs(v).toFixed(2)}% of GDP a year${what ? ` ${what}` : ''}`) }
  spirit(e: WorldEntity, v: number): void { this.last(e, 'mood', v, `Public support for ${possessive(e.name)} government ${sign(v)}`) }
  /** Weakens what the event still does to a country (f = what is left). */
  ease(ev: WorldEvent, e: WorldEntity, f: number): void {
    if (!ev.lasting.some((l) => l.id === e.id && (l.key === 'mood' ? l.v < 0 : l.key === 'growth' ? l.v < 0 : l.v > 0))) return
    this.act(`The lasting damage to ${e.name} is cut by ${Math.round((1 - f) * 100)}%.`, () => { for (const l of ev.lasting) if (l.id === e.id) l.v = round(l.v * f, 3) })
  }
  /** World supply from one producer (or from all) falls while it lasts. */
  supply(g: Good, from: WorldEntity | null, cut: number, cause: string): void {
    this.act(`${from ? `${possessive(from.name)} ${good(g)} output` : `World ${good(g)} supply`} −${Math.round(cut * 100)}% for ${this.span} months, which raises world prices.`, () => {
      this.s.sim!.disruptions.push({ id: nextSimId(this.s, 'DIS'), goods: [g], severity: cut, sourceId: from?.id ?? null, cause, untilTurn: this.turn + months(this.span) })
    })
  }
  produce(e: WorldEntity, g: Good, factor: number): void {
    this.act(`${possessive(e.name)} ${good(g)} output ${sign((factor - 1) * 100, 0)}%.`, () => {
      const p = this.n(e).trade.prod
      const i = GOOD_INDEX[g]
      p[i] = (p[i] > 0 ? p[i] : GOOD_INFO[g].worldBn * 0.002) * factor
    })
  }
  easePrice(g: Good, f: number): void { this.act(`The world price of ${good(g)} falls ${Math.round((1 - f) * 100)}%.`, () => { const m = this.s.sim!.markets[g]; m.price = round(m.price * f, 3) }) }
  sanction(a = this.a, b = this.b): void { if (!isSanctioning(this.s, a.id, b.id)) this.act(`${a.name} imposes sanctions on ${b.name}.`, () => applySanction(this.s, a.id, b.id)) }
  unsanction(a = this.a, b = this.b): void { if (isSanctioning(this.s, a.id, b.id)) this.act(`${a.name} lifts its sanctions on ${b.name}.`, () => applyLiftSanction(this.s, a.id, b.id)) }
  /** Ends with the event. */
  embargo(a = this.a, b = this.b): void {
    const t = this.n(a).trade
    if (t.embargoes.includes(b.id)) return
    this.act(`Trade between ${a.name} and ${b.name} stops for ${this.span} months.`, () => { t.embargoes.push(b.id); this.undo.push({ kind: 'embargo', a: a.id, b: b.id, v: 0 }) })
  }
  /** Ends with the event. */
  tariff(a: WorldEntity, b: WorldEntity, points: number): void {
    this.act(`${a.name} adds ${points}% duty on goods from ${b.name} for ${this.span} months.`, () => {
      const now = this.n(a).trade.tariffsOn[b.id] ?? 0
      setBilateralTariff(this.s, a.id, b.id, now + points)
      this.undo.push({ kind: 'tariff', a: a.id, b: b.id, v: points })
    })
  }
  deal(kind: DealKind, a = this.a, b = this.b): void {
    const d = this.offer(kind, a, b)
    const v = blocked(this.s, d) ? null : answerDeal(this.s, d)
    const final = v?.answer === 'accept' ? d : v?.counter
    if (!final) return
    if (this.dry && kind === 'peace') { this.effects.push(`The war ends. Terms: ${final.terms.map((x) => termText(this.s, x)).join('; ')}.`); return }
    if (this.dry) { this.effects.push(`The two countries sign a ${kind.replace(/_/g, ' ').replace('technology', 'technology partnership').replace('defense', 'defence')}${final.conditions.length ? ' with conditions' : ''}.`); return }
    const r = this.quiet(() => signDeal(this.s, final, this.turn), / Agree on /)
    if (r.ok) this.effects.push(r.message)
  }
  endPact(type: string, a = this.a, b = this.b): void {
    const t = this.treaty(type, a, b)
    if (t) this.act(`The ${TREATY_NAME[t.type]} between ${a.name} and ${b.name} ends.`, () => endTreaty(this.s, t, this.turn, 'ended by decision'))
  }
  /** Runs a system that reports by itself, without its own news item. */
  quiet<T>(fn: () => T, headline: RegExp): T {
    // By the last item, not by length: a full log stays the same length.
    const n0 = this.s.news.at(-1)?.id
    const h0 = this.s.sim!.history.at(-1)?.id
    const r = fn()
    for (let i = this.s.news.length - 1; i >= 0 && this.s.news[i].id !== n0; i--) if (headline.test(this.s.news[i].headline)) this.s.news.splice(i, 1)
    const h = this.s.sim!.history
    for (let i = h.length - 1; i >= 0 && h[i].id !== h0; i--) if (headline.test(h[i].title)) h.splice(i, 1)
    return r
  }
  alert(e: WorldEntity, d: number): void { this.act(`${possessive(e.name)} forces ${d > 0 ? 'are put on higher alert' : 'stand down'} (mobilization ${sign(d, 0)}).`, () => { e.military.mobilizationLevel = clamp(e.military.mobilizationLevel + d, 0, 100) }) }
  morale(e: WorldEntity, d: number): void { this.act(`Morale of ${possessive(e.name)} forces ${sign(d, 0)}.`, () => { e.military.morale = clamp(e.military.morale + d, 0, 100) }) }
  drill(e: WorldEntity, d: number): void { this.act(`${possessive(e.name)} forces are better trained (${sign(d)}).`, () => { const f = (e.military.forces ??= forcesOf(e)); f.training = clamp(f.training + d, 0, 97) }) }
  tech(e: WorldEntity, d: number): void { this.act(`${possessive(e.name)} technology level ${sign(d)}.`, () => { e.military.techLevel = clamp(e.military.techLevel + d, 0, 100) }) }
  arms(e: WorldEntity, unit: 'tanks' | 'aircraft' | 'ships' | 'artillery', count: number): void {
    const k = Math.trunc(count < 0 ? Math.max(count, -e.military.equipment[unit]) : count)
    if (k) this.act(`${e.name} ${k < 0 ? 'loses' : 'receives'} ${Math.abs(k).toLocaleString('en-US')} ${unit === 'artillery' ? 'artillery pieces' : unit === 'ships' ? (Math.abs(k) === 1 ? 'ship' : 'ships') : unit === 'tanks' && Math.abs(k) === 1 ? 'tank' : unit}.`, () => { e.military.equipment[unit] += k })
  }
  dead(e: WorldEntity, count: number, soldiers = false): void {
    const k = Math.round(count)
    if (k > 0) this.act(`${k.toLocaleString('en-US')} ${soldiers ? `soldiers of ${e.name}` : `people in ${e.name}`} die.`, () => { e.population.total = Math.max(1, e.population.total - k); if (soldiers) e.military.personnelActive = Math.max(0, e.military.personnelActive - k); else grieve(this.s, e.id, k, `the death of ${k.toLocaleString('en-US')} people`, this.turn) })
  }
  /** Damage in the event's region. */
  damage(infra: number, unrest: number, k = 'region'): void {
    const r = this.region(k)
    if (r) this.act(`${r.name}: infrastructure ${sign(-infra, 0)}${unrest ? `, unrest ${sign(unrest, 0)}` : ''}.`, () => { r.infrastructureLevel = clamp(r.infrastructureLevel - infra, 0, 100); r.unrest = clamp(r.unrest + unrest, 0, 100) })
  }
  /** People who flee from one country to another. */
  flee(from: WorldEntity, to: WorldEntity, people: number): void {
    // At most a twentieth of those leaving, and no more than a small country can take in
    // (Poland took in about 4% of its population from Ukraine in 2022).
    const k = Math.round(Math.min(people, from.population.total * 0.05, to.population.total * 0.04) / 100) * 100
    const s = this.n(to).society
    if (k < 100 || !s) return
    this.act(`About ${k.toLocaleString('en-US')} people flee from ${from.name} to ${to.name}.`, () => { from.population.total -= k; to.population.total += k; s.refugees[from.id] = (s.refugees[from.id] ?? 0) + k })
  }
  corruption(e: WorldEntity, d: number): void { this.act(`Corruption in ${e.name} ${sign(d)}.`, () => { const p = this.n(e).politics; p.corruption = clamp(p.corruption + d, 0, 100) }) }
  charm(e: WorldEntity, d: number): void { const c = this.n(e).culture; if (c) this.act(`${possessive(e.name)} cultural influence ${sign(d)}.`, () => { c.softPower = clamp(c.softPower + d, 0, 100) }) }
  rating(e: WorldEntity, d: number): void { const f = this.n(e).finance; if (f) this.act(`${possessive(e.name)} credit rating ${d > 0 ? 'improves' : 'falls'} (${sign(d, 0)} points of 100).`, () => { f.rating = clamp(f.rating + d, 1, 100) }) }
  banks(e: WorldEntity, bad: number): void { const f = this.n(e).finance; if (f) this.act(`Bad loans at ${possessive(e.name)} banks ${sign(bad)} points.`, () => { f.badLoansPct = clamp(f.badLoansPct + bad, 0, 60) }) }
  /** The currency's value: 0.9 = worth a tenth less. */
  currency(e: WorldEntity, value: number): void {
    const f = this.n(e).finance
    if (f && f.regime !== 'shared') this.act(`The ${f.currencyName} ${value < 1 ? 'loses' : 'gains'} ${Math.round(Math.abs(1 - value) * 100)}% against the dollar.`, () => { f.fx = round(f.fx / value, 4) })
  }
  reserves(e: WorldEntity, share: number): void { this.act(`${possessive(e.name)} foreign currency reserves ${sign(share * 100, 0)}%.`, () => { const t = this.n(e).trade; t.foreignReservesUsd = Math.max(0, t.foreignReservesUsd * (1 + share)) }) }
  know(e: WorldEntity, about: WorldEntity, d: number): void { this.act(`${e.name} knows ${d > 0 ? 'more' : 'less'} about ${about.name}.`, () => { const c = this.n(e).intel.coverage; c[about.id] = clamp(Math.round((c[about.id] ?? 0) + d), 0, 100) }) }
  build(e: WorldEntity, k: 'nuclearGw' | 'solarGw' | 'windGw' | 'hydroGw' | 'railKm' | 'hsrKm' | 'highwayKm' | 'telecom' | 'intlAirports' | 'commercialPorts' | 'launchSites', v: number, what: string): void {
    this.act(`${e.name} gains ${what}.`, () => { const i = this.n(e).infra; i[k] = round(i[k] + v, 2) })
  }
  water(e: WorldEntity, d: number): void { const c = this.n(e).climate; if (c) this.act(`Water ${d > 0 ? 'becomes scarcer' : 'is easier to come by'} in ${e.name}.`, () => { c.waterStress = clamp(c.waterStress + d, 0, 400) }) }
  /** Moves an ongoing crisis between the two up or down. */
  heat(d: number, a = this.a, b = this.b): void {
    const c = this.crisis(a, b)
    if (c) this.act(`The ${c.title} ${d > 0 ? 'escalates' : 'eases'} (${sign(d, 0)}).`, () => { c.escalation = clamp(c.escalation + d, 0, 100); c.peakEscalation = Math.max(c.peakEscalation, c.escalation); c.log.push({ turn: this.turn, text: this.str('title'), escalation: Math.round(c.escalation) }) })
  }
  openCrisis(kind: CrisisKind, ids: string[], background: string, level: number): void {
    if (Object.values(this.s.sim!.crises).filter((c) => c.status === 'active').length >= 6) return
    this.act('It turns into an international crisis that can escalate further.', () => { this.quiet(() => startCrisis(this.s, kind, ids, this.turn, background, this.why.slice(0, 3), level), /^Crisis: /) })
  }
  summit(host: WorldEntity, kind: ConferenceKind, invited: string[], title: string): void {
    this.act(`${host.name} hosts a conference next month; ${invited.length} governments are invited.`, () => { this.quiet(() => organizeConference(this.s, host.id, kind, invited, this.turn, this.rng, title), / Convenes /) })
  }
  /** The war between the two countries. */
  war(a = this.a, b = this.b) { return Object.values(this.s.wars).find((w) => w.active && ((w.attackerIds.includes(a.id) && w.defenderIds.includes(b.id)) || (w.defenderIds.includes(a.id) && w.attackerIds.includes(b.id)))) }
  get truce(): boolean { return (this.war()?.ceasefireUntil ?? -1) > this.turn }
  ceasefire(monthsLong: number): void {
    const w = this.war()
    if (w) this.act(`The fighting between ${this.A} and ${this.B} stops for ${monthsLong} months, if both keep to it.`, () => { w.ceasefireUntil = this.turn + months(monthsLong); w.offensive = null })
  }
  breakTruce(): void {
    const w = this.war()
    if (w) this.act('The fighting starts again.', () => { w.ceasefireUntil = null })
  }
  /** The matter is closed: nothing lasts any longer. */
  settle(text: string): void { this.effects.push(text); this.settled = text }
}
export { hash01, clamp, round, TICKS_PER_YEAR, usdText, possessive }
