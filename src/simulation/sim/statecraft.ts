import type { Deal, DealKind, WorldState } from '@/domain/schemas'
import { doctrineFor } from '@/igpt/doctrines'
import { isAlive } from '@/igpt/context'
import { possessive } from '../modules/dispatch'
import { advanceForces, defenceBudgetUsd, forcesOf, militaryStrength } from '../modules/military'
import { pushNews, withArticles } from '../modules/news'
import { advancePeaceTreaties } from '../modules/peace'
import { dueObligations } from '../modules/warSupport'
import { advanceAgreements, answerDeal, blocked, fairPrice, mainFear, newDeal, outmatched, signDeal, weighDeal } from './agreements'
import { clamp, round } from './ids'
import { opinionOf } from './negotiation'
import { areAllied, atWarTogether, changeConduct, fadeMemories, nearness, threatOf } from './relations'
import { brokenPromise, offerToPlayer } from './talks'
import { reactWorld } from './worldReaction'
import { diplomaticFit, FIT_OF, landDispute, newGovernment, recordRelationWatch, type Fit } from './geopolitics'
import { advanceDefenceIndustry, aiDefencePlants } from './defenceIndustry'
import { advanceEnergyDeals } from './energyDeals'
import { advanceDevelopment } from './development'
import { advanceCities, aiCityPolicy } from './cities'

/**
 * The monthly round of statecraft: armies follow their budgets, memories
 * fade, treaties do their work, governments notice what others are building
 * up, the threatened look for protectors, and countries with something to
 * gain from each other make agreements -- with each other and the player.
 */
export const JUMP = 1.35

export function advanceStatecraft(state: WorldState, turn: number, rng: () => number): void {
  const sim = state.sim!
  const alive = Object.values(state.entities).filter(isAlive)
  fadeMemories(state, turn)
  recordRelationWatch(state, turn)
  dueObligations(state, turn, (ally) => brokenPromise(state, ally, turn))
  advancePeaceTreaties(state, turn)
  advanceAgreements(state, turn)

  const fighting = new Map<string, number>()
  for (const w of Object.values(state.wars)) {
    if (!w.active) continue
    const hot = w.offensive && w.offensive.untilTurn >= turn ? 0.8 : 0.3
    for (const id of [...w.attackerIds, ...w.defenderIds]) fighting.set(id, Math.min(1.6, (fighting.get(id) ?? 0) + hot))
  }
  const jumps: { id: string; size: number; weight: number }[] = []
  let changes = 0
  const slow = turn % 40 < 10 // AI budgets are reviewed three times a year
  for (const e of alive) {
    const n = sim.nations[e.id]
    if (!n) continue
    advanceForces(e)
    advanceDefenceIndustry(state, e, turn)
    if (fighting.has(e.id)) n.bonuses.warCost = round(fighting.get(e.id)!, 2)
    else delete n.bonuses.warCost
    advanceNuclear(state, e.id, turn)
    const c = n.conduct
    if (!c) continue
    const atWar = fighting.has(e.id)
    c.aggression = round(Math.max(0, c.aggression - (atWar ? 0.1 : 0.4)), 1)
    c.credibility = round(c.credibility + clamp(70 - c.credibility, -0.25, 0.25), 2)
    c.prestige = round(c.prestige + clamp(50 - c.prestige, -0.3, 0.3), 2)
    // A build-up is measured against what the country usually spends.
    const now = defenceBudgetUsd(e)
    if (c.usualSpendUsd > 0 && (e.isPlayerControlled ? now / c.usualSpendUsd >= JUMP && now - c.usualSpendUsd > 1e9 : slow && now / c.usualSpendUsd >= 1.6 && now - c.usualSpendUsd > 8e9) && !atWar) jumps.push({ id: e.id, size: now / c.usualSpendUsd, weight: now - c.usualSpendUsd + (e.isPlayerControlled ? 1e15 : 0) })
    else c.usualSpendUsd = Math.round(c.usualSpendUsd + (now - c.usualSpendUsd) * 0.05)
    if (c.government !== e.government.type) {
      const from = c.government.replace(/_/g, ' ')
      c.government = e.government.type
      if (from) newGovernment(state, e.id, turn)
      if (from && changes++ < 2 && (e.economy.gdpUsd > 5e10 || e.isPlayerControlled)) reactWorld(state, { kind: 'government_change', actorId: e.id, what: `the change from ${from} to ${e.government.type.replace(/_/g, ' ')}` }, turn)
    }
  }
  const j = jumps.sort((a, b) => b.weight - a.weight)[0]
  if (j) reactWorld(state, { kind: 'military_spending', actorId: j.id, size: j.size }, turn)

  seekProtection(state, turn, rng)
  aiDefencePlants(state, alive, turn, rng)
  makeDeals(state, turn, rng)
  advanceEnergyDeals(state, turn, rng)
  advanceDevelopment(state, turn, rng, new Set(fighting.keys()))
  advanceCities(state, turn)
  aiCityPolicy(state, turn, rng)
  approachPlayer(state, turn, rng)
}

// ------------------------------------------------------- nuclear programme
/** Years a weapons programme takes: less for a rich, advanced country. */
export function nuclearYears(state: WorldState, id: string): number {
  const e = state.entities[id]
  return round(clamp(9 - e.military.techLevel * 0.04 - Math.log10(e.economy.gdpUsd / 1e11) * 1.5 - ((state.sim?.nations[id]?.infra.nuclearGw ?? 0) > 1 ? 1 : 0), 2.5, 12), 1)
}
function advanceNuclear(state: WorldState, id: string, turn: number): void {
  const b = state.sim!.nations[id].bonuses
  if (!b.nukeCost) return
  const e = state.entities[id]
  if ((b.nukeProgress ?? 0) < 1) {
    b.nukeProgress = round(Math.min(1, (b.nukeProgress ?? 0) + 1 / 12 / nuclearYears(state, id)), 4)
    if (b.nukeProgress < 1) return
    e.military.forces ??= forcesOf(e)
    e.military.forces.warheads += 2
    pushNews(state, turn, `${e.name} Tests a Nuclear Weapon`, `${e.name} has carried out its first nuclear test and now has a small number of warheads. No country will attack it lightly again; many will trust it less.`, [id], { category: 'military', importance: 'critical', historyCategory: 'military' })
    reactWorld(state, { kind: 'nuclear_weapons', actorId: id, what: 'the nuclear test' }, turn)
  } else if (turn % 30 < 10) (e.military.forces ??= forcesOf(e)).warheads += 1
}

// ------------------------------------------------------------ protection
/** A country facing a much stronger rival looks abroad for help, before it
 *  comes to a war. Isolated countries find nobody. */
function seekProtection(state: WorldState, turn: number, rng: () => number): void {
  const scared = Object.values(state.entities)
    .filter((e) => isAlive(e) && !e.isPlayerControlled && !doctrineFor(e).neutral && e.allianceIds.length < 3 && !Object.values(state.wars).some((w) => w.active && (w.attackerIds.includes(e.id) || w.defenderIds.includes(e.id))))
    .map((e) => ({ e, fear: mainFear(state, e.id) }))
    .filter((x) => x.fear && x.fear.value >= 50 && opinionOf(state, x.e.id, x.fear.id) < -15 && outmatched(state, x.e.id, x.fear.id))
  if (!scared.length || rng() > 0.25) return
  const { e, fear } = scared[Math.floor(rng() * scared.length)]
  const helper = Object.values(state.entities)
    .filter((h) => isAlive(h) && h.id !== e.id && h.id !== fear!.id && !areAllied(state, e.id, h.id) && !areAllied(state, h.id, fear!.id) && opinionOf(state, e.id, h.id) >= 15 && militaryStrength(h) > militaryStrength(e))
    .map((h) => ({ h, s: opinionOf(state, h.id, e.id) + Math.log10(militaryStrength(h)) * 12 }))
    .sort((a, b) => b.s - a.s)[0]?.h
  if (!helper) return
  const deal = newDeal('guarantee', e.id, helper.id, { terms: [{ kind: 'guarantee', fromId: helper.id, toId: e.id }] })
  if (blocked(state, deal) || Object.values(state.treaties).some((t) => t.active && t.type === 'guarantee' && t.memberIds[1] === e.id)) return
  const F = state.entities[fear!.id].name
  if (helper.isPlayerControlled) { offerToPlayer(state, deal, turn, `We are worried about ${F}, whose forces are far stronger than ours. We ask you to guarantee our security.`); return }
  if (answerDeal(state, deal).answer === 'accept') { signDeal(state, deal, turn); return }
  pushNews(state, turn, withArticles(`${e.name} Seeks Protection Against ${F}`), withArticles(`${e.name} asked ${helper.name} for a security guarantee against ${F}. ${helper.name} was not ready to give one.`), [e.id, helper.id, fear!.id], { category: 'diplomacy', importance: 'minor', causes: [`Fear of ${F}`] })
}

// ------------------------------------------------- agreements between AIs
/** What `a` would like from `b`, if anything, and why it makes sense now.
 *  Every option has to fit the two countries' situation (geopolitics.ts):
 *  no friendship pacts across a land dispute, no trade talks in the middle
 *  of a war, cooperation between rivals only against a common threat. */
function wish(state: WorldState, a: string, b: string, rng: () => number): { deal: Deal; fit: Fit } | null {
  const A = state.entities[a]
  const B = state.entities[b]
  const op = opinionOf(state, a, b)
  const options: DealKind[] = []
  if (op >= 25) options.push('technology')
  if (op >= 10) options.push('trade_agreement')
  // Allies have no need to promise each other that.
  if (!areAllied(state, a, b) && (op >= 10 || landDispute(state, a, b).serious || threatOf(state, a, b).value >= 30)) options.push('non_aggression')
  if (landDispute(state, a, b).serious && op > -50) options.push('border_settlement')
  if (op >= 60 && A.government.type === B.government.type && A.economy.gdpUsd < B.economy.gdpUsd * 5 && B.economy.gdpUsd < A.economy.gdpUsd * 5) options.push('economic_union')
  if (op >= 15 && threatOf(state, a, mainFear(state, a, b)?.id ?? b).value >= 35 && B.military.equipment.aircraft > 80) options.push('arms_purchase')
  if (state.sanctions[`SANC-${b}-${a}`]) options.push('lift_sanctions')
  const fits = options.map((k) => ({ k, fit: diplomaticFit(state, a, b, FIT_OF[k]) })).filter((x) => x.fit.ok)
  // Facing the same danger, even countries that are not close look at
  // working together.
  if (!fits.length && op > -40) for (const k of ['technology', 'trade_agreement'] as DealKind[]) { const fit = diplomaticFit(state, a, b, FIT_OF[k]); if (fit.ok && fit.enemy) fits.push({ k, fit }) }
  if (!fits.length) return null
  const { k: kind, fit } = fits[Math.floor(rng() * fits.length)]
  if (kind === 'border_settlement') return null // settled in talks with the player, or by war; not proposed blind
  if (kind !== 'arms_purchase') return { deal: newDeal(kind, a, b), fit }
  const unit = rng() < 0.5 ? ('aircraft' as const) : ('tanks' as const)
  const d = newDeal('arms_purchase', a, b, { unit, quantity: 1 })
  const n = Math.floor(Math.min((A.economy.gdpUsd * 0.004) / fairPrice({ ...d, quantity: 100 }) * 100, B.military.equipment[unit] * 0.15, 120))
  return n >= 6 ? { deal: { ...d, quantity: n, usd: fairPrice({ ...d, quantity: n }) }, fit } : null
}

function makeDeals(state: WorldState, turn: number, rng: () => number): void {
  const list = Object.values(state.entities).filter((e) => isAlive(e) && !e.isPlayerControlled && e.economy.gdpUsd > 2e10)
  for (let i = 0; i < 4; i++) {
    if (rng() > 0.3) continue
    const a = list[Math.floor(rng() * list.length)]
    if (!a) return
    const friends = a.relations.filter((r) => r.opinion >= 10 && state.entities[r.otherEntityId] && isAlive(state.entities[r.otherEntityId]) && !state.entities[r.otherEntityId].isPlayerControlled)
    const b = friends[Math.floor(rng() * friends.length)]?.otherEntityId
    if (!b || atWarTogether(state, a.id, b)) continue
    const deal = wish(state, a.id, b, rng)?.deal
    if (!deal || blocked(state, deal) || weighDeal(state, deal, a.id).score < 0) continue
    const v = answerDeal(state, deal)
    const final = v.answer === 'accept' ? deal : v.counter
    if (final && !blocked(state, final)) signDeal(state, final, turn)
  }
}

// ------------------------------------------------------ calls on the player
function approachPlayer(state: WorldState, turn: number, rng: () => number): void {
  const me = state.playerEntityId
  if (!state.entities[me] || !isAlive(state.entities[me])) return
  if (rng() > 0.14 || Object.values(state.sim!.talks ?? {}).filter((t) => t.open && turn - t.lastTurn < 40).length >= 3) return
  const near = Object.values(state.entities)
    // Friends, and tense neighbours that would rather lower the danger.
    .filter((e) => isAlive(e) && e.id !== me && !atWarTogether(state, e.id, me) && (opinionOf(state, e.id, me) >= 10 || (opinionOf(state, e.id, me) > -60 && nearness(e, state.entities[me]) >= 1)) && e.economy.gdpUsd > 1e10)
    .map((e) => ({ e, w: opinionOf(state, e.id, me) + Math.log10(e.economy.gdpUsd / 1e10) * 25 + rng() * 60 }))
    .sort((a, b) => b.w - a.w)
    .slice(0, 6)
  for (const { e } of near) {
    const w = wish(state, e.id, me, rng)
    const deal = w?.deal
    if (!w || !deal || blocked(state, deal) || weighDeal(state, deal, e.id).score < 0.05) continue
    const why: Partial<Record<DealKind, string>> = {
      technology: 'Our research institutes see much to gain from working with yours.', trade_agreement: `Our exporters would like better access to ${possessive(state.entities[me].name)} market, and yours to ours.`, non_aggression: 'We value peaceful relations and would like to put them in writing.',
      economic_union: 'Our economies already belong together in many ways.', arms_purchase: 'Our armed forces need modern equipment, and we trust yours.', lift_sanctions: 'Your sanctions have served their time.',
    }
    // A shared danger is said plainly; it is the real reason.
    const reason = w.fit.enemy ? `${state.entities[w.fit.enemy].name} worries us, and we believe it worries you too. ${why[deal.kind] ?? ''}`.trim() : deal.kind === 'non_aggression' && opinionOf(state, e.id, me) < 10 ? `There is tension between our countries, and ${w.fit.why}. We would rather put that danger behind us.` : (why[deal.kind] ?? '')
    if (offerToPlayer(state, deal, turn, reason)) return
  }
}
export { changeConduct }
