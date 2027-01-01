import type { DealKind, War, WorldState } from '@/domain/schemas'
import { governmentCamp, RIVALRIES, rivalryOf } from '@/domain/geopolitics'
import { doctrineFor } from '@/igpt/doctrines'
import { isAlive } from '@/igpt/context'
import { TICKS_PER_YEAR } from '../gameDate'
import { getOrCreateRelation, isSanctioning } from '../modules/diplomacy'
import { armyLeft, capitalHeldBy, heldPopShare } from '../modules/front'
import { defenceBudgetUsd, militaryStrength } from '../modules/military'
import { draftTerms, evaluatePeace } from '../modules/peace'
import { registerUpgrade } from './core'
import { ENERGY_GOODS, PRODUCER_SHARES } from './goods'
import { clamp, round } from './ids'
import { importDependence } from './markets'
import { opinionOf } from './negotiation'
import { trustBetween } from './geo/record'
import { areAllied, atWarTogether, conductOf, memoriesOf, memoryNow, nearness, relationLevel, threatOf, treatiesBetween } from './relations'

/**
 * How governments read the world: what a relationship rests on, whether a
 * proposal makes sense between two particular countries at this moment,
 * when a war is worth ending, and the briefing the player's own analysts
 * write from all of it. Nothing here is random: every answer comes from the
 * state of the world, and says why.
 */

const N = (s: WorldState, id: string) => s.entities[id]?.name ?? id
const living = (s: WorldState, id: string) => !!s.entities[id] && isAlive(s.entities[id])
/** Active wars between states (not civil wars) that `id` fights in. */
export const warsOf = (s: WorldState, id: string): War[] => Object.values(s.wars).filter((w) => w.active && !w.isCivilWar && (w.attackerIds.includes(id) || w.defenderIds.includes(id)))
export const enemiesOf = (s: WorldState, id: string): string[] => [...new Set(warsOf(s, id).flatMap((w) => (w.attackerIds.includes(id) ? w.defenderIds : w.attackerIds)))].filter((x) => s.entities[x])
/** On the same side of a war being fought now. */
export const fightingTogether = (s: WorldState, a: string, b: string): boolean => warsOf(s, a).some((w) => (w.attackerIds.includes(a) && w.attackerIds.includes(b)) || (w.defenderIds.includes(a) && w.defenderIds.includes(b)))
const startedWar = (s: WorldState, id: string) => warsOf(s, id).some((w) => w.attackerIds[0] === id)

// ------------------------------------------------------------- disputes
interface PairLand { held: string[]; claimed: string[] }
let landCache: { regions: unknown; turn: number; map: Map<string, PairLand> } | null = null
/** "a|b" -> b's land that a holds, and b's land that a claims. Built once a
 *  turn: the AI asks about many pairs. */
function landIndex(s: WorldState): Map<string, PairLand> {
  if (landCache && landCache.regions === s.regions && landCache.turn === s.turn) return landCache.map
  const map = new Map<string, PairLand>()
  const at = (a: string, b: string) => { const k = `${a}|${b}`; let v = map.get(k); if (!v) map.set(k, (v = { held: [], claimed: [] })); return v }
  for (const r of Object.values(s.regions)) {
    if (r.controllerId && r.controllerId !== r.countryId) at(r.controllerId, r.countryId).held.push(r.id)
    for (const c of r.contestedByIds) if (c !== r.countryId) at(c, r.countryId).claimed.push(r.id)
    if (r.originCountryId && r.originCountryId !== r.countryId && !r.contestedByIds.includes(r.originCountryId)) at(r.originCountryId, r.countryId).claimed.push(r.id)
  }
  landCache = { regions: s.regions, turn: s.turn, map }
  return map
}
export interface LandDispute { serious: boolean; text: string; heldByA: number; heldByB: number }
/** Land one of the two claims from the other, or holds. */
export function landDispute(s: WorldState, a: string, b: string): LandDispute {
  const idx = landIndex(s)
  const ab = idx.get(`${a}|${b}`)
  const ba = idx.get(`${b}|${a}`)
  const claimA = (doctrineFor(s.entities[a]).claims ?? []).includes(b)
  const claimB = (doctrineFor(s.entities[b]).claims ?? []).includes(a)
  const heldByA = ab?.held.length ?? 0
  const heldByB = ba?.held.length ?? 0
  const claimed = (ab?.claimed.length ?? 0) + (ba?.claimed.length ?? 0)
  if (!heldByA && !heldByB && !claimed && !claimA && !claimB) return { serious: false, text: '', heldByA, heldByB }
  const r = s.regions[ab?.held[0] ?? ba?.held[0] ?? ab?.claimed[0] ?? ba?.claimed[0] ?? '']
  const what = r ? r.name : 'disputed territory'
  const text = heldByA || heldByB ? `${what}, which ${N(s, heldByA ? a : b)} occupies` : claimA || claimB ? `${N(s, claimA ? a : b)}'s claim to territory of ${N(s, claimA ? b : a)}` : `the status of ${what}`
  return { serious: true, text, heldByA, heldByB }
}

const isRival = (s: WorldState, a: string, b: string) => !!rivalryOf(a, b) || (doctrineFor(s.entities[a]).rivals ?? []).includes(b) || (doctrineFor(s.entities[b]).rivals ?? []).includes(a)

/** A third country both have real reason to fear: one both are fighting,
 *  or one that threatens both and that both dislike. This is what makes old
 *  rivals cooperate for a while. */
interface TurnCache { turn: number; pairs: Map<string, string | null>; fears: Map<string, { id: string; threat: number }[]> }
const turnCache = new WeakMap<WorldState, TurnCache>()
function cacheOf(s: WorldState): TurnCache {
  let c = turnCache.get(s)
  if (!c || c.turn !== s.turn) turnCache.set(s, (c = { turn: s.turn, pairs: new Map(), fears: new Map() }))
  return c
}
/** Who `a` might see as a common enemy with others: those it fights, its
 *  rivals and the governments it dislikes, with how much each threatens it. */
export function dangersOf(s: WorldState, a: string): { id: string; threat: number }[] {
  const c = cacheOf(s)
  const hit = c.fears.get(a)
  if (hit) return hit
  const ids = new Set([...enemiesOf(s, a), ...(doctrineFor(s.entities[a]).rivals ?? []), ...s.entities[a].relations.filter((r) => r.opinion <= -25).map((r) => r.otherEntityId)])
  const out = [...ids].filter((x) => x !== a && living(s, x)).map((id) => ({ id, threat: threatOf(s, a, id).value })).sort((x, y) => y.threat - x.threat)
  c.fears.set(a, out)
  return out
}
export function commonEnemy(s: WorldState, a: string, b: string): string | null {
  if (!s.entities[a] || !s.entities[b]) return null
  // Asked many times a turn by the AI; the answer holds for the turn.
  const c = cacheOf(s)
  const k = `${a}|${b}`
  if (c.pairs.has(k)) return c.pairs.get(k)!
  let v: string | null = null
  const theirs = enemiesOf(s, b)
  for (const d of dangersOf(s, a)) {
    if (d.id === b) continue
    if (theirs.includes(d.id) && enemiesOf(s, a).includes(d.id)) { v = d.id; break }
    if (d.threat < 45 || opinionOf(s, a, d.id) > -25 || opinionOf(s, b, d.id) > -25 || areAllied(s, b, d.id) || areAllied(s, a, d.id)) continue
    if (threatOf(s, b, d.id).value >= 45) { v = d.id; break }
  }
  c.pairs.set(k, v)
  return v
}

/** Within two years of a new government in either country: old positions
 *  can be revisited. */
export const freshStart = (s: WorldState, a: string, b: string): boolean =>
  [a, b].some((id) => { const t = s.sim?.nations[id]?.bonuses.newGovTurn; return t != null && s.turn - t < 2 * TICKS_PER_YEAR })

// ------------------------------------------------- does a proposal fit?
export type FitKind = 'friendship' | 'trade' | 'alliance' | 'union' | 'technology' | 'base' | 'arms' | 'non_aggression' | 'border' | 'peace' | 'aid'
export const FIT_OF: Record<DealKind, FitKind> = {
  defense_pact: 'alliance', guarantee: 'alliance', military_base: 'base', trade_agreement: 'trade', economic_union: 'union', technology: 'technology', arms_purchase: 'arms', arms_sale: 'arms',
  non_aggression: 'non_aggression', border_settlement: 'border', peace: 'peace', aid: 'aid', un_support: 'friendship', lift_sanctions: 'friendship', recognize_annexation: 'friendship',
}
export interface Fit {
  ok: boolean
  /** Why it does or does not make sense, from `from`'s side. */
  why: string
  /** The shared threat that makes it make sense, if that is the reason. */
  enemy: string | null
}

/**
 * Whether `from` proposing this to `to` is something a real government
 * would do now. Wars, land disputes, hostility and rivalries rule most
 * cooperation out; a common enemy rules some of it back in.
 */
export function diplomaticFit(s: WorldState, from: string, to: string, kind: FitKind): Fit {
  const no = (why: string): Fit => ({ ok: false, why, enemy: null })
  const T = N(s, to)
  if (!s.entities[from] || !s.entities[to]) return no('that country no longer exists')
  const atWar = atWarTogether(s, from, to)
  if (kind === 'peace') return atWar ? { ok: true, why: `we are at war with ${T}`, enemy: null } : no(`we are not at war with ${T}`)
  if (atWar) return no(`we are at war with ${T}; only a ceasefire or peace can be discussed`)
  const op = opinionOf(s, from, to)
  const back = opinionOf(s, to, from)
  const enemy = commonEnemy(s, from, to)
  const E = enemy ? N(s, enemy) : ''
  const together: Fit = { ok: true, why: `we both have to reckon with ${E}`, enemy }
  const dispute = landDispute(s, from, to)
  const rival = isRival(s, from, to)
  const sanctions = isSanctioning(s, from, to) || isSanctioning(s, to, from)
  const busy = enemiesOf(s, from).length > 0 && !fightingTogether(s, from, to) && !areAllied(s, from, to)
  const theyFight = enemiesOf(s, to).length > 0 && !fightingTogether(s, from, to) && !areAllied(s, from, to)
  const fresh = freshStart(s, from, to)
  switch (kind) {
    case 'friendship': {
      // In wartime nobody courts the sworn ally of the country that is attacking it.
      const bound = (x: string, y: string) => areAllied(s, x, y) || !!(s.sim?.orgs.CSTO?.active && s.sim.orgs.CSTO.memberIds.includes(x) && s.sim.orgs.CSTO.memberIds.includes(y))
      if (!enemy && enemiesOf(s, from).some((x) => bound(x, to))) return no(`${T} is allied with a country we are fighting`)
      if (!enemy && enemiesOf(s, to).some((x) => bound(x, from))) return no(`${T} is at war with our ally`)
      if (dispute.serious && !enemy && !fresh) return no(`${dispute.text} stands between us`)
      if (op <= -40 && !enemy && !fresh) return no(`relations with ${T} are ${relationLevel(op).toLowerCase()}, and nothing has changed to justify an opening`)
      if (enemy && op < 10) return together
      return { ok: true, why: fresh && op < 0 ? 'a new government gives both sides a chance to start again' : `better relations with ${T} serve us`, enemy: null }
    }
    case 'trade':
      if (sanctions) return no('sanctions are in force between us')
      if (busy && op < 40 && !enemy) return no('we are at war; this is not the moment for trade talks as if nothing were happening')
      if (theyFight && op < 40 && !enemy) return no(`${T} is at war, and trade with it now would take sides`)
      if (dispute.serious && op < 20) return no(`${dispute.text} stands between us`)
      if (op < 10 && back < 10) return enemy && op >= -30 ? { ...together, why: `trade would bind us together against ${E}` } : no(`there is too little trust between us (${Math.round(op)})`)
      return { ok: true, why: `trade with ${T} would help both economies`, enemy: null }
    case 'alliance':
    case 'base':
      if (dispute.serious) return no(`${dispute.text} stands between us`)
      if (startedWar(s, to)) return no(`${T} is fighting a war of its own choosing`)
      if (rival && !enemy) return no(`${T} is a rival of ours`)
      if (trustBetween(s, from, to) < 35) return no(`our governments do not trust each other enough (${Math.round(trustBetween(s, from, to))} of 100)`)
      if (op >= 40 && back >= 35) return { ok: true, why: `our relations with ${T} are ${relationLevel(op).toLowerCase()}`, enemy: null }
      if (enemy && op >= 10 && back >= 10) return { ...together, why: `we both face ${E}` }
      return no(`an alliance needs strong relations, and ours with ${T} are ${relationLevel(op).toLowerCase()} (${Math.round(op)})`)
    case 'union':
      if (dispute.serious || rival || busy || theyFight) return no(dispute.serious ? `${dispute.text} stands between us` : rival ? `${T} is a rival of ours` : 'there is a war in the way')
      return op >= 50 && back >= 45 ? { ok: true, why: `our economies and governments are close`, enemy: null } : no('a union needs very close relations')
    case 'technology':
      if (sanctions) return no('sanctions are in force between us')
      if (dispute.serious || (rival && !enemy)) return no(dispute.serious ? `${dispute.text} stands between us` : `sensitive technology is not shared with a rival`)
      if (trustBetween(s, from, to) < 35) return no(`our governments do not trust each other enough (${Math.round(trustBetween(s, from, to))} of 100)`)
      if (op >= 25 && back >= 20) return { ok: true, why: `${T} is a partner we trust with research`, enemy: null }
      return enemy && op >= 10 ? { ...together, why: `we both need to keep ahead of ${E}` } : no('there is too little trust for sharing technology')
    case 'arms':
      if (sanctions) return no('sanctions are in force between us')
      if (rival && !enemy) return no(`${T} is a rival of ours`)
      if (op >= 15 && back >= 10) return { ok: true, why: `${T} is a partner we can arm`, enemy: null }
      return enemy && op >= 0 ? { ...together, why: `arms for a country that also faces ${E}` } : no('there is too little trust for an arms deal')
    case 'non_aggression':
      if ((doctrineFor(s.entities[from]).claims ?? []).includes(to)) return no(`we have claims on ${T} we will not give up`)
      if (areAllied(s, from, to)) return no('allies have no need of such a promise')
      if (op <= -60 && !fresh) return no(`relations with ${T} are too hostile for promises to mean anything`)
      if (dispute.serious || rival || threatOf(s, from, to).value >= 30) return { ok: true, why: dispute.serious ? `it would lower the danger of ${dispute.text}` : `it would lower the tension between us`, enemy }
      return op >= 10 ? { ok: true, why: 'it puts our peaceful relations in writing', enemy: null } : no('there is no tension to defuse, and no friendship to confirm')
    case 'border':
      if (!dispute.serious) return no(`there is no territorial dispute with ${T}`)
      return op > -50 || fresh ? { ok: true, why: `${dispute.text} could be settled`, enemy } : no('relations are too hostile to settle borders now')
    case 'aid':
      if (op < 10 && !enemy) return no(`we have little reason to help ${T}`)
      return { ok: true, why: enemy ? `${T} also faces ${E}` : `${T} is a friend in need`, enemy }
  }
}

// --------------------------------------------- what relations rest on
export interface Factor {
  /** Opinion points, roughly; positive helps. */
  value: number
  kind: 'rivalry' | 'dispute' | 'war' | 'ideology' | 'economy' | 'alliance' | 'incident' | 'sanctions' | 'talks' | 'interest' | 'government'
  text: string
}
const KIND_OF: Record<string, Factor['kind']> = { invasion: 'war', annexation: 'war', war: 'war', broken_treaty: 'incident', broken_promise: 'incident', threat: 'incident', dispute: 'incident', interference: 'incident', buildup: 'incident', sanctions: 'sanctions', aid: 'economy', trade: 'economy', promise: 'talks', treaty: 'talks', support: 'alliance' }

/** Everything that shapes what `a` thinks of `b`, strongest first. */
export function relationFactors(s: WorldState, a: string, b: string): Factor[] {
  const out: Factor[] = []
  const A = s.entities[a]
  const B = s.entities[b]
  if (!A || !B) return out
  const r = rivalryOf(a, b)
  if (r) out.push({ value: r.rest, kind: 'rivalry', text: `Long-standing rivalry: ${r.causes.join('; ')}` })
  else {
    const ca = governmentCamp(A.government.type)
    const cb = governmentCamp(B.government.type)
    if (ca && cb) out.push({ value: ca === cb ? 15 : -15, kind: 'ideology', text: ca === cb ? `Similar political systems (${ca === 'open' ? 'both democracies' : 'both authoritarian'})` : 'Opposed political systems' })
  }
  const dA = doctrineFor(A)
  const dB = doctrineFor(B)
  if (!r && (dA.rivals ?? []).includes(b)) out.push({ value: -16, kind: 'rivalry', text: `${A.name} sees ${B.name} as a rival` })
  else if (!r && (dB.rivals ?? []).includes(a)) out.push({ value: -6, kind: 'rivalry', text: `${B.name} sees ${A.name} as a rival` })
  const dispute = landDispute(s, a, b)
  if (dispute.serious) out.push({ value: -12 - (dispute.heldByB ? 10 : 0), kind: 'dispute', text: `Territorial dispute: ${dispute.text}` })
  if ((dA.protects ?? []).includes(b)) out.push({ value: 18, kind: 'alliance', text: `${A.name} sees itself as ${B.name}'s protector` })
  for (const t of treatiesBetween(s, a, b)) {
    const v = { defense_pact: 25, economic_union: 14, guarantee: 14, technology: 6, military_base: 6, trade_agreement: 4, non_aggression: 2, peace_treaty: 0 }[t.type as string]
    if (v != null) out.push({ value: v, kind: t.type === 'trade_agreement' || t.type === 'economic_union' ? 'economy' : 'alliance', text: t.type === 'peace_treaty' ? 'A peace treaty ended a war between them' : `They have a ${t.type.replace(/_/g, ' ')}` })
  }
  for (const o of Object.values(s.sim?.orgs ?? {})) if (o.active && o.memberIds.includes(a) && o.memberIds.includes(b) && (o.kind === 'economic_union' || o.kind === 'defense')) out.push({ value: o.kind === 'defense' ? 12 : 16, kind: o.kind === 'defense' ? 'alliance' : 'economy', text: `Both belong to ${o.abbrev ?? o.name}` })
  if (atWarTogether(s, a, b)) out.push({ value: -40, kind: 'war', text: 'They are at war' })
  else if (fightingTogether(s, a, b)) out.push({ value: 15, kind: 'interest', text: 'They are fighting on the same side' })
  for (const m of memoriesOf(s, a, b).slice(0, 6)) out.push({ value: round(memoryNow(m, s.turn), 0), kind: KIND_OF[m.kind] ?? 'incident', text: m.text })
  if (isSanctioning(s, a, b)) out.push({ value: -10, kind: 'sanctions', text: `${A.name} sanctions ${B.name}` })
  if (isSanctioning(s, b, a)) out.push({ value: -12, kind: 'sanctions', text: `${B.name} sanctions ${A.name}` })
  const recent = (s.sim?.proposals ?? []).filter((p) => ((p.fromId === a && p.toId === b) || (p.fromId === b && p.toId === a)) && s.turn - p.turn < TICKS_PER_YEAR)
  const yes = recent.filter((p) => p.outcome === 'accepted').length
  const refused = recent.length - yes
  if (yes) out.push({ value: yes * 3, kind: 'talks', text: `${yes} agreement${yes > 1 ? 's' : ''} reached in the past year` })
  if (refused) out.push({ value: -refused * 2, kind: 'talks', text: `${refused} proposal${refused > 1 ? 's' : ''} refused or countered in the past year` })
  const enemy = commonEnemy(s, a, b)
  if (enemy) out.push({ value: 10, kind: 'interest', text: `A common threat: ${N(s, enemy)}` })
  const c = conductOf(s, b)
  if (c.credibility < 55) out.push({ value: -Math.round((65 - c.credibility) / 3), kind: 'incident', text: `${B.name} has broken agreements before` })
  if (freshStart(s, a, b)) out.push({ value: 0, kind: 'government', text: 'A new government in one of them allows old positions to be revisited' })
  return out.filter((f) => f.value !== 0 || f.kind === 'government').sort((x, y) => Math.abs(y.value) - Math.abs(x.value))
}

// ----------------------------------------------------------- ending wars
export interface PeaceOutlook {
  /** Whether this government should seek an end to the war now. */
  seek: boolean
  /** How strongly, 0..1. */
  want: number
  reasons: string[]
}
/**
 * Whether `id` should look for peace in `war`, judged as a government would:
 * the battlefield, its army, its economy, its own voters, the pressure of
 * other countries, and whether it expects to gain more by fighting on.
 */
export function peaceOutlook(s: WorldState, war: War, id: string): PeaceOutlook {
  const attacker = war.attackerIds.includes(id)
  const mine = attacker ? war.attackerIds : war.defenderIds
  const theirs = attacker ? war.defenderIds : war.attackerIds
  const foe = theirs.find((x) => s.entities[x])
  const e = s.entities[id]
  if (!foe || !e) return { seek: false, want: 0, reasons: [] }
  const score = attacker ? war.warScore : -war.warScore
  const years = (s.turn - war.startTurn) / TICKS_PER_YEAR
  const weary = war.front?.weariness[id] ?? 0
  const reasons: string[] = []
  let want = 0
  const push = (v: number, why: string) => { want += v; if (v > 0.04) reasons.push(why) }
  // The battlefield.
  if (score <= -30) push(0.35 + Math.abs(score) / 250, `the war is going badly (score ${Math.round(score)})`)
  else if (score < 15 && years > 1.5) push(0.18, 'the fighting has reached a stalemate')
  if (war.front && armyLeft(s, war, mine) < 0.5) push(0.2, 'its army is badly weakened')
  const held = heldPopShare(s, [id], theirs)
  if (held > 0.15) push(held * 0.5, `${Math.round(held * 100)}% of its people are under occupation`)
  if (capitalHeldBy(s, id, theirs)) push(0.3, 'its capital has fallen')
  // Home.
  if (weary > 40) push((weary - 40) / 120, 'its people are tired of the war')
  const approval = s.sim?.nations[id]?.politics.approval ?? 50
  if (approval < 35) push((35 - approval) / 100, 'the government is losing support at home')
  if (e.economy.growthRatePct < -2) push(Math.min(0.2, -e.economy.growthRatePct / 25), 'the economy is shrinking')
  if (e.economy.debtToGdpPct > 120) push(0.06, 'debt is piling up')
  // The world.
  const against = Object.values(s.sanctions).filter((x) => x.targetId === id).length
  if (against >= 3) push(Math.min(0.15, against * 0.025), `${against} countries have sanctions on it`)
  // Fighting on.
  const d = doctrineFor(e)
  if (score >= 15) {
    const collapsing = war.front ? armyLeft(s, war, theirs) < 0.45 : score > 60
    if (collapsing && (d.expansionism >= 0.3 || (d.claims ?? []).includes(foe))) { want -= 0.4; reasons.push(`it expects to gain more: ${N(s, foe)}'s army is collapsing`) }
    else want -= 0.1 + score / 400
  }
  if (rivalryOf(id, foe)) want -= 0.08 // old enemies need more to make peace
  want -= d.aggression * 0.1
  // Peace takes two: what the other side would sign.
  let seek = want >= 0.25
  if (seek) {
    const terms = draftTerms(s, war, score >= 0 ? id : foe)
    const judge = score >= 0 ? foe : id
    const v = evaluatePeace(s, war, judge, terms)
    if (score >= 15) {
      // The winner proposes only terms that reflect its advantage, and only
      // when the other side would actually sign them.
      seek = v.accept || (v.counter != null && evaluatePeace(s, war, id, v.counter).margin > -0.1)
      if (seek) reasons.unshift(`${N(s, foe)} would accept terms that reflect its advantage`)
    } else if (score <= -15) {
      // The loser has to be able to bear the winner's terms.
      seek = v.margin > -0.25 || want >= 0.7
    }
  }
  return { seek, want: round(clamp(want, 0, 1.2), 2), reasons }
}

// ---------------------------------------------------- government change
/** A new government (an election lost, a coup, a revolution) takes over
 *  relations, but not every grudge of the old one: feelings that came from
 *  events, not from rivalries, ease a little, and positions can be revisited. */
export function newGovernment(s: WorldState, id: string, turn: number): void {
  const n = s.sim?.nations[id]
  const e = s.entities[id]
  if (!n || !e) return
  n.bonuses.newGovTurn = turn
  for (const r of e.relations) {
    if (r.status === 'war' || rivalryOf(id, r.otherEntityId) || r.opinion > -25) continue
    const ease = Math.min(8, -r.opinion * 0.12)
    r.opinion = round(r.opinion + ease, 1)
    const back = s.entities[r.otherEntityId]?.relations.find((x) => x.otherEntityId === id)
    if (back && back.status !== 'war') back.opinion = round(back.opinion + ease * 0.6, 1)
  }
}

// ---------------------------------------------------- watching opinion
const WATCH_KEPT = 13
/** Monthly: what everyone thinks of the player, to see who is turning. */
export function recordRelationWatch(s: WorldState, turn: number): void {
  const me = s.playerEntityId
  if (!s.sim || !s.entities[me]) return
  const op: Record<string, number> = {}
  for (const e of Object.values(s.entities)) {
    if (e.id === me || !isAlive(e)) continue
    const v = e.relations.find((r) => r.otherEntityId === me)?.opinion
    if (v != null && Math.abs(v) >= 1) op[e.id] = Math.round(v)
  }
  const list = (s.sim.relWatch ??= [])
  if (list.length && list[list.length - 1].turn === turn) list.pop()
  list.push({ turn, op })
  if (list.length > WATCH_KEPT) list.splice(0, list.length - WATCH_KEPT)
}
/** How much `id`'s opinion of the player changed over about `months`. */
export function opinionTrend(s: WorldState, id: string, months = 3): number | null {
  const list = s.sim?.relWatch ?? []
  if (list.length < 2) return null
  const then = list[Math.max(0, list.length - 1 - months)]
  return Math.round(opinionOf(s, id, s.playerEntityId) - (then.op[id] ?? 0))
}

// ------------------------------------------------------------- briefing
export type BriefLevel = 'critical' | 'high' | 'moderate' | 'low'
export interface BriefItem {
  id: string
  title: string
  /** The evidence, in plain words: every item says why. */
  why: string[]
  level: BriefLevel
  /** Countries it is about. */
  ids: string[]
  /** An order the player can give about it, in plain language. */
  order?: string
}
export interface Briefing {
  threats: BriefItem[]
  turning: BriefItem[]
  allies: BriefItem[]
  opportunities: BriefItem[]
  instability: BriefItem[]
  escalation: BriefItem[]
  economy: BriefItem[]
  actions: BriefItem[]
}
const lvl = (v: number): BriefLevel => (v >= 75 ? 'critical' : v >= 55 ? 'high' : v >= 35 ? 'moderate' : 'low')

/** What the player's analysts report, from the state of the world. */
export function geoBriefing(s: WorldState, me = s.playerEntityId): Briefing {
  const out: Briefing = { threats: [], turning: [], allies: [], opportunities: [], instability: [], escalation: [], economy: [], actions: [] }
  const P = s.entities[me]
  if (!P || !isAlive(P)) return out
  const others = Object.values(s.entities).filter((e) => e.id !== me && isAlive(e))
  const near = (id: string) => nearness(P, s.entities[id])
  const myWars = warsOf(s, me)
  const myEnemies = enemiesOf(s, me)
  const allies = others.filter((e) => areAllied(s, me, e.id))

  // Threats.
  const threats = others.map((e) => ({ e, t: threatOf(s, me, e.id) })).filter((x) => x.t.value >= 30).sort((a, b) => b.t.value - a.t.value).slice(0, 6)
  for (const { e, t } of threats) out.threats.push({ id: `threat-${e.id}`, title: `${e.name}: ${t.value >= 80 ? 'severe' : t.value >= 60 ? 'high' : 'moderate'} threat (${t.value}/100)`, why: t.why.slice(0, 4), level: lvl(t.value), ids: [e.id] })

  // Who is turning against us (or towards us).
  if ((s.sim?.relWatch?.length ?? 0) >= 2) {
    const moves = others.map((e) => ({ e, d: opinionTrend(s, e.id, 3) ?? 0, op: opinionOf(s, e.id, me) })).filter((x) => Math.abs(x.d) >= 6)
    for (const x of moves.filter((m) => m.d < 0).sort((a, b) => a.d - b.d).slice(0, 5)) {
      const why = [`its view of us fell by ${-x.d} points in about three months, to ${x.op} (${relationLevel(x.op).toLowerCase()})`]
      const m = memoriesOf(s, x.e.id, me).find((y) => y.weight < 0)
      if (m) why.push(`it remembers: ${m.text.charAt(0).toLowerCase()}${m.text.slice(1)}`)
      if (near(x.e.id) >= 1) why.push('it is a neighbour')
      out.turning.push({ id: `turn-${x.e.id}`, title: `${x.e.name} is growing hostile`, why, level: x.op <= -40 ? 'high' : 'moderate', ids: [x.e.id] })
    }
    for (const x of moves.filter((m) => m.d > 0).sort((a, b) => b.d - a.d).slice(0, 2)) out.turning.push({ id: `warm-${x.e.id}`, title: `${x.e.name} is warming to us`, why: [`its view of us rose by ${x.d} points in about three months, to ${x.op}`], level: 'low', ids: [x.e.id] })
  }

  // Potential allies.
  const fear = threats[0]?.e.id ?? null
  for (const e of others) {
    if (areAllied(s, me, e.id) || myEnemies.includes(e.id)) continue
    const fit = diplomaticFit(s, me, e.id, 'alliance')
    if (!fit.ok) continue
    const back = opinionOf(s, e.id, me)
    const why = [fit.why.charAt(0).toUpperCase() + fit.why.slice(1), `its view of us: ${back} (${relationLevel(back).toLowerCase()})`]
    if (fear && threatOf(s, e.id, fear).value >= 35) why.push(`it also worries about ${N(s, fear)}`)
    if (militaryStrength(e) > militaryStrength(P)) why.push('its forces are stronger than ours')
    out.allies.push({ id: `ally-${e.id}`, title: `${e.name} could be an ally`, why, level: fit.enemy ? 'high' : 'moderate', ids: [e.id], order: `propose a defence pact to ${e.name}` })
  }
  out.allies = out.allies.sort((a, b) => (a.level === 'high' ? -1 : 0) - (b.level === 'high' ? -1 : 0) || militaryStrength(s.entities[b.ids[0]]) - militaryStrength(s.entities[a.ids[0]])).slice(0, 4)

  // Diplomatic opportunities.
  const opp: (BriefItem & { w: number })[] = []
  for (const e of others) {
    const op = opinionOf(s, me, e.id)
    const back = opinionOf(s, e.id, me)
    const trading = treatiesBetween(s, me, e.id).some((t) => t.type === 'trade_agreement' || t.type === 'economic_union')
    if (!trading && back >= 15 && e.economy.gdpUsd > 1e11) {
      const fit = diplomaticFit(s, me, e.id, 'trade')
      if (fit.ok) opp.push({ id: `trade-${e.id}`, title: `A trade agreement with ${e.name}`, why: [`its view of us is ${back} (${relationLevel(back).toLowerCase()})`, `its economy is worth $${Math.round(e.economy.gdpUsd / 1e9).toLocaleString('en-US')} billion`, fit.why], level: 'moderate', ids: [e.id], order: `propose a trade agreement to ${e.name}`, w: back + Math.log10(e.economy.gdpUsd / 1e11) * 20 })
    }
    if (isSanctioning(s, me, e.id) && op > -15) opp.push({ id: `lift-${e.id}`, title: `Lift our sanctions on ${e.name}`, why: [`relations have recovered to ${Math.round(op)}`, 'sanctions also cost our own exporters'], level: 'low', ids: [e.id], order: `lift sanctions on ${e.name}`, w: 20 })
    const d = landDispute(s, me, e.id)
    if (d.serious && back > -40 && !atWarTogether(s, me, e.id)) opp.push({ id: `border-${e.id}`, title: `Settle the dispute with ${e.name}`, why: [`the dispute: ${d.text}`, `relations (${back}) are not so bad that talks are hopeless`, 'a settled border removes a cause of war'], level: 'moderate', ids: [e.id], order: `propose a border settlement to ${e.name}`, w: 30 })
    if (back <= -25 && back > -60 && near(e.id) >= 1 && !atWarTogether(s, me, e.id) && diplomaticFit(s, me, e.id, 'non_aggression').ok) opp.push({ id: `nap-${e.id}`, title: `A non-aggression pact with ${e.name}`, why: [`a tense neighbour (${back})`, 'a written promise lowers the risk of war on our border'], level: 'moderate', ids: [e.id], order: `propose a non-aggression pact to ${e.name}`, w: 25 - back / 2 })
  }
  for (const w of myWars) {
    const o = peaceOutlook(s, w, me)
    const foe = (w.attackerIds.includes(me) ? w.defenderIds : w.attackerIds)[0]
    if (o.seek) opp.push({ id: `peace-${w.id}`, title: `Peace with ${N(s, foe)}`, why: o.reasons.slice(0, 4), level: 'high', ids: [foe], order: `propose peace to ${N(s, foe)}`, w: 100 })
  }
  out.opportunities = opp.sort((a, b) => b.w - a.w).slice(0, 6).map((x) => ({ id: x.id, title: x.title, why: x.why, level: x.level, ids: x.ids, order: x.order }))

  // Regional instability.
  for (const w of Object.values(s.wars)) {
    if (!w.active) continue
    const ids = [...w.attackerIds, ...w.defenderIds].filter((x) => s.entities[x])
    if (ids.includes(me) || !ids.some((x) => near(x) >= 1)) continue
    out.instability.push({ id: `war-${w.id}`, title: w.isCivilWar ? `Civil war in ${N(s, w.defenderIds[0])}` : `War between ${N(s, w.attackerIds[0])} and ${N(s, w.defenderIds[0])}`, why: [`in our region`, `it has lasted ${Math.max(1, Math.round((s.turn - w.startTurn) / 10))} months`, ...(ids.some((x) => areAllied(s, me, x)) ? ['an ally of ours is involved'] : [])], level: 'high', ids })
  }
  for (const c of Object.values(s.sim?.crises ?? {})) {
    if (c.status !== 'active' || !c.partyIds.some((x) => s.entities[x] && near(x) >= 0.75) || c.partyIds.includes(me)) continue
    out.instability.push({ id: `crisis-${c.id}`, title: c.title, why: [`escalation ${Math.round(c.escalation)}/100`, ...c.causes.slice(0, 2)], level: lvl(c.escalation), ids: c.partyIds })
  }
  for (const e of others) {
    if (near(e.id) < 1) continue
    if (e.population.unrest >= 65 || e.government.stability <= 25) out.instability.push({ id: `unrest-${e.id}`, title: `${e.name} is unstable`, why: [e.population.unrest >= 65 ? `unrest at ${Math.round(e.population.unrest)}/100` : `government stability at ${Math.round(e.government.stability)}/100`, 'trouble next door can spill over: refugees, armed groups, broken trade'], level: 'moderate', ids: [e.id] })
  }
  out.instability = out.instability.slice(0, 6)

  // Military escalation.
  for (const c of Object.values(s.sim?.crises ?? {})) {
    if (c.status !== 'active' || !c.partyIds.includes(me)) continue
    const other = c.partyIds.find((x) => x !== me)
    out.escalation.push({ id: `mycrisis-${c.id}`, title: c.title, why: [`escalation ${Math.round(c.escalation)}/100${c.escalation > c.peakEscalation - 1 ? ' and rising' : ''}`, ...c.causes.slice(0, 2)], level: lvl(c.escalation), ids: other ? [other] : [] })
  }
  for (const e of others) {
    if (near(e.id) < 0.75 || areAllied(s, me, e.id)) continue
    const op = opinionOf(s, e.id, me)
    if (op > 10) continue
    const why: string[] = []
    if (e.military.mobilizationLevel >= 40) why.push(`its forces are mobilised (${Math.round(e.military.mobilizationLevel)}% readiness)`)
    const c = conductOf(s, e.id)
    const growth = c.usualSpendUsd > 0 ? defenceBudgetUsd(e) / c.usualSpendUsd - 1 : 0
    if (growth >= 0.25) why.push(`its defence budget is up ${Math.round(growth * 100)}%`)
    if (c.aggression >= 25) why.push('it has used force recently')
    if (!why.length) continue
    why.push(`its view of us: ${op} (${relationLevel(op).toLowerCase()})`)
    out.escalation.push({ id: `mob-${e.id}`, title: `${e.name} is arming`, why, level: why.length >= 3 ? 'high' : 'moderate', ids: [e.id] })
  }
  out.escalation = out.escalation.slice(0, 6)

  // Economic risks.
  const n = s.sim?.nations[me]
  if (n) {
    const dep = importDependence(n, ENERGY_GOODS)
    if (dep >= 0.3) {
      const risky = [...new Set(['oil', 'gas'].flatMap((g) => Object.entries(PRODUCER_SHARES[g as 'oil'] ?? {}).filter(([, v]) => v >= 0.04).map(([id]) => id)))].filter((id) => s.entities[id] && id !== me && (opinionOf(s, me, id) <= -30 || warsOf(s, id).length > 0 || isSanctioning(s, me, id)))
      const cut = (s.sim?.disruptions ?? []).filter((d) => d.untilTurn > s.turn && d.goods.some((g) => ENERGY_GOODS.includes(g)))
      const why = [`we import ${Math.round(dep * 100)}% of the energy we use`]
      if (risky.length) why.push(`major producers are hostile, at war or under our sanctions: ${risky.slice(0, 4).map((x) => N(s, x)).join(', ')}`)
      if (cut.length) why.push(`energy supplies are disrupted now: ${cut[0].cause}`)
      out.economy.push({ id: 'energy', title: 'Dependence on imported energy', why, level: dep >= 0.6 && (risky.length || cut.length) ? 'high' : 'moderate', ids: risky.slice(0, 4) })
    }
  }
  const against = Object.values(s.sanctions).filter((x) => x.targetId === me && s.entities[x.actorId])
  if (against.length) out.economy.push({ id: 'sanctioned', title: `${against.length} countr${against.length > 1 ? 'ies have' : 'y has'} sanctions on us`, why: [against.slice(0, 5).map((x) => N(s, x.actorId)).join(', '), 'sanctions cut trade and investment'], level: against.length >= 5 ? 'high' : 'moderate', ids: against.map((x) => x.actorId) })
  const ec = P.economy
  if (ec.debtToGdpPct >= 100) out.economy.push({ id: 'debt', title: `Public debt at ${Math.round(ec.debtToGdpPct)}% of GDP`, why: ['lenders demand more as debt grows', ...(myWars.length ? ['the war adds to it every month'] : [])], level: ec.debtToGdpPct >= 140 ? 'high' : 'moderate', ids: [] })
  if (ec.inflationPct >= 8) out.economy.push({ id: 'inflation', title: `Inflation at ${ec.inflationPct.toFixed(1)}%`, why: ['rising prices erode support for the government'], level: ec.inflationPct >= 15 ? 'high' : 'moderate', ids: [] })

  // Recommended actions, each with its reasons.
  const act = (x: BriefItem) => { if (!out.actions.some((y) => y.id === x.id)) out.actions.push(x) }
  const hostileNear = others.filter((e) => near(e.id) >= 1 && !areAllied(s, me, e.id) && (opinionOf(s, e.id, me) <= -40 || (opinionTrend(s, e.id, 3) ?? 0) <= -10) && threatOf(s, me, e.id).value >= 35)
  if (hostileNear.length) act({ id: 'border', title: 'Strengthen border defences', why: [`${hostileNear.map((e) => e.name).slice(0, 3).join(', ')} ${hostileNear.length > 1 ? 'are' : 'is'} hostile next door`, ...threatOf(s, me, hostileNear[0].id).why.slice(0, 2)], level: 'high', ids: hostileNear.map((e) => e.id), order: 'raise military readiness to 40%' })
  const ally = allies.sort((a, b) => militaryStrength(b) - militaryStrength(a))[0]
  if (ally && threats[0] && threats[0].t.value >= 45 && !treatiesBetween(s, me, ally.id).some((t) => t.type === 'technology' || t.type === 'military_base')) act({ id: 'coop', title: `Deepen military cooperation with ${ally.name}`, why: [`${ally.name} is already an ally`, `${threats[0].e.name} is a ${threatOf(s, me, threats[0].e.id).value >= 60 ? 'high' : 'growing'} threat`, 'joint planning and shared technology make the alliance count'], level: 'high', ids: [ally.id], order: `propose a technology partnership to ${ally.name}` })
  const tension = out.escalation.length + out.instability.filter((x) => x.level !== 'low').length
  if ((tension >= 2 || (threats[0]?.t.value ?? 0) >= 55) && ec.militarySpendingPctOfGdp < 3 && !myWars.length) act({ id: 'production', title: 'Increase military production', why: [`regional tension is rising (${tension} warning${tension === 1 ? '' : 's'})`, `defence spending is only ${ec.militarySpendingPctOfGdp.toFixed(1)}% of GDP`], level: 'moderate', ids: [], order: `raise military spending to ${Math.min(4, Math.round((ec.militarySpendingPctOfGdp + 0.8) * 10) / 10)}% of GDP` })
  if (out.economy.some((x) => x.id === 'energy' && x.level === 'high')) act({ id: 'energy', title: 'Diversify energy imports', why: out.economy.find((x) => x.id === 'energy')!.why, level: 'high', ids: [], order: 'stockpile oil' })
  if (myWars.length) {
    const other = others.find((e) => !myEnemies.includes(e.id) && near(e.id) >= 1 && (opinionOf(s, e.id, me) <= -35 || threatOf(s, me, e.id).value >= 50))
    if (other) act({ id: 'front', title: `Avoid a second front with ${other.name}`, why: [`we are already at war with ${myEnemies.slice(0, 2).map((x) => N(s, x)).join(' and ')}`, `${other.name} is hostile (${opinionOf(s, other.id, me)}) and next door`, 'two wars at once split our forces'], level: 'high', ids: [other.id], order: diplomaticFit(s, me, other.id, 'non_aggression').ok ? `propose a non-aggression pact to ${other.name}` : undefined })
  }
  const friends = others.filter((e) => opinionOf(s, e.id, me) >= 10).length
  if (friends < 12) {
    const neutral = others.filter((e) => Math.abs(opinionOf(s, e.id, me)) < 10 && e.economy.gdpUsd > 2e11 && diplomaticFit(s, me, e.id, 'friendship').ok).sort((a, b) => b.economy.gdpUsd - a.economy.gdpUsd)[0]
    if (neutral) act({ id: 'isolation', title: 'Avoid diplomatic isolation', why: [`only ${friends} countries think well of us`, `${neutral.name} is neutral towards us and has a large economy`], level: friends < 6 ? 'high' : 'moderate', ids: [neutral.id], order: `improve relations with ${neutral.name}` })
  }
  const trade = out.opportunities.find((x) => x.id.startsWith('trade-'))
  if (trade) act({ ...trade, id: 'trade', title: `Strategic trade partnership: ${trade.title.replace(/^A trade agreement with /, '')}` })
  const mob = out.escalation.find((x) => x.id.startsWith('mob-') && x.why.some((w) => w.includes('mobilised')))
  if (mob && P.military.mobilizationLevel < 35) act({ id: 'readiness', title: 'Raise military readiness', why: [mob.title, ...mob.why.slice(0, 2), `our own readiness is ${Math.round(P.military.mobilizationLevel)}%`], level: 'high', ids: mob.ids, order: 'raise military readiness to 40%' })
  const peace = out.opportunities.find((x) => x.id.startsWith('peace-'))
  if (peace) act({ ...peace, id: 'peace' })
  const rank: Record<BriefLevel, number> = { critical: 0, high: 1, moderate: 2, low: 3 }
  out.actions.sort((a, b) => rank[a.level] - rank[b.level])
  return out
}

// -------------------------------------------------------------- seeding
/** Rivals and disputing neighbours start where their relations rest, not at
 *  a blank zero: Turkey and Iraq are not friends by default. A relation that
 *  was warmer keeps a quarter of that warmth. */
registerUpgrade(29, (state) => {
  for (const r of RIVALRIES) {
    const A = state.entities[r.a]
    const B = state.entities[r.b]
    if (!A || !B) continue
    for (const [x, y] of [[A, B], [B, A]] as const) {
      const had = x.relations.some((q) => q.otherEntityId === y.id)
      const rel = getOrCreateRelation(x, y.id)
      if (rel.status === 'war') continue
      const target = clamp(r.rest + (state.sim?.grudges?.[`${x.id}|${y.id}`] ?? 0), -100, 100)
      if (!had) rel.opinion = target
      else if (rel.opinion > target) rel.opinion = round(target + (rel.opinion - target) * 0.25, 1)
      if (rel.status === 'friendly' && rel.opinion < 15) rel.status = 'neutral'
      if (rel.status === 'neutral' && rel.opinion < -50) rel.status = 'hostile'
    }
  }
})
