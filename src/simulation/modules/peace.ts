import { reactWorld } from '../sim/worldReaction'
import type { PeaceTerm, Region, Treaty, War, WorldState } from '@/domain/schemas'
import { doctrineFor } from '@/igpt/doctrines'
import { TICKS_PER_YEAR, yearsToTicks } from '../gameDate'
import { changeConduct, remember } from '../sim/relations'
import { usdText } from '../sim/civicOrders'
import { clamp, round } from '../sim/ids'
import { adjustOpinion, applySignTreaty, setRelationStatus } from './diplomacy'
import { armyLeft, capitalHeldBy, heldPopShare, sideForce } from './front'
import { advantageOf } from './military'
import { pushNews } from './news'
import { applyRecognize } from './diplomacy'
import { incorporate, regionList } from './sovereignty'
import { appendStoryStage } from './story'
import { transferRegion } from './territory'

/**
 * How wars are settled. Winning the fighting gives leverage, not land: what
 * each side keeps is decided by the terms, and a government only signs what
 * it can live with. It weighs how badly the war is going against what it
 * would lose -- people, territory, money, its army, its own survival in
 * office -- and answers with terms of its own when the price is too high.
 */
const pow = (state: WorldState, war: War, ids: string[]) => sideForce(state, war, ids)

/** The war between two countries that still needs a settlement: one being
 *  fought, or one that ended with land still occupied. */
export function openWar(state: WorldState, a: string, b: string): War | null {
  const between = Object.values(state.wars).filter((w) => (w.attackerIds.includes(a) && w.defenderIds.includes(b)) || (w.attackerIds.includes(b) && w.defenderIds.includes(a)))
  return between.find((w) => w.active) ?? between.filter((w) => !w.settled && !w.isCivilWar).sort((x, y) => (y.endTurn ?? 0) - (x.endTurn ?? 0))[0] ?? null
}
const sidesOf = (w: War, id: string) => (w.attackerIds.includes(id) ? { mine: w.attackerIds, theirs: w.defenderIds, sign: 1 } : { mine: w.defenderIds, theirs: w.attackerIds, sign: -1 })

/** Regions of either side held by the other. */
export function occupiedIn(state: WorldState, w: War): Region[] {
  const all = new Set([...w.attackerIds, ...w.defenderIds])
  return Object.values(state.regions).filter((r) => r.controllerId !== r.countryId && all.has(r.countryId) && all.has(r.controllerId))
}

export function termText(state: WorldState, t: PeaceTerm): string {
  const n = (id: string) => state.entities[id]?.name ?? id
  switch (t.kind) {
    case 'territory': return `${regionList(state, t.regionIds)} ${t.regionIds.length > 1 ? 'become' : 'becomes'} part of ${n(t.toId)}`
    case 'reparations': return `${n(t.fromId)} pays ${n(t.toId)} ${usdText(t.usd)} in reparations over five years`
    case 'demilitarized': return `${regionList(state, t.regionIds)} becomes a demilitarised zone`
    case 'arms_limit': return `${n(t.countryId)} keeps its defence spending at or below ${t.spendingPct}% of GDP for ten years`
    case 'recognition': return `${n(t.byId)} recognizes the independence of ${n(t.entityId)}`
    case 'withdrawal': return 'all other occupied land is returned'
    case 'guarantee': return `${n(t.fromId)} guarantees the security of ${n(t.toId)}`
    case 'government': return `${n(t.countryId)} holds new elections under a new government`
    case 'prisoners': return 'prisoners of war are exchanged'
    case 'trade': return 'trade between the two countries reopens'
    case 'non_aggression': return 'neither side will attack the other'
  }
}

export interface PeaceView {
  accept: boolean
  /** Pressure to sign minus the price; above 0 they sign. */
  margin: number
  pressure: number
  cost: number
  reasons: string[]
  /** What they would sign instead, if anything. */
  counter: PeaceTerm[] | null
}

/** Would `responderId` sign these terms? */
export function evaluatePeace(state: WorldState, war: War, responderId: string, terms: PeaceTerm[], depth = 0): PeaceView {
  const { mine, theirs, sign } = sidesOf(war, responderId)
  const e = state.entities[responderId]
  const score = war.warScore * sign
  const weary = war.front?.weariness[responderId] ?? 0
  const held = heldPopShare(state, [responderId], theirs)
  const iHold = theirs.reduce((a, id) => a + heldPopShare(state, [id], mine), 0)
  const ratio = pow(state, war, theirs) / Math.max(1, pow(state, war, mine))
  const reasons: string[] = []
  let pressure = 0.12 - (score / 100) * 0.55 + weary / 220 + clamp(Math.log10(Math.max(0.02, ratio)) * 0.28, -0.35, 0.5) + held * 0.45
  if (capitalHeldBy(state, responderId, theirs)) { pressure += 0.2; reasons.push('the capital has fallen') }
  if (held > 0.1) reasons.push(`${Math.round(held * 100)}% of its people live under occupation`)
  if (war.front && armyLeft(state, war, mine) < 0.5) { pressure += 0.12; reasons.push('its army is badly weakened') }
  if (['major', 'overwhelming', 'decisive'].includes(advantageOf(ratio))) reasons.push('it is far weaker militarily')
  if (iHold > 0.05 && score > 10) reasons.push('it is winning')
  if (weary > 45) reasons.push('its people are tired of the war')
  // The economy, the voters and the rest of the world weigh too.
  if (e.economy.growthRatePct < -2) { pressure += Math.min(0.1, -e.economy.growthRatePct / 50); reasons.push('its economy is shrinking') }
  if ((state.sim?.nations[responderId]?.politics.approval ?? 50) < 30) { pressure += 0.05; reasons.push('the government is losing support at home') }
  const sanctioned = Object.values(state.sanctions).filter((x) => x.targetId === responderId).length
  if (sanctioned >= 3) { pressure += Math.min(0.1, sanctioned * 0.02); reasons.push(`${sanctioned} countries have sanctions on it`) }
  const gdp = Math.max(1, e.economy.gdpUsd)
  const home = heldPopShare(state, [responderId], [responderId])
  const costs: { t: PeaceTerm | null; v: number }[] = []
  let ceded = 0
  let cededShare = 0
  const withdraw = terms.some((t) => t.kind === 'withdrawal')
  for (const t of terms) {
    let v = 0
    if (t.kind === 'territory' && !mine.includes(t.toId)) {
      for (const id of t.regionIds) {
        const r = state.regions[id]
        if (!r || r.countryId !== responderId) continue
        ceded++
        cededShare += r.populationShare
        v += 0.05 + r.populationShare * 1.5 * (theirs.includes(r.controllerId) ? 0.6 : 1.7) + (r.isCapitalRegion ? 0.5 : 0)
      }
      if (cededShare > 0.92) { v += held >= 0.85 ? 0 : 1.2; reasons.push('it would cease to exist as a state') }
    } else if (t.kind === 'territory') {
      for (const id of t.regionIds) v -= (state.regions[id]?.populationShare ?? 0) * 1.2 + 0.05
    } else if (t.kind === 'reparations') v = (t.fromId === responderId ? 1 : -0.8) * ((t.usd / gdp) * 100) * 0.028
    else if (t.kind === 'arms_limit') v = t.countryId === responderId ? 0.08 + Math.max(0, e.economy.militarySpendingPctOfGdp - t.spendingPct) * 0.05 : -0.1
    else if (t.kind === 'demilitarized') v = t.regionIds.some((id) => state.regions[id]?.countryId === responderId) ? 0.07 : -0.05
    else if (t.kind === 'government') v = t.countryId === responderId ? (e.government.type === 'democracy' ? 0.35 : 0.65) : -0.15
    else if (t.kind === 'recognition') v = t.byId === responderId ? 0.15 : 0
    else if (t.kind === 'guarantee') v = t.toId === responderId ? -0.1 : 0.05
    else if (t.kind === 'prisoners' || t.kind === 'trade') v = -0.04
    else if (t.kind === 'non_aggression') v = -0.06
    costs.push({ t, v })
  }
  // Getting occupied land back is worth a lot; giving it up costs a winner.
  const cededIds = new Set(terms.flatMap((t) => (t.kind === 'territory' ? t.regionIds : [])))
  const back = held - [...cededIds].reduce((a, id) => a + (state.regions[id]?.countryId === responderId && theirs.includes(state.regions[id].controllerId) ? state.regions[id].populationShare : 0), 0)
  if (withdraw) costs.push({ t: null, v: -Math.max(0, back) * 0.5 + (iHold > 0 ? Math.min(0.5, 0.1 + iHold * 0.6) : 0) })
  else if (back > 0.02) costs.push({ t: null, v: 0.12 + back * 0.35 })
  // Public opinion and the government's own survival.
  const proud = clamp(0.85 + (e.parties.find((p) => p.ruling)?.ideology.nationalism ?? 50) / 250 + (e.government.type === 'democracy' ? 0.08 : 0) + ((state.sim?.nations[responderId]?.politics.approval ?? 50) < 35 ? 0.08 : 0), 0.85, 1.4)
  const cost = costs.reduce((a, c) => a + (c.v > 0 ? c.v * proud : c.v), 0) + 0.12
  if (ceded && cost > pressure) reasons.push(home > 0.9 ? 'it still holds almost all of its land' : 'it will not sign away so much territory')
  const margin = round(pressure - cost, 3)
  const view: PeaceView = { accept: margin >= 0, margin, pressure: round(pressure, 3), cost: round(cost, 3), reasons, counter: null }
  if (view.accept || depth > 0) return view
  // What it could live with: soften the hardest term until it fits.
  let next: PeaceTerm[] = structuredClone(JSON.parse(JSON.stringify(terms)))
  if (!withdraw && back > 0.02) next.push({ kind: 'withdrawal' })
  for (let i = 0; i < 12; i++) {
    const v = evaluatePeace(state, war, responderId, next, 1)
    if (v.accept) return { ...view, counter: next.length ? next : null }
    next = soften(state, next, responderId, theirs)
    if (!next.length) break
  }
  const bare: PeaceTerm[] = [{ kind: 'withdrawal' }, { kind: 'non_aggression' }]
  if (evaluatePeace(state, war, responderId, bare, 1).accept) return { ...view, counter: bare }
  return view
}

function soften(state: WorldState, terms: PeaceTerm[], responderId: string, theirs: string[]): PeaceTerm[] {
  const out = terms.map((t) => ({ ...t })) as PeaceTerm[]
  const land = out.find((t) => t.kind === 'territory' && !(t.toId === responderId)) as Extract<PeaceTerm, { kind: 'territory' }> | undefined
  if (land && land.regionIds.length) {
    // First give up on land not even held, then the most populous.
    const list = [...land.regionIds].sort((a, b) => Number(!theirs.includes(state.regions[b]?.controllerId ?? '')) - Number(!theirs.includes(state.regions[a]?.controllerId ?? '')) || (state.regions[b]?.populationShare ?? 0) - (state.regions[a]?.populationShare ?? 0))
    land.regionIds = list.slice(Math.max(1, Math.ceil(list.length * 0.3)))
    return out.filter((t) => t.kind !== 'territory' || t.regionIds.length)
  }
  const hard = out.findIndex((t) => t.kind === 'government')
  if (hard >= 0) return out.filter((_, i) => i !== hard)
  const pay = out.find((t) => t.kind === 'reparations' && t.fromId === responderId) as Extract<PeaceTerm, { kind: 'reparations' }> | undefined
  if (pay && pay.usd > state.entities[responderId].economy.gdpUsd * 0.004) { pay.usd = Math.round((pay.usd / 2) / 1e7) * 1e7; return out }
  return out.filter((t) => t.kind !== 'reparations' && t.kind !== 'arms_limit' && t.kind !== 'demilitarized' && t.kind !== 'recognition')
}

/** The terms a government would ask for, given how the war stands and what
 *  kind of power it is. */
export function draftTerms(state: WorldState, war: War, forId: string): PeaceTerm[] {
  const { mine, theirs, sign } = sidesOf(war, forId)
  const score = war.warScore * sign
  const foe = theirs.find((id) => state.entities[id]) ?? theirs[0]
  const d = doctrineFor(state.entities[forId])
  const F = state.entities[foe]
  const terms: PeaceTerm[] = []
  const occupied = occupiedIn(state, war).filter((r) => mine.includes(r.controllerId) && theirs.includes(r.countryId))
  const share = heldPopShare(state, [foe], mine)
  if (score > 15) {
    const claims = (d.claims ?? []).includes(foe)
    const wants = claims || d.expansionism >= 0.35
    if (wants && occupied.length) {
      const limit = claims || d.expansionism >= 0.6 ? 1 : 0.35
      let used = 0
      const take: string[] = []
      for (const r of [...occupied].filter((x) => x.countryId === foe).sort((a, b) => a.populationShare - b.populationShare)) {
        if (r.isCapitalRegion && share < 0.85) continue
        if (used + r.populationShare > limit * Math.max(0.1, share)) continue
        used += r.populationShare
        take.push(r.id)
      }
      if (take.length) terms.push({ kind: 'territory', regionIds: take, toId: forId })
    }
    if (F && score > 30) terms.push({ kind: 'reparations', fromId: foe, toId: forId, usd: Math.round((F.economy.gdpUsd * clamp(score, 0, 100) * 0.0006) / 1e7) * 1e7 })
    if (F && score > 50 && war.attackerIds.includes(foe)) terms.push({ kind: 'arms_limit', countryId: foe, spendingPct: round(Math.max(1, F.economy.militarySpendingPctOfGdp * 0.6), 1) })
  }
  terms.push({ kind: 'withdrawal' }, { kind: 'prisoners' }, { kind: 'non_aggression' })
  return terms
}

const ARMS_YEARS = 10
/** Ends the war on these terms: everything in them is carried out here. */
export function applyPeace(state: WorldState, war: War, byId: string, terms: PeaceTerm[], turn: number, headline?: string): Treaty | null {
  const { theirs } = sidesOf(war, byId)
  const other = theirs.find((id) => state.entities[id]) ?? theirs[0]
  if (!state.entities[other]) return null
  war.active = false
  war.endTurn ??= turn
  war.settled = true
  war.offensive = null
  war.phase = 'peace'
  war.phaseLog = [...(war.phaseLog ?? []), { phase: 'peace' as const, turn }].slice(-24)
  for (const a of war.attackerIds) for (const d of war.defenderIds) setRelationStatus(state, a, d, 'hostile')
  const treatyId = applySignTreaty(state, byId, other, 'peace_treaty', turn)
  if (!treatyId) return null
  adjustOpinion(state, byId, other, -8) // signing under duress is not friendship
  const treaty = state.treaties[treatyId]
  treaty.terms = JSON.parse(JSON.stringify(terms))
  const ceded = new Set<string>()
  for (const t of terms) {
    if (t.kind !== 'territory') continue
    const ids = t.regionIds.filter((id) => state.regions[id] && state.regions[id].countryId !== t.toId)
    for (const id of ids) ceded.add(id)
    const back = ids.filter((id) => state.regions[id].originCountryId === t.toId)
    incorporate(state, t.toId, back, 'restoration', turn, treatyId)
    incorporate(state, t.toId, ids.filter((id) => !back.includes(id)), 'cession', turn, treatyId)
  }
  // Everything not ceded goes home when the terms say so.
  if (terms.some((t) => t.kind === 'withdrawal')) for (const r of occupiedIn(state, war)) if (!ceded.has(r.id)) transferRegion(state, r.id, r.countryId, turn)
  for (const t of terms) {
    if (t.kind === 'reparations') treaty.owed = { fromId: t.fromId, toId: t.toId, usd: t.usd, monthlyUsd: Math.ceil(t.usd / 60) }
    if (t.kind === 'recognition' && state.entities[t.entityId]) {
      applyRecognize(state, t.byId, t.entityId)
      for (const r of Object.values(state.regions)) if (r.countryId === t.entityId && r.contestedByIds.includes(t.byId)) {
        r.contestedByIds = r.contestedByIds.filter((x) => x !== t.byId)
        r.disputed = r.controllerId !== r.countryId || r.contestedByIds.length > 0
      }
    }
    if (t.kind === 'arms_limit') { const e = state.entities[t.countryId]; if (e) e.economy.militarySpendingPctOfGdp = Math.min(e.economy.militarySpendingPctOfGdp, t.spendingPct) }
    if (t.kind === 'government') {
      const e = state.entities[t.countryId]
      if (e) {
        e.government.stability = clamp(e.government.stability - 12, 0, 100)
        if (e.government.electionDueTurn != null) e.government.electionDueTurn = turn + 15
        else e.government.coupRisk = clamp(e.government.coupRisk + 25, 0, 100)
      }
    }
    if (t.kind === 'prisoners') for (const id of [...war.attackerIds, ...war.defenderIds]) {
      const e = state.entities[id]
      if (e) e.military.personnelActive += Math.round((war.front?.losses[id]?.personnel ?? 0) * 0.08)
    }
    if (t.kind === 'trade') for (const k of [`SANC-${byId}-${other}`, `SANC-${other}-${byId}`]) delete state.sanctions[k]
    if (t.kind === 'guarantee') { const id = applySignTreaty(state, t.fromId, t.toId, 'guarantee', turn); if (id) state.treaties[id].conditions = ['sovereignty'] }
  }
  settleConduct(state, war, turn)
  // Land an attacker took by force stays a wrong to others, even signed for.
  const taken = [...ceded].filter((id) => war.attackerIds.includes(state.regions[id].countryId) && state.regions[id].acquired?.turn === turn && state.regions[id].originCountryId)
  const winner = taken.length ? state.regions[taken[0]].countryId : null
  if (winner) reactWorld(state, { kind: 'annexation', actorId: winner, targetId: winner === byId ? other : byId, regionIds: taken, size: 0.6 }, turn)
  const A = state.entities[byId].name
  const B = state.entities[other].name
  const text = terms.map((t) => termText(state, t))
  const title = headline ?? `${A} and ${B} Sign a Peace Treaty`
  const body = `${A} and ${B} have ended their war. Under the treaty, ${text.join('; ')}.`
  if (war.storyEventId && state.storyEvents[war.storyEventId]) appendStoryStage(state, war.storyEventId, turn, { headline: title, body, category: 'war', importance: 'critical', locationEntityId: other, consequences: `${text[0][0].toUpperCase()}${text[0].slice(1)}.`, status: 'resolved' })
  else pushNews(state, turn, title, body, [byId, other], { category: 'war', importance: 'critical', historyCategory: 'peace', consequences: text })
  return treaty
}

/** What a war leaves behind in how others see the two sides. */
export function settleConduct(state: WorldState, war: War, turn: number): void {
  if (war.isCivilWar) return
  const att = war.attackerIds[0]
  const def = war.defenderIds[0]
  if (!state.entities[att] || !state.entities[def]) return
  remember(state, def, att, 'war', -18, `Fought a war with us`, turn)
  remember(state, att, def, 'war', -10, `Fought a war with us`, turn)
  // Holding out against an attack is remembered with respect.
  if (heldPopShare(state, [def], [def]) >= 0.85 && war.warScore < 25) {
    changeConduct(state, def, { prestige: 14 })
    const n = state.sim?.nations[def]
    if (n) n.politics.decisionMood = clamp(n.politics.decisionMood + 8, -40, 40)
    changeConduct(state, att, { prestige: -8 })
  } else if (war.warScore >= 40) changeConduct(state, att, { prestige: 5 })
  for (const w of Object.values(state.sim?.obligations ?? [])) if (w.warId === war.id) w.dueTurn = turn
}

/** Two AI governments (or an AI that gives in) settle: the stronger side's
 *  terms, softened until the other can sign. Null: no deal. */
export function settleBetween(state: WorldState, war: War, aId: string, bId: string, turn: number): Treaty | null {
  const { sign } = sidesOf(war, aId)
  const lead = war.warScore * sign >= 0 ? aId : bId
  const other = lead === aId ? bId : aId
  const terms = draftTerms(state, war, lead)
  const view = evaluatePeace(state, war, other, terms)
  const final = view.accept ? terms : view.counter
  if (!final) return null
  // The stronger side must be able to live with the softened terms too.
  if (!view.accept && evaluatePeace(state, war, lead, final).margin < -0.35) return null
  return applyPeace(state, war, lead, final, turn)
}

/** Monthly: reparations are paid, limits on armies hold, old terms lapse. */
export function advancePeaceTreaties(state: WorldState, turn: number): void {
  for (const t of Object.values(state.treaties)) {
    if (!t.active) continue
    if (t.owed && t.owed.usd > 0) {
      const from = state.entities[t.owed.fromId]
      const to = state.entities[t.owed.toId]
      if (!from?.territoryRegionIds.length || !to?.territoryRegionIds.length) { t.owed.usd = 0; continue }
      const pay = Math.min(t.owed.usd, t.owed.monthlyUsd)
      // Paid from the treasury, or borrowed when it is empty.
      const cash = Math.min(pay, Math.max(0, from.economy.treasuryUsd * 0.5))
      from.economy.treasuryUsd -= cash
      from.economy.debtToGdpPct += ((pay - cash) / Math.max(1, from.economy.gdpUsd)) * 100
      to.economy.treasuryUsd += pay
      t.owed.usd -= pay
      if (t.owed.usd <= 0 && t.type === 'peace_treaty') pushNews(state, turn, `${from.name} Completes Its Reparations to ${to.name}`, `${from.name} has paid the last instalment owed to ${to.name} under their peace treaty.`, [from.id, to.id], { category: 'economy', importance: 'minor' })
    }
    for (const x of t.terms ?? []) if (x.kind === 'arms_limit') {
      const e = state.entities[x.countryId]
      if (!e) continue
      if (turn - t.signedTurn > yearsToTicks(ARMS_YEARS)) continue
      if (!e.isPlayerControlled) e.economy.militarySpendingPctOfGdp = Math.min(e.economy.militarySpendingPctOfGdp, x.spendingPct)
      else if (e.economy.militarySpendingPctOfGdp > x.spendingPct + 0.05) {
        t.terms = t.terms!.filter((y) => y !== x)
        const victor = t.memberIds.find((id) => id !== e.id)!
        changeConduct(state, e.id, { credibility: -18, aggression: 6 })
        remember(state, victor, e.id, 'broken_treaty', -20, 'Broke the arms limits of the peace treaty', turn)
        adjustOpinion(state, victor, e.id, -15)
        pushNews(state, turn, `${e.name} Breaks the Arms Limits of Its Peace Treaty`, `${e.name} is spending ${e.economy.militarySpendingPctOfGdp.toFixed(1)}% of GDP on defence, above the ${x.spendingPct}% it agreed with ${state.entities[victor]?.name}. The limit is dead, and so is some of the trust in its signature.`, [e.id, victor], { category: 'military', importance: 'major' })
      }
    }
  }
}

/** Regions under a demilitarisation clause still in force. */
export function demilitarized(state: WorldState, regionId: string): boolean {
  if (state.sim?.ops?.list.some((o) => o.kind === 'dmz' && o.status === 'active' && o.regionIds.includes(regionId))) return true
  return Object.values(state.treaties).some((t) => t.active && t.type === 'peace_treaty' && state.turn - t.signedTurn < 20 * TICKS_PER_YEAR && (t.terms ?? []).some((x) => x.kind === 'demilitarized' && x.regionIds.includes(regionId)))
}
