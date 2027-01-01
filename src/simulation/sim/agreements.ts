import type { Deal, DealCondition, DealKind, Treaty, WorldEntity, WorldState } from '@/domain/schemas'
import { doctrineFor } from '@/igpt/doctrines'
import { isAlive } from '@/igpt/context'
import { TICKS_PER_YEAR } from '../gameDate'
import { adjustOpinion, applyLiftSanction, applySignTreaty, isSanctioning, setRelationStatus } from '../modules/diplomacy'
import { forcesOf, militaryStrength, UNIT_COST_USD } from '../modules/military'
import { pushNews, withArticles } from '../modules/news'
import { applyPeace, evaluatePeace, occupiedIn, openWar, termText } from '../modules/peace'
import { incorporate, occupiedBy, regionList } from '../modules/sovereignty'
import { transferRegion } from '../modules/territory'
import { usdText } from './civicOrders'
import { clamp, round } from './ids'
import { trustBetween } from './geo/record'
import { opinionOf } from './negotiation'
import { areAllied, atWarTogether, conductOf, endTreaty, nearness, remember, threatOf, TREATY_NAME, treatiesBetween } from './relations'
import { noteSale } from './affairs/store'
import { recognitionStance, reactWorld } from './worldReaction'
import { commonEnemy, enemiesOf, fightingTogether, landDispute } from './geopolitics'

/**
 * Agreements between two governments: what a proposal is worth to the
 * other side, what they would want in return, and carrying it out. A deal
 * only exists once signDeal() has put it in the treaty database (or moved
 * the money, arms or land) -- nothing else may say it was signed.
 */
export const DEAL_NAME: Record<DealKind, string> = {
  defense_pact: 'mutual defence agreement', trade_agreement: 'trade agreement', non_aggression: 'non-aggression pact', economic_union: 'economic union', arms_purchase: 'arms purchase', arms_sale: 'arms sale',
  military_base: 'military base agreement', border_settlement: 'settlement of the territorial dispute', un_support: 'support for a permanent UN Security Council seat', guarantee: 'security guarantee',
  technology: 'technology partnership', peace: 'peace treaty', aid: 'financial assistance', lift_sanctions: 'lifting of sanctions', recognize_annexation: 'recognition of an annexation',
}
export const CONDITION_TEXT: Record<DealCondition, string> = {
  sovereignty: 'guaranteed sovereignty', oversight: 'joint parliamentary oversight', joint_planning: 'permanent joint military planning', no_permanent_troops: 'no permanent foreign troops', technology: 'a transfer of technology',
  market_access: 'open access to your market', lift_sanctions: 'an end to your sanctions', withdraw: 'the return of the land you occupy', non_aggression: 'a promise of non-aggression', payment: 'a financial contribution', investment: 'investment in our economy', time_limit: 'a ten-year limit',
}
export const conditionText = (c: DealCondition, d: Deal): string => ((c === 'payment' || c === 'investment') && d.paymentUsd ? `${c === 'payment' ? 'a payment' : 'an investment'} of ${usdText(d.paymentUsd)}` : CONDITION_TEXT[c])
export const listText = (l: string[]): string => (l.length > 1 ? `${l.slice(0, -1).join(', ')} and ${l[l.length - 1]}` : (l[0] ?? ''))

export const newDeal = (kind: DealKind, fromId: string, toId: string, extra: Partial<Deal> = {}): Deal => ({ kind, fromId, toId, unit: null, quantity: null, usd: null, regionIds: [], conditions: [], paymentUsd: null, terms: [], ...extra })
/** A government can still speak for its country while all of it is occupied. */
export const hasVoice = (state: WorldState, id: string): boolean => !!state.entities[id] && (isAlive(state.entities[id]) || Object.values(state.regions).some((r) => r.countryId === id))
export const fairPrice = (d: Deal): number => Math.round((UNIT_COST_USD[d.unit ?? 'aircraft'] * (d.quantity ?? 0) * 1.15) / 1e7) * 1e7

export interface Verdict {
  /** Above 0 they agree as it stands. */
  score: number
  answer: 'accept' | 'counter' | 'reject'
  for: string[]
  against: string[]
  /** For a counter: the deal they would sign. */
  counter: Deal | null
}
const UNIT_NAME: Record<string, string> = { aircraft: 'combat aircraft', tanks: 'tanks', ships: 'warships', artillery: 'artillery pieces', troops: 'soldiers' }
export const goodsText = (d: Deal): string => `${(d.quantity ?? 0).toLocaleString('en-US')} ${UNIT_NAME[d.unit ?? 'aircraft']}`

/** The country `id` fears most, other than `besides`. */
export function mainFear(state: WorldState, id: string, besides?: string): { id: string; value: number } | null {
  const e = state.entities[id]
  const d = doctrineFor(e)
  const ids = new Set([...(d.rivals ?? []), ...e.relations.filter((r) => r.opinion <= -20).map((r) => r.otherEntityId)])
  let best: { id: string; value: number } | null = null
  for (const x of ids) {
    if (x === besides || !state.entities[x] || !isAlive(state.entities[x])) continue
    const v = threatOf(state, id, x).value
    if (!best || v > best.value) best = { id: x, value: v }
  }
  return best
}

/** Land in dispute between two countries, and who claims it. */
export function disputeBetween(state: WorldState, a: string, b: string): { claimedByA: string[]; claimedByB: string[]; heldByA: string[]; heldByB: string[] } {
  const claimed = (owner: string, claimant: string) => Object.values(state.regions).filter((r) => r.countryId === owner && (r.contestedByIds.includes(claimant) || r.originCountryId === claimant)).map((r) => r.id)
  return { claimedByA: claimed(b, a), claimedByB: claimed(a, b), heldByA: occupiedBy(state, a, b).map((r) => r.id), heldByB: occupiedBy(state, b, a).map((r) => r.id) }
}

/** What `judge` thinks of a deal the other side of it proposes. */
export function weighDeal(state: WorldState, deal: Deal, judge: string): { score: number; for: string[]; against: string[] } {
  const other = deal.fromId === judge ? deal.toId : deal.fromId
  const J = state.entities[judge]
  const P = state.entities[other]
  const pro: [number, string][] = []
  const con: [number, string][] = []
  const add = (v: number, why: string) => { if (v >= 0) pro.push([v, why]); else con.push([v, why]) }
  const d = doctrineFor(J)
  const op = opinionOf(state, judge, other)
  const threat = threatOf(state, judge, other).value
  const fear = mainFear(state, judge, other)
  const fearName = fear ? state.entities[fear.id].name : ''
  const helps = fear && opinionOf(state, other, fear.id) < 10 ? fear.value / 100 : 0
  const gdp = Math.max(1, J.economy.gdpUsd)
  const ratio = militaryStrength(P) / Math.max(1, militaryStrength(J))
  const same = (J.government.type === 'democracy') === (P.government.type === 'democracy')
  const c = conductOf(state, other)
  const nationalism = J.parties.find((p) => p.ruling)?.ideology.nationalism ?? 50
  const relation = (k: number) => add((op / 100) * k, op >= 0 ? 'our relations are good' : 'relations between us are poor')
  if (!same) add(-0.06, 'our political systems differ')
  add(((c.credibility - 65) / 100) * 0.7, c.credibility >= 65 ? 'you keep your agreements' : 'you have broken agreements before')
  const trust = trustBetween(state, judge, other)
  if (Math.abs(trust - 55) >= 12) add((trust - 55) / 260, trust >= 55 ? 'our governments have learned to trust each other' : 'there is little trust between our governments')
  if (c.aggression > 10) add(-c.aggression / 160, 'your recent use of force worries us')
  if (state.sanctions[`SANC-${other}-${judge}`] && !deal.conditions.includes('lift_sanctions')) add(-0.3, 'you are sanctioning us')
  // The situation between the two, not only the feeling (sim/geopolitics.ts).
  const close = ['defense_pact', 'military_base', 'guarantee', 'economic_union', 'technology', 'un_support'].includes(deal.kind)
  const land = deal.kind === 'border_settlement' || deal.kind === 'peace' ? null : landDispute(state, judge, other)
  if (land?.serious) {
    if (close) add(-0.45, `${land.text} stands between us`)
    else if (deal.kind === 'trade_agreement') add(-0.2, `${land.text} stands between us`)
    else if (deal.kind === 'non_aggression') add(0.1, `it would lower the danger of ${land.text}`)
  }
  if (['trade_agreement', 'economic_union', 'technology'].includes(deal.kind) && enemiesOf(state, judge).length && !fightingTogether(state, judge, other) && !areAllied(state, judge, other)) add(-0.25, 'we are at war, and this is not the moment for it')
  const shared = ['defense_pact', 'military_base', 'guarantee', 'technology', 'arms_purchase', 'arms_sale', 'trade_agreement', 'non_aggression'].includes(deal.kind) ? commonEnemy(state, judge, other) : null
  if (shared) add(0.1, `we both have to reckon with ${state.entities[shared].name}`)

  if (['defense_pact', 'military_base', 'guarantee', 'technology', 'arms_purchase'].includes(deal.kind)) {
    // Whose side is the other on?
    const foe = (d.rivals ?? []).find((r) => r !== other && areAllied(state, other, r)) ?? J.relations.find((r) => r.opinion <= -35 && r.otherEntityId !== other && areAllied(state, other, r.otherEntityId))?.otherEntityId
    if (foe) add(deal.kind === 'technology' || deal.kind === 'arms_purchase' ? -0.35 : -0.8, `you are allied with ${state.entities[foe].name}, which we cannot trust`)
    const friend = J.relations.find((r) => areAllied(state, judge, r.otherEntityId) && opinionOf(state, r.otherEntityId, other) <= -35 && !areAllied(state, r.otherEntityId, other))?.otherEntityId
    if (friend) add(-0.5, `our ally ${state.entities[friend].name} would not understand it`)
    if ((d.rivals ?? []).includes(other)) add(-0.6, 'our two countries are rivals')
  }

  switch (deal.kind) {
    case 'defense_pact':
      add(-0.12, 'a promise to go to war is a heavy commitment')
      relation(0.9)
      if (helps > 0.15) add(helps * 0.55, `it protects us against ${fearName}`)
      add(clamp(Math.log10(Math.max(0.01, ratio)) * 0.14, -0.2, 0.2), ratio >= 1 ? 'your forces would add to our security' : 'it would commit us more than it protects us')
      if (threat >= 25) add(-threat / 260, 'your own military strength concerns us')
      if (d.neutral) add(-0.22, 'neutrality is part of our foreign policy')
      if (Object.values(state.wars).some((w) => w.active && w.attackerIds.includes(other))) add(-0.5, 'you are fighting a war of your own choosing')
      break
    case 'trade_agreement': {
      add(0.08 + d.economicFocus * 0.1, 'more trade suits our economy')
      // Opening a market is not free: friends and large markets are worth it.
      add(-0.3, 'opening our market costs some of our own firms dearly')
      if ((d.rivals ?? []).includes(other)) add(-0.3, 'our two countries are rivals')
      relation(0.6)
      add(clamp(P.economy.gdpUsd / gdp, 0, 4) * 0.05, 'your market matters to our exporters')
      if (P.economy.gdpUsd > gdp * 15) add(-0.05, 'our smaller firms fear the competition')
      break
    }
    case 'non_aggression':
      add(0.18, 'peace between us serves both countries')
      relation(0.4)
      if (threat >= 30) add(threat / 300, 'it lowers a danger to us')
      if ((d.claims ?? []).includes(other)) add(-0.6, 'we have claims we will not give up')
      break
    case 'economic_union':
      add(-0.3, 'it means sharing decisions about our own economy')
      relation(0.85)
      add(d.economicFocus * 0.2, 'a larger common market would help growth')
      if (Object.values(state.sim?.orgs ?? {}).some((o) => o.active && o.kind === 'economic_union' && o.memberIds.includes(judge) && o.memberIds.includes(other))) add(0.12, 'we already share a common market')
      if (P.economy.gdpUsd > gdp * 6) add(-0.12, 'we would be the junior partner')
      break
    case 'arms_purchase': // the other side buys from the judge
    case 'arms_sale': { // the other side sells to the judge
      const selling = deal.kind === 'arms_purchase'
      const fair = Math.max(1, fairPrice(deal))
      const price = (deal.usd ?? fair) / fair - 1
      relation(0.6)
      if (selling) {
        add(0.12, 'our defence industry wants the orders')
        if (threat >= 25) add(-threat / 130, 'we would be arming a country that worries us')
        if (atWar(state, other)) add(d.neutral ? -0.6 : -0.15, 'you are at war')
        add(clamp(price, -1, 0.5) * 0.8, price >= 0 ? 'the price is good' : 'the price is too low')
        if (forbidsArms(state, other)) add(-0.5, 'a peace treaty limits your armed forces')
      } else {
        const need = J.military.equipment[(deal.unit ?? 'aircraft') as 'aircraft'] ?? 0
        add(clamp(((deal.quantity ?? 0) / Math.max(5, need)) * 0.2, 0, 0.15) + (fear ? fear.value / 400 : 0), 'our armed forces need new equipment')
        add(clamp(-price, -0.5, 0.5) * 0.8, price <= 0 ? 'the price is fair' : 'the price is too high')
        const burden = ((deal.usd ?? fair) / gdp) * 100
        if (burden > 0.3) add(-burden * 0.25, 'we cannot easily afford it')
      }
      break
    }
    case 'military_base':
      add(-0.42, 'foreign bases are a sensitive matter at home')
      relation(0.75)
      if (helps > 0.15) add(helps * 0.6, `your presence would deter ${fearName}`)
      if (threat >= 25) add(-threat / 200, 'we would be hosting forces stronger than our own')
      if (d.neutral) add(-0.35, 'neutrality rules out foreign bases')
      if (nationalism > 55) add(-(nationalism - 55) / 220, 'our voters are against it')
      if (areAllied(state, judge, other)) add(0.15, 'we are already allies')
      break
    case 'un_support':
      add(-0.12, 'reform of the Security Council divides many countries')
      relation(0.9)
      if (state.sim?.orgs.UN?.vetoIds.includes(judge)) add(-0.25, 'we see no need to share our own veto')
      add(clamp(Math.log10(P.economy.gdpUsd / 1e12) * 0.12, -0.3, 0.15), P.economy.gdpUsd >= 1e12 ? 'your weight in the world justifies it' : 'your claim to such a seat is weak')
      if (nearness(J, P) >= 0.95 && P.economy.gdpUsd < gdp * 2 && P.economy.gdpUsd > gdp * 0.5) add(-0.15, 'we have ambitions of our own')
      break
    case 'guarantee': {
      const g = deal.terms.find((t) => t.kind === 'guarantee')
      const protects = g?.kind === 'guarantee' ? g.fromId === judge : false
      if (protects) {
        add(-0.25, 'we would be promising to fight for you')
        relation(0.8)
        if ((d.protects ?? []).includes(other)) add(0.4, 'your security matters to ours')
        const their = mainFear(state, other, judge)
        if (their && opinionOf(state, judge, their.id) < -20) add(0.15, `we both have reason to watch ${state.entities[their.id].name}`)
        if (their && militaryStrength(state.entities[their.id]) > militaryStrength(J)) add(-0.2, 'we could not honour it against a stronger power')
      } else {
        add(0.1, 'more security is welcome')
        relation(0.6)
        if (helps > 0.1) add(helps * 0.5, `it would help us against ${fearName}`)
        if (threat >= 30) add(-threat / 180, 'the protector itself worries us')
        if (d.neutral) add(-0.12, 'we prefer to rely on our neutrality')
      }
      break
    }
    case 'technology':
      add(0.06, 'both sides would learn from it')
      relation(0.65)
      add(clamp((P.military.techLevel - J.military.techLevel) / 250, -0.12, 0.2), P.military.techLevel >= J.military.techLevel ? 'you have expertise we need' : 'we would give more than we get')
      if (threat >= 30) add(-threat / 200, 'sensitive technology could be turned against us')
      break
    case 'border_settlement': {
      const x = disputeBetween(state, other, judge)
      relation(0.35)
      if (deal.regionIds.length) {
        const mine = deal.regionIds.filter((id) => state.regions[id]?.countryId === judge)
        const lost = mine.reduce((a, id) => a + state.regions[id].populationShare, 0)
        const gained = deal.regionIds.filter((id) => state.regions[id]?.countryId === other).reduce((a, id) => a + (state.regions[id].populationShare * P.population.total) / Math.max(1, J.population.total), 0)
        if (mine.length) {
          const worth = mine.reduce((a, id) => a + state.regions[id].gdpShare * gdp, 0)
          add(-(0.7 + lost * 6), 'we do not give up our own land')
          add(clamp(((deal.usd ?? 0) / Math.max(1, worth * 3)) * 0.6, 0, 0.7), 'the compensation is considerable')
          if (ratio >= 8 && threat >= 50) add(0.15, 'we could not hold it against you by force')
        }
        if (gained) add(0.35 + gained * 3, 'it returns land we regard as ours')
      } else {
        if (x.claimedByA.length) add(0.55, 'you would drop your claim to our territory')
        if (x.claimedByB.length) add(-0.5, 'we would have to drop our own claim')
        if (x.heldByA.length) add(-0.4, 'you still occupy our land')
        if (x.heldByB.length) add(-0.25, 'we hold the ground today')
        add(0.05, 'an open dispute costs both of us')
      }
      break
    }
    case 'aid': {
      const giver = deal.quantity === 1 ? other : judge
      const usd = deal.usd ?? 0
      if (giver === judge) {
        add(-0.15, 'our own voters come first')
        relation(0.75)
        add(-((usd / gdp) * 100) * 0.9, 'the sum is large for us')
        if (atWar(state, other) && op > 20) add(0.2, 'you are fighting for your survival')
        if ((d.protects ?? []).includes(other)) add(0.3, 'your survival matters to us')
        if (usd > J.economy.treasuryUsd * 0.5) add(-0.6, 'our treasury cannot cover it')
      } else {
        add(0.35, 'the help is welcome')
        relation(0.4)
      }
      break
    }
    case 'lift_sanctions':
      add(-0.22, 'the reasons for our sanctions remain')
      relation(0.9)
      if (state.sim?.nations[judge]?.trade.importPartners.includes(other)) add(0.12, 'our own companies want the trade back')
      break
    case 'recognize_annexation': {
      const last = lastAnnexation(state, other)
      if (last) add(recognitionStance(state, judge, other, last.fromId, last.regionIds) * 0.8, op >= 20 ? 'we understand your position' : 'borders must not be changed by force')
      break
    }
    case 'peace': break
  }

  // What the conditions on the table are worth to the judge.
  const from = deal.fromId === judge
  if (!from) for (const k of deal.conditions) {
    const v = conditionValue(state, deal, k, judge, other)
    if (v) add(v, `it includes ${conditionText(k, deal)}`)
  }
  const score = [...pro, ...con].reduce((a, [v]) => a + v, 0)
  const top = (l: [number, string][]) => l.filter(([v]) => Math.abs(v) >= 0.045).sort((a, b) => Math.abs(b[0]) - Math.abs(a[0])).map(([, w]) => w)
  return { score: round(score, 3), for: [...new Set(top(pro))], against: [...new Set(top(con))] }
}
const atWar = (state: WorldState, id: string) => Object.values(state.wars).some((w) => w.active && (w.attackerIds.includes(id) || w.defenderIds.includes(id)))
const forbidsArms = (state: WorldState, id: string) => Object.values(state.treaties).some((t) => t.active && state.turn - t.signedTurn < 10 * TICKS_PER_YEAR && (t.terms ?? []).some((x) => x.kind === 'arms_limit' && x.countryId === id))
export const lastAnnexation = (state: WorldState, id: string) => [...(state.sim?.ownership ?? [])].reverse().find((o) => o.toId === id && o.kind === 'annexation' && o.reversedTurn == null) ?? null

/** What one condition is worth to the side it is offered to. */
function conditionValue(state: WorldState, deal: Deal, k: DealCondition, judge: string, other: string): number {
  const J = state.entities[judge]
  const P = state.entities[other]
  const smaller = militaryStrength(P) > militaryStrength(J) * 2
  const military = ['defense_pact', 'military_base', 'guarantee'].includes(deal.kind)
  const worried = threatOf(state, judge, other).value >= 25
  switch (k) {
    case 'sovereignty': return smaller || worried ? (military || deal.kind === 'economic_union' ? 0.16 : 0.08) : 0.03
    case 'oversight': return J.government.type === 'democracy' ? (military || deal.kind === 'economic_union' ? 0.1 : 0.04) : 0.01
    case 'joint_planning': return doctrineFor(J).neutral || smaller ? -0.07 : 0.05
    case 'no_permanent_troops': return military && smaller ? 0.12 : 0.02
    case 'time_limit': return deal.kind === 'military_base' ? 0.14 : 0.04
    case 'technology': return P.military.techLevel > J.military.techLevel - 5 ? 0.12 : 0.04
    case 'market_access': return 0.1
    case 'lift_sanctions': return isSanctioning(state, other, judge) ? 0.32 : 0
    case 'withdraw': return occupiedBy(state, other, judge).length ? 0.45 : 0
    case 'non_aggression': return worried ? 0.14 : 0.04
    case 'payment':
    case 'investment': return clamp((((deal.paymentUsd ?? 0) / Math.max(1, J.economy.gdpUsd)) * 100) * (k === 'payment' ? 0.35 : 0.3), 0, 0.4)
  }
}

/** Conditions `judge` would think of asking for, most natural first. */
function wishes(state: WorldState, deal: Deal, judge: string, other: string): DealCondition[] {
  const J = state.entities[judge]
  const out: DealCondition[] = []
  if (isSanctioning(state, other, judge)) out.push('lift_sanctions')
  if (occupiedBy(state, other, judge).length && deal.kind !== 'peace') out.push('withdraw')
  if (['defense_pact', 'military_base', 'economic_union', 'guarantee'].includes(deal.kind)) {
    out.push('sovereignty')
    if (J.government.type === 'democracy') out.push('oversight')
  }
  if (deal.kind === 'military_base') out.push('time_limit', 'payment')
  if (deal.kind === 'defense_pact' || deal.kind === 'guarantee') out.push('no_permanent_troops', 'technology')
  if (deal.kind === 'trade_agreement') out.push('investment', 'non_aggression')
  if (deal.kind === 'economic_union') out.push('investment')
  if (deal.kind === 'un_support') out.push('market_access', 'investment', 'technology')
  if (deal.kind === 'technology') out.push('non_aggression', 'market_access')
  if (deal.kind === 'non_aggression') out.push('sovereignty')
  if (deal.kind === 'lift_sanctions') out.push('non_aggression', 'market_access', 'payment')
  if (deal.kind === 'recognize_annexation') out.push('payment', 'market_access')
  return out.filter((k) => !deal.conditions.includes(k))
}

/** The other side's answer to a proposal. */
export function answerDeal(state: WorldState, deal: Deal, refusedTurn: number | null = null): Verdict {
  const judge = deal.toId
  if (deal.kind === 'peace') {
    const war = openWar(state, deal.fromId, judge)
    if (!war) return { score: -1, answer: 'reject', for: [], against: ['there is no war between us to settle'], counter: null }
    const v = evaluatePeace(state, war, judge, deal.terms)
    return { score: v.margin, answer: v.accept ? 'accept' : v.counter ? 'counter' : 'reject', for: v.accept ? v.reasons : [], against: v.accept ? [] : v.reasons, counter: v.counter ? { ...deal, terms: v.counter } : null }
  }
  const w = weighDeal(state, deal, judge)
  if (refusedTurn != null && state.turn - refusedTurn < 20) { w.score -= 0.06; w.against.push('we gave our answer only recently') }
  const wants = wishes(state, deal, judge, deal.fromId)
  const negotiated = deal.conditions.length > 0
  // A clear yes, or a yes after the terms have been discussed.
  if (w.score >= (negotiated || !wants.some((k) => k === 'sovereignty' || k === 'oversight') ? 0 : 0.2)) return { ...w, answer: 'accept', counter: null }
  // Arms: what the price would have to be.
  if ((deal.kind === 'arms_purchase' || deal.kind === 'arms_sale') && w.score > -0.35) {
    const fair = fairPrice(deal)
    for (const m of deal.kind === 'arms_purchase' ? [1, 1.15, 1.3, 1.5] : [1, 0.85, 0.7]) {
      const next = { ...deal, usd: Math.round((fair * m) / 1e7) * 1e7 }
      if (next.usd !== deal.usd && weighDeal(state, next, judge).score >= 0) return { ...w, answer: 'counter', counter: next }
    }
    if (deal.kind === 'arms_sale' && (deal.quantity ?? 0) > 10) {
      const half = { ...deal, quantity: Math.floor((deal.quantity ?? 0) / 2), usd: null as number | null }
      half.usd = fairPrice(half)
      if (weighDeal(state, half, judge).score >= 0) return { ...w, answer: 'counter', counter: half }
    }
  }
  if (w.score > -0.4 && wants.length) {
    const next: Deal = { ...deal, conditions: [...deal.conditions] }
    let added = 0
    for (const k of wants) {
      if ((k === 'payment' || k === 'investment') && next.paymentUsd == null) next.paymentUsd = Math.max(1e8, Math.round((Math.min(state.entities[judge].economy.gdpUsd * 0.006, state.entities[deal.fromId].economy.gdpUsd * 0.004)) / 1e8) * 1e8)
      if (conditionValue(state, next, k, judge, deal.fromId) <= 0.02) continue
      next.conditions.push(k)
      added++
      if (weighDeal(state, next, judge).score >= 0 && (added >= 2 || w.score < 0)) break
      if (added >= 4) break
    }
    if (added && weighDeal(state, next, judge).score >= 0) return { ...w, answer: 'counter', counter: next }
  }
  if (deal.kind === 'border_settlement' && deal.regionIds.length && w.score > -0.9 && state.entities[deal.fromId].economy.gdpUsd > state.entities[judge].economy.gdpUsd) {
    const worth = deal.regionIds.reduce((a, id) => a + (state.regions[id]?.gdpShare ?? 0) * state.entities[judge].economy.gdpUsd, 0)
    const next = { ...deal, usd: Math.round((worth * 3.6) / 1e8) * 1e8 }
    if (next.usd > (deal.usd ?? 0) && weighDeal(state, next, judge).score >= 0) return { ...w, answer: 'counter', counter: next }
  }
  return { ...w, answer: 'reject', counter: null }
}

/** Why a deal cannot be carried out at all, or null. */
export function blocked(state: WorldState, d: Deal): string | null {
  const F = state.entities[d.fromId]
  const T = state.entities[d.toId]
  if (!F || !T || (d.kind === 'peace' ? !hasVoice(state, F.id) || !hasVoice(state, T.id) : !isAlive(F) || !isAlive(T))) return 'one of the two countries no longer holds any territory'
  if (d.kind !== 'peace' && atWarTogether(state, d.fromId, d.toId)) return 'the two countries are at war'
  const have = (type: Treaty['type']) => treatiesBetween(state, d.fromId, d.toId).some((t) => t.type === type && t.memberIds.length === 2)
  if (d.kind === 'defense_pact' && areAllied(state, d.fromId, d.toId)) return 'the two countries are already allies'
  if ((['trade_agreement', 'non_aggression', 'economic_union', 'technology', 'un_support'] as const).some((k) => k === d.kind && have(k))) return `there already is ${/^[aeiou]/.test(DEAL_NAME[d.kind]) ? 'an' : 'a'} ${DEAL_NAME[d.kind]} between the two countries`
  if (d.kind === 'military_base' && treatiesBetween(state, d.fromId, d.toId).some((t) => t.base?.operatorId === d.fromId)) return 'there already is such a base'
  const payer = d.kind === 'arms_sale' ? T : F
  const price = d.kind === 'arms_purchase' || d.kind === 'arms_sale' ? (d.usd ?? fairPrice(d)) : 0
  if (price && !(d.quantity && d.quantity > 0)) return 'the quantity has not been agreed'
  if (price > payer.economy.gdpUsd * 0.05) return `${usdText(price)} is more than 5% of ${payer.name}'s yearly output`
  if (d.kind === 'arms_purchase' || d.kind === 'arms_sale') {
    const seller = d.kind === 'arms_sale' ? F : T
    const stock = seller.military.equipment[(d.unit ?? 'aircraft') as 'aircraft'] ?? 0
    if ((d.quantity ?? 0) > Math.max(5, stock * 0.6)) return `${seller.name} has only ${stock.toLocaleString('en-US')} ${UNIT_NAME[d.unit ?? 'aircraft']} itself and cannot build ${goodsText(d)}`
  }
  const cash = (d.conditions.some((c) => c === 'payment' || c === 'investment') ? (d.paymentUsd ?? 0) : 0) + (d.kind === 'border_settlement' ? (d.usd ?? 0) : 0)
  if (cash > F.economy.treasuryUsd + F.economy.gdpUsd * 0.02) return `${F.name} cannot raise ${usdText(cash)}`
  if (d.kind === 'aid') {
    const giver = d.quantity === 1 ? F : T
    if ((d.usd ?? 0) <= 0) return 'the sum has not been agreed'
    if ((d.usd ?? 0) > giver.economy.treasuryUsd) return `${giver.name}'s treasury holds only ${usdText(giver.economy.treasuryUsd)}`
  }
  if (d.kind === 'lift_sanctions' && !isSanctioning(state, d.toId, d.fromId)) return `${T.name} has no sanctions on ${F.name}`
  if (d.kind === 'recognize_annexation' && !lastAnnexation(state, d.fromId)) return `${F.name} has annexed nothing`
  if (d.kind === 'border_settlement' && !d.regionIds.length) {
    const x = disputeBetween(state, d.fromId, d.toId)
    if (!x.claimedByA.length && !x.claimedByB.length && !x.heldByA.length && !x.heldByB.length) return 'there is no territorial dispute between the two countries'
  }
  if (d.kind === 'border_settlement' && d.regionIds.some((id) => ![d.fromId, d.toId].includes(state.regions[id]?.countryId ?? ''))) return 'not all of that land belongs to one of the two countries'
  if (d.kind === 'peace' && !openWar(state, d.fromId, d.toId)) return 'there is no war between the two countries to settle'
  return null
}

/** Moves money; what the treasury lacks is borrowed. */
function payUsd(from: WorldEntity, to: WorldEntity | null, usd: number): void {
  const cash = Math.min(usd, Math.max(0, from.economy.treasuryUsd))
  from.economy.treasuryUsd -= cash
  if (usd > cash) from.economy.debtToGdpPct += ((usd - cash) / Math.max(1, from.economy.gdpUsd)) * 100
  if (to) to.economy.treasuryUsd += usd
}

const TREATY_OF: Partial<Record<DealKind, Treaty['type']>> = {
  defense_pact: 'defense_pact', trade_agreement: 'trade_agreement', non_aggression: 'non_aggression', economic_union: 'economic_union', arms_purchase: 'arms_sale', arms_sale: 'arms_sale', military_base: 'military_base',
  un_support: 'un_support', guarantee: 'guarantee', technology: 'technology', border_settlement: 'border_settlement',
}

/** Puts a deal into force. Returns what was actually done; when `ok` is
 *  false nothing was. */
export function signDeal(state: WorldState, deal: Deal, turn: number): { ok: boolean; message: string; treatyId: string | null } {
  const why = blocked(state, deal)
  if (why) return { ok: false, message: why, treatyId: null }
  const F = state.entities[deal.fromId]
  const T = state.entities[deal.toId]
  const effects: string[] = []
  let treatyId: string | null = null
  if (deal.kind === 'peace') {
    const war = openWar(state, F.id, T.id)!
    const t = applyPeace(state, war, F.id, deal.terms, turn)
    if (!t) return { ok: false, message: 'the treaty could not be concluded', treatyId: null }
    record(state, deal, 'accepted', turn, `Peace treaty: ${deal.terms.map((x) => termText(state, x)).join('; ')}`, t.id)
    return { ok: true, message: `Peace treaty signed: ${deal.terms.map((x) => termText(state, x)).join('; ')}.`, treatyId: t.id }
  }
  const type = TREATY_OF[deal.kind]
  if (type) {
    treatyId = applySignTreaty(state, F.id, T.id, type, turn)
    if (!treatyId) return { ok: false, message: 'the treaty could not be concluded', treatyId: null }
    const t = state.treaties[treatyId]
    t.conditions = [...deal.conditions]
    if (deal.terms.length) t.terms = JSON.parse(JSON.stringify(deal.terms))
  }
  const treaty = treatyId ? state.treaties[treatyId] : null
  switch (deal.kind) {
    case 'defense_pact':
      setRelationStatus(state, F.id, T.id, 'allied')
      effects.push('each will defend the other if attacked')
      break
    case 'trade_agreement':
    case 'economic_union':
      for (const [a, b] of [[F.id, T.id], [T.id, F.id]]) { const n = state.sim?.nations[a]; if (n) delete n.trade.tariffsOn[b] }
      effects.push(deal.kind === 'economic_union' ? 'tariffs between them end and their markets grow together' : 'special tariffs between them end and trade grows')
      break
    case 'arms_purchase':
    case 'arms_sale': {
      const seller = deal.kind === 'arms_sale' ? F : T
      const buyer = deal.kind === 'arms_sale' ? T : F
      const price = deal.usd ?? fairPrice(deal)
      treaty!.delivery = { sellerId: seller.id, buyerId: buyer.id, unit: deal.unit ?? 'aircraft', total: deal.quantity!, left: deal.quantity! }
      noteSale(state, seller.id, buyer.id, deal.unit ?? 'aircraft', deal.quantity!, price, turn)
      payUsd(buyer, null, price * 0.3)
      seller.economy.treasuryUsd += price * 0.3
      treaty!.owed = { fromId: buyer.id, toId: seller.id, usd: Math.round(price * 0.7), monthlyUsd: Math.ceil((price * 0.7) / 12) }
      effects.push(`${buyer.name} buys ${goodsText(deal)} from ${seller.name} for ${usdText(price)}: 30% paid now, the rest as they are delivered over a year`)
      break
    }
    case 'military_base': {
      const rent = Math.max(5e7, Math.round((Math.min(F.economy.gdpUsd * 0.0001, T.economy.gdpUsd * 0.002)) / 1e7) * 1e7)
      treaty!.base = { hostId: T.id, operatorId: F.id, rentUsd: rent }
      ;(F.built ??= {}).base_abroad = (F.built.base_abroad ?? 0) + 1
      effects.push(`${F.name} may station forces in ${T.name}, and pays ${usdText(rent)} a year`)
      break
    }
    case 'un_support':
      effects.push(`${T.name} will vote for ${F.name}'s permanent seat`)
      break
    case 'guarantee': {
      const g = deal.terms.find((x) => x.kind === 'guarantee')
      if (g?.kind === 'guarantee') {
        treaty!.memberIds = [g.fromId, g.toId]
        effects.push(`${state.entities[g.fromId].name} promises to defend ${state.entities[g.toId].name} if it is attacked`)
      }
      break
    }
    case 'non_aggression':
      effects.push('neither will attack the other')
      break
    case 'technology':
      effects.push('their laboratories and arms makers will work together')
      break
    case 'border_settlement': {
      if (deal.regionIds.length) {
        const give = deal.regionIds.filter((id) => state.regions[id].countryId === T.id)
        const get = deal.regionIds.filter((id) => state.regions[id].countryId === F.id)
        for (const [ids, to] of [[give, F.id], [get, T.id]] as [string[], string][]) {
          const back = ids.filter((id) => state.regions[id].originCountryId === to)
          if (back.length) incorporate(state, to, back, 'restoration', turn, treatyId)
          const rest = ids.filter((id) => !back.includes(id))
          if (rest.length) incorporate(state, to, rest, 'cession', turn, treatyId)
          if (ids.length) effects.push(`${regionList(state, ids)} now ${ids.length > 1 ? 'belong' : 'belongs'} to ${state.entities[to].name}`)
        }
        if (deal.usd) { payUsd(F, T, deal.usd); effects.push(`${F.name} pays ${usdText(deal.usd)}`) }
      } else {
        for (const [o, c] of [[F.id, T.id], [T.id, F.id]]) {
          for (const r of occupiedBy(state, o, c)) transferRegion(state, r.id, c, turn)
          for (const r of Object.values(state.regions)) if (r.countryId === o && r.contestedByIds.includes(c)) {
            r.contestedByIds = r.contestedByIds.filter((x) => x !== c)
            r.disputed = r.controllerId !== r.countryId || r.contestedByIds.length > 0
          }
        }
        effects.push('both sides drop their claims, occupied land is returned, and the present border is final')
      }
      break
    }
    case 'aid': {
      const giver = deal.quantity === 1 ? F : T
      const taker = giver === F ? T : F
      payUsd(giver, taker, deal.usd!)
      remember(state, taker.id, giver.id, 'aid', 9, `Gave us ${usdText(deal.usd!)}`, turn)
      effects.push(`${giver.name} transfers ${usdText(deal.usd!)} to ${taker.name}`)
      break
    }
    case 'lift_sanctions':
      applyLiftSanction(state, T.id, F.id)
      effects.push(`${T.name} lifts its sanctions on ${F.name}`)
      break
    case 'recognize_annexation': {
      const o = lastAnnexation(state, F.id)!
      o.recognizedBy = [...new Set([...o.recognizedBy, T.id])]
      o.rejectedBy = o.rejectedBy.filter((x) => x !== T.id)
      effects.push(`${T.name} recognizes ${regionList(state, o.regionIds)} as part of ${F.name}`)
      break
    }
  }
  // Conditions take effect with the signature.
  for (const c of deal.conditions) {
    if ((c === 'payment' || c === 'investment') && deal.paymentUsd) {
      payUsd(F, T, deal.paymentUsd)
      if (c === 'investment') T.economy.gdpUsd += deal.paymentUsd * 0.3
      effects.push(`${F.name} ${c === 'payment' ? 'pays' : 'invests'} ${usdText(deal.paymentUsd)}`)
    } else if (c === 'lift_sanctions') { if (isSanctioning(state, F.id, T.id)) applyLiftSanction(state, F.id, T.id); effects.push('sanctions are lifted') }
    else if (c === 'withdraw') { const l = occupiedBy(state, F.id, T.id); for (const r of l) transferRegion(state, r.id, T.id, turn); if (l.length) effects.push(`${F.name} returns ${regionList(state, l.map((r) => r.id))}`) }
    else if (c === 'market_access') { const n = state.sim?.nations[F.id]; if (n) delete n.trade.tariffsOn[T.id]; effects.push(`${F.name} opens its market`) }
    else if (c === 'technology') { T.military.techLevel = clamp(T.military.techLevel + 3, 0, 100); effects.push(`${F.name} shares technology`) }
    else effects.push(CONDITION_TEXT[c])
  }
  adjustOpinion(state, F.id, T.id, type ? 2 : 6) // applySignTreaty already warmed relations
  for (const [a, b] of [[F.id, T.id], [T.id, F.id]]) remember(state, a, b, deal.kind === 'trade_agreement' || deal.kind.startsWith('arms') ? 'trade' : 'treaty', 6, `Signed a ${DEAL_NAME[deal.kind]} with us`, turn)
  const label = DEAL_NAME[deal.kind]
  const text = `${label[0].toUpperCase()}${label.slice(1)}: ${effects.join('; ')}`
  record(state, deal, 'accepted', turn, text, treatyId)
  pushNews(state, turn, withArticles(`${F.name} and ${T.name} Agree on ${/^(?:support|financial|lifting|recognition|settlement)/.test(label) ? titled(label) : `${/^[aeiou]/.test(label) ? 'an' : 'a'} ${titled(label)}`}`), withArticles(`${F.name} and ${T.name} have signed: ${effects.join('; ')}.`), [F.id, T.id], {
    category: ['trade_agreement', 'economic_union', 'aid'].includes(deal.kind) ? 'economy' : ['defense_pact', 'military_base', 'arms_purchase', 'arms_sale'].includes(deal.kind) ? 'military' : deal.regionIds.length ? 'territorial' : 'diplomacy',
    importance: ['defense_pact', 'military_base', 'economic_union', 'border_settlement'].includes(deal.kind) ? 'major' : 'medium', consequences: effects,
  })
  if (deal.kind === 'defense_pact') reactWorld(state, { kind: 'alliance', actorId: F.id, targetId: T.id, what: `the defence pact between ${F.name} and ${T.name}` }, turn)
  if (deal.kind === 'military_base') reactWorld(state, { kind: 'base_abroad', actorId: F.id, targetId: T.id, what: `the military base in ${T.name}` }, turn)
  return { ok: true, message: `${text}.`, treatyId }
}
const titled = (t: string) => t.replace(/\b[a-z]/g, (c) => c.toUpperCase()).replace(/\b(For|The|Of|In|To|A|An)\b/g, (w) => w.toLowerCase())

export function record(state: WorldState, d: Deal, outcome: 'accepted' | 'rejected' | 'countered', turn: number, text: string, treatyId: string | null = null): void {
  const list = (state.sim!.proposals ??= [])
  list.push({ turn, fromId: d.fromId, toId: d.toId, kind: d.kind, outcome, text, treatyId })
  if (list.length > 400) list.splice(0, list.length - 400)
}
export const recordsOf = (state: WorldState, id: string) => (state.sim?.proposals ?? []).filter((p) => p.fromId === id || p.toId === id).reverse()

/** Monthly: agreements do what they say. */
export function advanceAgreements(state: WorldState, turn: number): void {
  const growth = new Map<string, number>()
  for (const t of Object.values(state.treaties)) {
    if (!t.active || t.memberIds.length !== 2) continue
    const [a, b] = t.memberIds.map((id) => state.entities[id])
    if (!a || !b) continue
    if (!isAlive(a) || !isAlive(b)) { if (t.type !== 'peace_treaty') endTreaty(state, t, turn, 'one side no longer exists'); continue }
    if ((t.conditions ?? []).includes('time_limit') && turn - t.signedTurn > 10 * TICKS_PER_YEAR) { endTreaty(state, t, turn, 'expired'); pushNews(state, turn, `${titled(TREATY_NAME[t.type])} Between ${a.name} and ${b.name} Expires`, `The ten-year agreement has run out.`, [a.id, b.id], { category: 'diplomacy', importance: 'minor' }); continue }
    if (t.type === 'economic_union') for (const [x, y] of [[a, b], [b, a]]) growth.set(x.id, (growth.get(x.id) ?? 0) + 0.08 + 0.2 * Math.min(1, y.economy.gdpUsd / Math.max(1, x.economy.gdpUsd * 4)))
    if (t.type === 'technology') for (const [x, y] of [[a, b], [b, a]]) { growth.set(x.id, (growth.get(x.id) ?? 0) + 0.04); if (y.military.techLevel > x.military.techLevel) x.military.techLevel = Math.min(100, x.military.techLevel + 0.12) }
    if ((t.conditions ?? []).includes('joint_planning')) for (const e of [a, b]) { const f = e.military.forces; if (f) { f.command = Math.min(97, f.command + 0.5); f.training = Math.min(97, f.training + 0.3) } }
    if (t.base) {
      const host = state.entities[t.base.hostId]
      const op = state.entities[t.base.operatorId]
      if (host && op) payUsd(op, host, t.base.rentUsd / 12)
    }
    if (t.delivery && t.delivery.left > 0) {
      const d = t.delivery
      const seller = state.entities[d.sellerId]
      const buyer = state.entities[d.buyerId]
      const n = Math.min(d.left, Math.ceil(d.total / 12))
      const unit = d.unit === 'troops' ? 'artillery' : d.unit
      // Half from stock, half newly built.
      seller.military.equipment[unit] = Math.max(0, seller.military.equipment[unit] - Math.floor(n / 2))
      buyer.military.equipment[unit] += n
      d.left -= n
      if (d.left <= 0) {
        pushNews(state, turn, `${buyer.name} Receives the Last of Its ${UNIT_NAME[d.unit].replace(/\b\w/g, (c) => c.toUpperCase())} From ${seller.name}`, `All ${d.total.toLocaleString('en-US')} ${UNIT_NAME[d.unit]} ordered from ${seller.name} have been delivered.`, [buyer.id, seller.id], { category: 'military', importance: 'minor' })
        t.active = false
        t.endTurn = turn
        t.endReason = 'completed'
        if (t.owed && t.owed.usd > 0) { payUsd(state.entities[t.owed.fromId], state.entities[t.owed.toId], t.owed.usd); t.owed.usd = 0 }
      }
    }
  }
  for (const [id, n] of Object.entries(state.sim!.nations)) n.bonuses.treatyGrowth = round(Math.min(0.45, growth.get(id) ?? 0), 3)
}

/** Whether a country could defend itself alone against its main threat. */
export const outmatched = (state: WorldState, id: string, byId: string): boolean => militaryStrength(state.entities[byId]) > militaryStrength(state.entities[id]) * 2.5 && forcesOf(state.entities[id]).warheads === 0
export { occupiedIn }
