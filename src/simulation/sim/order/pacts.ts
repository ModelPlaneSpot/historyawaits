import type { Demand, SecretPact, Ultimatum, WorldState } from '@/domain/schemas'
import { doctrineFor } from '@/igpt/doctrines'
import { adjustOpinion, applyLiftSanction, applySanction, isSanctioning } from '../../modules/diplomacy'
import { forcesOf } from '../../modules/military'
import { usdText } from '../civicOrders'
import { clamp, nextSimId, round } from '../ids'
import { opinionOf } from '../negotiation'
import { areAllied, atWarTogether, changeConduct, endTreaty, remember, threatOf, treatiesBetween } from '../relations'
import { heat, heatBetween, rivalriesOf } from './blocs'
import { living, nameOf, op, orderOf, powerOf, tell, unit, type Round } from './base'

// ---------------------------------------------------------- secret pacts
export const PACT: Record<SecretPact['kind'], { name: string; does: string }> = {
  defence: { name: 'secret defence pact', does: 'Each is far more likely to come to the other\'s aid if attacked.' },
  intelligence: { name: 'secret intelligence agreement', does: 'Their agencies share what they know about third countries.' },
  arms: { name: 'secret arms agreement', does: 'Weapons and spare parts flow whatever is said in public.' },
}
export const pactBetween = (state: WorldState, a: string, b: string, kind?: SecretPact['kind']): SecretPact | undefined => state.sim?.order?.secrets.find((s) => (!kind || s.kind === kind) && ((s.aId === a && s.bId === b) || (s.aId === b && s.bId === a)))
export const secretAllies = (state: WorldState, id: string): string[] => (state.sim?.order?.secrets ?? []).filter((s) => s.kind === 'defence' && (s.aId === id || s.bId === id)).map((s) => (s.aId === id ? s.bId : s.aId))
/** Pacts the government knows of: its own, the exposed, the discovered. */
export const knownPacts = (state: WorldState, id: string): SecretPact[] => (state.sim?.order?.secrets ?? []).filter((s) => s.aId === id || s.bId === id || s.exposedTurn != null || s.knownTo.includes(id))
export function signSecret(state: WorldState, a: string, b: string, kind: SecretPact['kind'], turn: number): SecretPact {
  const p: SecretPact = { id: nextSimId(state, 'SEC'), aId: a, bId: b, kind, turn, knownTo: [], exposedTurn: null }
  const o = orderOf(state)
  o.secrets.push(p)
  if (o.secrets.length > 60) o.secrets.splice(0, o.secrets.length - 60)
  return p
}
/** Whether a government would agree behind closed doors. */
export function secretStance(state: WorldState, id: string, by: string, kind: SecretPact['kind']): { ok: boolean; why: string } {
  const o = opinionOf(state, id, by)
  if (atWarTogether(state, id, by)) return { ok: false, why: 'we are at war' }
  if (areAllied(state, id, by) && kind === 'defence') return { ok: false, why: 'we already have an open alliance' }
  const foe = rivalriesOf(state, id).map((x) => (x.a === id ? x.b : x.a)).find((f) => heatBetween(state, by, f) > 20 || opinionOf(state, by, f) < -30)
  const need = (kind === 'defence' ? 42 : kind === 'arms' ? 24 : 18) - (foe ? 18 : 0) - (powerOf(state, id)?.ties[by] ?? 30) * 0.15 + 5
  return o >= need ? { ok: true, why: foe ? `we both have reason to watch ${nameOf(state, foe)}` : 'we trust you' } : { ok: false, why: o < 0 ? 'we do not trust you enough' : 'our friendship does not go that far yet' }
}
/** Everybody learns of it. */
export function expose(state: WorldState, p: SecretPact, turn: number, by: string | null): void {
  p.exposedTurn = turn
  const A = nameOf(state, p.aId)
  const B = nameOf(state, p.bId)
  const angry = new Set<string>()
  for (const [x, y] of [[p.aId, p.bId], [p.bId, p.aId]]) for (const z of rivalriesOf(state, x)) { const f = z.a === x ? z.b : z.a; if (f !== y) angry.add(f) }
  const blocs = [p.aId, p.bId].map((x) => powerOf(state, x)?.bloc).filter((x): x is string => !!x && x !== p.aId && x !== p.bId)
  for (const f of [...angry, ...blocs]) for (const x of [p.aId, p.bId]) if (f !== x) { adjustOpinion(state, f, x, -8); remember(state, f, x, 'dispute', -8, `Kept a ${PACT[p.kind].name} with ${nameOf(state, x === p.aId ? p.bId : p.aId)} from us`, turn) }
  for (const x of [p.aId, p.bId]) changeConduct(state, x, { credibility: -6 })
  tell(state, turn, `Secret Agreement Between ${A} and ${B} Comes to Light`, `${by ? `${nameOf(state, by)} has published documents that prove` : 'Leaked documents prove'} that ${A} and ${B} have had a ${PACT[p.kind].name} since ${2027 + Math.floor((p.turn * 3) / 365.25)}. ${angry.size ? `${nameOf(state, [...angry][0])} demands an explanation.` : 'Other governments are asking what else is being kept from them.'}`, [p.aId, p.bId, ...(by ? [by] : []), ...[...angry].slice(0, 2)], { category: 'diplomacy', importance: 'major', historyCategory: 'intelligence', causes: [by ? `The intelligence service of ${nameOf(state, by)}` : 'A leak'], consequences: ['Both lose credibility', 'Rivals feel deceived'] })
}
function advanceSecrets(r: Round): void {
  const { state } = r
  r.order.secrets = r.order.secrets.filter((p) => living(state, p.aId) && living(state, p.bId) && !atWarTogether(state, p.aId, p.bId) && opinionOf(state, p.aId, p.bId) > -25)
  for (const p of r.order.secrets) {
    if (p.kind === 'arms') for (const [x, y] of [[p.aId, p.bId], [p.bId, p.aId]]) { const f = state.entities[x].military.forces; const m = state.entities[x].military.ready; if (m && (powerOf(state, y)?.arms.home ?? 0) > 0.5) m.spares = round(unit(m.spares + 0.6), 1); if (f) f.munitions = round(clamp(f.munitions + 0.3, 0, 100), 1) }
    if (p.kind === 'intelligence') for (const [x, y] of [[p.aId, p.bId], [p.bId, p.aId]]) { const mine = state.sim!.nations[x]?.intel.coverage; const theirs = state.sim!.nations[y]?.intel.coverage; if (mine && theirs) for (const [t, v] of Object.entries(theirs)) if (t !== x && v > (mine[t] ?? 0) + 5) mine[t] = round((mine[t] ?? 0) + 1.5, 1) }
    if (p.exposedTurn != null) continue
    // The player's agency finds what it watches closely.
    const me = state.playerEntityId
    if (p.aId !== me && p.bId !== me && !p.knownTo.includes(me)) {
      const cov = state.sim!.nations[me]?.intel.coverage ?? {}
      if (r.rng() < Math.max(cov[p.aId] ?? 0, cov[p.bId] ?? 0) / 2200) {
        p.knownTo.push(me)
        const i = state.sim!.nations[me].intel
        i.reports.push({ id: nextSimId(state, 'INT'), turn: r.turn, targetId: p.aId, topic: 'diplomacy', confidence: 'credible', text: `${nameOf(state, p.aId)} and ${nameOf(state, p.bId)} have a ${PACT[p.kind].name}, signed without telling anyone. We could keep this to ourselves or make it public.`, accurate: true, estimate: null, actual: null })
        tell(state, r.turn, `Our Agents Uncover a Secret Pact`, `For your eyes only: ${nameOf(state, p.aId)} and ${nameOf(state, p.bId)} have a ${PACT[p.kind].name}. ${PACT[p.kind].does} You can expose it on the World order page.`, [me, p.aId, p.bId], { category: 'diplomacy', importance: 'major', historyCategory: 'intelligence', causes: ['Our coverage of the two countries'], consequences: ['You decide whether the world hears of it'] })
      }
    }
    if (r.rng() < 0.0035) expose(state, p, r.turn, null)
  }
  if (r.rng() > 0.06) return
  // Two countries afraid of the same rival, who cannot say so openly.
  const pairs: [string, string][] = []
  for (const x of r.order.rivalries) for (const y of r.order.rivalries) {
    if (x === y) continue
    for (const f of [x.a, x.b]) if (f === y.a || f === y.b) { const a = f === x.a ? x.b : x.a; const b = f === y.a ? y.b : y.a; if (a < b && !areAllied(state, a, b) && !state.entities[a].isPlayerControlled && !state.entities[b].isPlayerControlled && !pactBetween(state, a, b) && op(r, a, b) > 5) pairs.push([a, b]) }
  }
  const [a, b] = pairs[Math.floor(r.rng() * pairs.length)] ?? []
  if (!a || !b) return
  const kind = (['intelligence', 'arms', 'defence'] as const)[Math.floor(r.rng() * 3)]
  if (secretStance(state, a, b, kind).ok && secretStance(state, b, a, kind).ok) signSecret(state, a, b, kind, r.turn)
}

// ------------------------------------------------------------ ultimatums
export const demandText = (state: WorldState, u: Pick<Ultimatum, 'demand' | 'aboutId' | 'usd' | 'fromId'>): string =>
  ({ lift_sanctions: `lift its sanctions on ${nameOf(state, u.fromId)}`, end_nuclear: 'end its nuclear weapons programme', cut_ties: `break off military ties with ${nameOf(state, u.aboutId)}`, disarm: 'cut its armed forces', pay: `pay ${usdText(u.usd ?? 0)} in compensation` })[u.demand]
export const openUltimatums = (state: WorldState): Ultimatum[] => (state.sim?.order?.ultimatums ?? []).filter((u) => u.status === 'open')

/** Whether the demand makes sense at all. */
export function demandProblem(state: WorldState, from: string, to: string, d: Demand, about: string | null): string | null {
  if (openUltimatums(state).some((u) => u.fromId === from && u.toId === to)) return `${nameOf(state, to)} has not yet answered our last ultimatum.`
  if (atWarTogether(state, from, to)) return `We are already at war with ${nameOf(state, to)}.`
  if (d === 'lift_sanctions' && !isSanctioning(state, to, from)) return `${nameOf(state, to)} has no sanctions on us.`
  if (d === 'end_nuclear' && !state.sim!.nations[to]?.bonuses.nukeCost) return forcesOf(state.entities[to]).warheads ? `${nameOf(state, to)} already has the weapons and would never give them up on demand.` : `${nameOf(state, to)} has no nuclear weapons programme we know of.`
  if (d === 'cut_ties' && !about) return `Which country should ${nameOf(state, to)} break with?`
  return null
}
export function issueUltimatum(state: WorldState, from: string, to: string, demand: Demand, aboutId: string | null, usd: number | null, turn: number): Ultimatum {
  const o = orderOf(state)
  const u: Ultimatum = { id: nextSimId(state, 'ULT'), fromId: from, toId: to, demand, aboutId, usd, turn, dueTurn: turn + 30, status: 'open', outcome: null }
  o.ultimatums.push(u)
  if (o.ultimatums.length > 40) o.ultimatums.splice(0, o.ultimatums.length - 40)
  adjustOpinion(state, to, from, -10)
  remember(state, to, from, 'threat', -10, 'Gave us an ultimatum', turn)
  changeConduct(state, from, { aggression: 5 })
  const F = nameOf(state, from)
  const T = nameOf(state, to)
  tell(state, turn, `${F} Gives ${T} an Ultimatum`, `${F} demands that ${T} ${demandText(state, u)} within three months, and warns of "serious consequences" otherwise.`, [from, to, ...(aboutId ? [aboutId] : [])], { category: 'diplomacy', importance: 'major', historyCategory: 'crisis', causes: [`${F}: ${threatOf(state, from, to).why[0] ?? 'long-running tension'}`], consequences: [`${T} must answer within three months`] })
  return u
}
/** A great power other than the one threatening stands behind it. */
const blocShield = (state: WorldState, u: Ultimatum): boolean => { const b = powerOf(state, u.toId)?.bloc; return !!b && b !== u.fromId && b !== powerOf(state, u.fromId)?.bloc }
/** How likely the country is to give in: -1 to 1, with the main reason. */
export function willYield(state: WorldState, u: Ultimatum): { score: number; why: string } {
  const T = state.entities[u.toId]
  const F = state.entities[u.fromId]
  const fear = threatOf(state, u.toId, u.fromId).value
  const d = doctrineFor(T)
  const shield = forcesOf(T).warheads > 0 ? 0.8 : T.allianceIds.some((t) => state.treaties[t]?.active && !state.treaties[t].memberIds.includes(u.fromId)) ? 0.9 : blocShield(state, u) ? 0.35 : 0
  const price = { lift_sanctions: 0.1, end_nuclear: 0.45, cut_ties: 0.35, disarm: 0.5, pay: 0.25 }[u.demand]
  const cred = (state.sim!.nations[u.fromId]?.conduct?.credibility ?? 60) / 100
  const score = round(fear / 60 * (0.6 + cred * 0.6) + (F.economy.gdpUsd > T.economy.gdpUsd * 8 ? 0.15 : 0) - shield - price - d.aggression * 0.5 - (T.government.stability > 60 ? 0.05 : -0.1), 2)
  return { score, why: score > 0 ? 'it fears the consequences' : shield >= 0.35 ? 'it feels safe behind its allies or its weapons' : d.aggression > 0.5 ? 'its leaders will not bow to threats' : 'the price is too high' }
}
/** What giving in means in practice. */
export function yieldTo(state: WorldState, u: Ultimatum, turn: number): string {
  const T = state.entities[u.toId]
  const F = state.entities[u.fromId]
  let text: string
  if (u.demand === 'lift_sanctions') { applyLiftSanction(state, u.toId, u.fromId); text = `${T.name} lifts its sanctions on ${F.name}` }
  else if (u.demand === 'end_nuclear') { const b = state.sim!.nations[u.toId].bonuses; delete b.nukeCost; b.nukeProgress = 0; text = `${T.name} ends its nuclear weapons programme` }
  else if (u.demand === 'cut_ties' && u.aboutId) {
    for (const t of treatiesBetween(state, u.toId, u.aboutId)) if (t.memberIds.length === 2 && ['defense_pact', 'military_base', 'guarantee', 'arms_sale'].includes(t.type)) endTreaty(state, t, turn, 'given up under pressure')
    adjustOpinion(state, u.toId, u.aboutId, -14)
    const pw = powerOf(state, u.toId)
    if (pw?.ties[u.aboutId]) { pw.ties[u.aboutId] = round(pw.ties[u.aboutId] * 0.7, 1); pw.roots[u.aboutId] = round((pw.roots[u.aboutId] ?? 0) * 0.6, 1); pw.arms.from[u.aboutId] = round((pw.arms.from[u.aboutId] ?? 0) * 0.5, 3) }
    text = `${T.name} ends its military ties with ${nameOf(state, u.aboutId)}`
  } else if (u.demand === 'disarm') { T.economy.militarySpendingPctOfGdp = round(T.economy.militarySpendingPctOfGdp * 0.8, 2); T.military.mobilizationLevel = clamp(T.military.mobilizationLevel - 15, 0, 100); text = `${T.name} cuts its defence budget by a fifth and stands down its forces` }
  else { const usd = Math.min(u.usd ?? 0, T.economy.gdpUsd * 0.03); T.economy.treasuryUsd -= usd; F.economy.treasuryUsd += usd; text = `${T.name} pays ${usdText(usd)}` }
  u.status = 'accepted'
  u.outcome = text
  changeConduct(state, u.toId, { prestige: -6 })
  changeConduct(state, u.fromId, { prestige: 4 })
  const n = state.sim!.nations[u.toId]
  if (n) n.politics.decisionMood = clamp(n.politics.decisionMood - 4, -20, 20)
  return text
}
export function refuseUltimatum(state: WorldState, u: Ultimatum, turn: number): string {
  const F = state.entities[u.fromId]
  const T = state.entities[u.toId]
  u.status = 'rejected'
  const n = state.sim!.nations[u.toId]
  if (n) n.politics.decisionMood = clamp(n.politics.decisionMood + 3, -20, 20)
  if (F.isPlayerControlled) { u.outcome = `${T.name} refuses`; return u.outcome }
  if (!isSanctioning(state, u.fromId, u.toId)) applySanction(state, u.fromId, u.toId)
  F.military.mobilizationLevel = clamp(F.military.mobilizationLevel + 12, 0, 100)
  T.military.mobilizationLevel = clamp(T.military.mobilizationLevel + 8, 0, 100)
  void turn
  u.outcome = `${T.name} refuses; ${F.name} imposes sanctions and mobilizes troops`
  return u.outcome
}
function advanceUltimatums(r: Round): void {
  const { state, turn } = r
  for (const u of r.order.ultimatums) {
    if (!living(state, u.fromId) || !living(state, u.toId) || (u.status === 'open' && atWarTogether(state, u.fromId, u.toId))) { if (u.status === 'open') { u.status = 'withdrawn'; u.outcome = 'overtaken by events' } continue }
    if (u.status === 'rejected' && state.entities[u.fromId].isPlayerControlled && turn - u.dueTurn >= 40) {
      // The player threatened: did anything follow?
      u.status = 'settled'
      if (!isSanctioning(state, u.fromId, u.toId) && !atWarTogether(state, u.fromId, u.toId)) { changeConduct(state, u.fromId, { credibility: -10, prestige: -4 }); u.outcome = 'an empty threat'; tell(state, turn, `Nothing Followed ${nameOf(state, u.fromId)}'s Ultimatum`, `${nameOf(state, u.toId)} refused to ${demandText(state, u)}, and nothing happened. Other governments will take the next threat less seriously.`, [u.fromId, u.toId], { category: 'diplomacy', importance: 'medium', causes: ['No action after the deadline'], consequences: ['Our word counts for less'] }) }
      continue
    }
    if (u.status !== 'open') continue
    const player = state.entities[u.toId].isPlayerControlled
    if (turn < u.dueTurn && (player || r.rng() > 0.35)) continue
    const y = willYield(state, u)
    const yes = !player && y.score > 0
    const out = yes ? yieldTo(state, u, turn) : refuseUltimatum(state, u, turn)
    if (!yes) heat(r, u.fromId, u.toId, 10, `The ultimatum of ${nameOf(state, u.fromId)}`)
    tell(state, turn, yes ? `${nameOf(state, u.toId)} Gives In to ${nameOf(state, u.fromId)}` : `${nameOf(state, u.toId)} Rejects the Ultimatum`, `${out}. ${player && !yes ? 'The deadline passed without an answer.' : yes ? `The government says it had no choice: ${y.why}.` : `The government says that ${y.why}.`}`, [u.toId, u.fromId], { category: 'diplomacy', importance: 'major', historyCategory: 'crisis', causes: [`The demand to ${demandText(state, u)}`], consequences: [out] })
  }
  if (r.rng() > 0.03 || openUltimatums(state).length) return
  const list = r.order.rivalries.filter((x) => x.heat > 52).flatMap((x) => [[x.a, x.b], [x.b, x.a]]).filter(([a, b]) => !state.entities[a].isPlayerControlled && !r.atWar.has(a) && !r.atWar.has(b) && doctrineFor(state.entities[a]).aggression > 0.45 && (r.strength.get(a) ?? 0) > (r.strength.get(b) ?? 0) * 1.5 && !r.order.ultimatums.some((u) => u.fromId === a && turn - u.turn < (u.toId === b ? 2400 : 600)))
  const [a, b] = list[Math.floor(r.rng() * list.length)] ?? []
  if (!a || !b) return
  const pole = powerOf(state, b)?.bloc
  const demand: Demand = isSanctioning(state, b, a) ? 'lift_sanctions' : state.sim!.nations[b]?.bonuses.nukeCost ? 'end_nuclear' : pole && pole !== b && pole !== a && heatBetween(state, a, pole) > 20 ? 'cut_ties' : 'disarm'
  issueUltimatum(state, a, b, demand, demand === 'cut_ties' ? pole! : null, null, turn)
}
export function advancePacts(r: Round): void {
  advanceSecrets(r)
  advanceUltimatums(r)
}
