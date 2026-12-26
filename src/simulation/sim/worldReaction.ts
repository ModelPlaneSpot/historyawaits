import type { NewsCategory, NewsImportance, OwnershipRecord, Reaction, WorldEntity, WorldState } from '@/domain/schemas'
import { doctrineFor, type Doctrine } from '@/igpt/doctrines'
import { isAlive } from '@/igpt/context'
import { adjustOpinion, applyFormAlliance, applySanction, isSanctioning } from '../modules/diplomacy'
import { defenceBudgetUsd, militaryStrength } from '../modules/military'
import { pushNews, withArticles } from '../modules/news'
import { possessive } from '../modules/dispatch'
import { regionList } from '../modules/sovereignty'
import { organizeConference } from './conferences'
import { clamp, hash01, round } from './ids'
import { opinionOf } from './negotiation'
import { areAllied, atWarTogether, changeConduct, conductOf, nearness, remember, threatOf } from './relations'

/**
 * How the world takes a major act by one country. Every government weighs
 * it by its own interests -- how near it is, what it fears, who its friends
 * and rivals are, what it trades, what it remembers -- and most have no
 * reason to say anything. Those with a stake answer, and their answers do
 * something: opinions, readiness, defence budgets, sanctions, alliances,
 * emergency meetings, recognition. Nothing here is random: the same
 * situation always gets the same response.
 */
export type ActKind =
  | 'military_spending' | 'invasion' | 'annexation' | 'base_abroad' | 'aircraft_carrier' | 'nuclear_weapons' | 'sanctions' | 'alliance' | 'trade' | 'government_change'
  | 'tariffs' | 'mobilization' | 'exercise' | 'threat' | 'support_opposition' | 'sphere_of_influence'

export interface WorldAct {
  kind: ActKind
  actorId: string
  targetId?: string | null
  /** For spending: the new budget over the usual one. */
  size?: number
  regionIds?: string[]
  record?: OwnershipRecord | null
  /** Says what was done, for the texts ("a military base in Oman"). */
  what?: string
}

type Mood = 'support' | 'welcome' | 'monitor' | 'concern' | 'condemn' | 'alarm'
interface View {
  e: WorldEntity
  d: Doctrine
  /** Stake in the matter, 0 and up. */
  weight: number
  mood: Mood
  near: number
  threat: number
  op: number
  opT: number
  ally: boolean
  allyT: boolean
  why: string
}

const REACTORS = 6
const usdB = (v: number) => (v >= 1e12 ? `$${(v / 1e12).toFixed(2)} trillion` : `$${v >= 1e10 ? Math.round(v / 1e9) : (v / 1e9).toFixed(1)} billion`)

function say(state: WorldState, turn: number, out: Reaction[], from: string, act: WorldAct, headline: string, body: string, category: NewsCategory, importance: NewsImportance = 'medium') {
  const text = withArticles(body)
  pushNews(state, turn, withArticles(headline), text, [...new Set([from, act.actorId, ...(act.targetId ? [act.targetId] : [])])], { category, importance, locationEntityId: from })
  out.push({ entityId: from, text })
}

/** The rival both countries worry about, if any: a shared enemy makes a
 *  partner's strength good news. */
function sharedFear(state: WorldState, a: WorldEntity, b: string): string | null {
  for (const r of doctrineFor(a).rivals ?? []) if (r !== b && state.entities[r] && isAlive(state.entities[r]) && (opinionOf(state, b, r) < -10 || (doctrineFor(state.entities[b]).rivals ?? []).includes(r)) && threatOf(state, a.id, r).value >= 25) return r
  return null
}
const tradesWith = (state: WorldState, a: string, b: string): boolean => !!state.sim?.nations[a]?.trade.importPartners.includes(b) || !!state.sim?.nations[a]?.trade.exportPartners.includes(b)

function views(state: WorldState, act: WorldAct): View[] {
  const actor = state.entities[act.actorId]
  const out: View[] = []
  for (const e of Object.values(state.entities)) {
    if (e.id === act.actorId || e.id === act.targetId || !isAlive(e)) continue
    const near = Math.max(nearness(e, actor), act.targetId && state.entities[act.targetId] ? nearness(e, state.entities[act.targetId]) * 0.95 : 0)
    const op = opinionOf(state, e.id, act.actorId)
    const opT = act.targetId ? opinionOf(state, e.id, act.targetId) : 0
    out.push({ e, d: doctrineFor(e), weight: 0, mood: 'monitor', near, threat: threatOf(state, e.id, act.actorId).value, op, opT, ally: areAllied(state, e.id, act.actorId), allyT: !!act.targetId && areAllied(state, e.id, act.targetId), why: '' })
  }
  return out
}
/** Countries whose words carry further. */
const voice = (state: WorldState, e: WorldEntity) => clamp(Math.sqrt(e.economy.gdpUsd / Math.max(1, state.entities.USA?.economy.gdpUsd ?? 3e13)), 0.02, 1)

export function reactWorld(state: WorldState, act: WorldAct, turn: number): Reaction[] {
  const actor = state.entities[act.actorId]
  if (!actor || !state.sim) return []
  switch (act.kind) {
    case 'military_spending': return onSpending(state, act, turn)
    case 'annexation': return onAnnexation(state, act, turn)
    case 'invasion': return onInvasion(state, act, turn)
    default: return onOther(state, act, turn)
  }
}

// ------------------------------------------------------- defence build-up
function onSpending(state: WorldState, act: WorldAct, turn: number): Reaction[] {
  const out: Reaction[] = []
  const A = state.entities[act.actorId]
  const size = act.size ?? 1
  const n = state.sim!.nations[A.id]
  const budget = usdB(defenceBudgetUsd(A))
  const jump = `${possessive(A.name)} defence budget, up ${Math.round((size - 1) * 100)}% to ${budget} a year`
  const heft = clamp((size - 1) * 0.8, 0.2, 1.6)
  const list = views(state, act)
  for (const v of list) {
    const fear = sharedFear(state, v.e, A.id)
    const peer = v.e.economy.gdpUsd / A.economy.gdpUsd
    v.weight = ((v.threat / 100) * v.near * (0.5 + voice(state, v.e) * 1.6) + voice(state, v.e) * (v.near >= 0.75 ? 0.9 : 0.35)) * heft
    if (atWarTogether(state, v.e.id, A.id) || v.op <= -25 || (((v.d.rivals ?? []).includes(A.id) || (doctrineFor(A).rivals ?? []).includes(v.e.id)) && !v.ally)) {
      v.mood = 'alarm'
      v.weight += 0.45 * heft
      v.weight += 0.2 * voice(state, v.e)
      v.why = v.op <= -25 ? `relations are poor (${Math.round(v.op)})` : 'it is a rival'
    } else if (v.near >= 0.95 && peer >= 0.35 && peer <= 3 && size >= 1.6) {
      v.mood = 'concern'
      v.weight += 0.3
      v.why = 'the balance of power in the region'
    } else if (v.ally && fear && v.threat < 45) {
      v.mood = 'welcome'
      v.weight += threatOf(state, v.e.id, fear).value / 200
      v.why = state.entities[fear].name
    } else if (v.near >= 0.75 && peer >= 0.35 && peer <= 3 && size >= 1.6) {
      v.mood = 'concern'
      v.why = 'the balance of power in the region'
    } else if (v.threat >= 42 && !v.ally) {
      v.mood = 'concern'
      v.why = 'its size next to ours'
    } else v.mood = 'monitor'
  }
  // Quiet effects reach everyone with a stake, spoken or not.
  for (const v of list) {
    if (v.weight < 0.35) continue
    if (v.mood === 'alarm') adjustOpinion(state, v.e.id, A.id, -5 * Math.min(1.5, heft))
    else if (v.mood === 'concern') adjustOpinion(state, v.e.id, A.id, -2)
    else if (v.mood === 'welcome') adjustOpinion(state, v.e.id, A.id, 1.5)
    if (v.mood === 'alarm' || v.mood === 'concern') remember(state, v.e.id, A.id, 'buildup', -4 * heft, `Raised its defence budget by ${Math.round((size - 1) * 100)}%`, turn)
  }
  const chosen = pick(list, REACTORS)
  for (const v of chosen) {
    const X = v.e.name
    const player = v.e.isPlayerControlled
    if (player) continue
    if (v.mood === 'alarm') {
      v.e.military.mobilizationLevel = clamp(v.e.military.mobilizationLevel + 8 + 6 * v.near, 0, 100)
      const add = raiseBudget(v.e, 0.1 * v.near + 0.05)
      say(state, turn, out, v.e.id, act, `${X} Raises Military Readiness Over ${possessive(A.name)} Build-Up`, `${X} called ${jump} a direct concern because ${v.why}. Its forces have moved to a higher state of readiness${add ? ` and its own defence budget rises to ${add.toFixed(1)}% of GDP` : ''}.`, 'military')
    } else if (v.mood === 'welcome') {
      say(state, turn, out, v.e.id, act, `${X} Welcomes ${possessive(A.name)} Defence Increase`, `${X} said ${jump}, strengthens the alliance against ${v.why}${v.near >= 0.75 ? ', while asking to be kept closely informed of how the new forces will be used' : ''}.`, 'military', 'minor')
    } else if (v.mood === 'concern' && v.e.economy.gdpUsd < A.economy.gdpUsd * 0.35) {
      const add = raiseBudget(v.e, 0.12)
      say(state, turn, out, v.e.id, act, `${X} Reconsiders Its Defence Policy`, `A smaller neighbour of ${A.name}, ${X} is reviewing its security after ${jump}${add ? `; it will raise its own defence spending to ${add.toFixed(1)}% of GDP` : ''}. Its government stressed that relations with ${A.name} are otherwise ${v.op >= 20 ? 'good' : 'normal'}.`, 'military', 'minor')
    } else if (v.mood === 'concern') {
      say(state, turn, out, v.e.id, act, `${X} Voices Concern Over ${possessive(A.name)} Rearmament`, `${X} asked for consultations about ${jump}, citing ${v.why}. It does not regard ${A.name} as ${v.ally || v.op >= 20 ? 'hostile, but wants the build-up kept within a common framework' : 'an enemy, but will watch the build-up closely'}.`, 'diplomacy')
    } else {
      say(state, turn, out, v.e.id, act, `${X} Monitors ${possessive(A.name)} Military Expansion`, `${X} said it is following ${jump}, and is assessing what it means for its own strategic interests.`, 'military', 'minor')
    }
  }
  // Large alliances look at what the new forces add.
  const bloc = Object.values(state.treaties).filter((t) => t.active && t.type === 'defense_pact' && t.memberIds.includes(A.id) && t.memberIds.length >= 5).sort((x, y) => y.memberIds.length - x.memberIds.length)[0]
  if (bloc) {
    const total = bloc.memberIds.reduce((a, id) => a + (state.entities[id] ? militaryStrength(state.entities[id]) : 0), 0)
    const name = bloc.id === 'TREATY-NATO' ? 'NATO' : 'The Alliance'
    pushNews(state, turn, `${name} Assesses ${possessive(A.name)} New Defence Budget`, `${name} planners are working out how the additional forces fit into common defence. ${A.name} currently provides ${Math.round((militaryStrength(A) / Math.max(1, total)) * 100)}% of the combined military strength of the ${bloc.memberIds.length} members.`, [A.id], { category: 'military', importance: 'minor' })
  }
  if (n?.conduct) n.conduct.usualSpendUsd = Math.round(defenceBudgetUsd(A))
  return out
}
/** Adds `share` to a country's defence budget; returns the new % of GDP. */
function raiseBudget(e: WorldEntity, share: number): number | null {
  if (e.isPlayerControlled || e.economy.militarySpendingPctOfGdp >= 4) return null
  const next = round(Math.min(4, e.economy.militarySpendingPctOfGdp * (1 + share) + 0.05), 1)
  if (next <= e.economy.militarySpendingPctOfGdp) return null
  e.economy.militarySpendingPctOfGdp = next
  return next
}

/** The countries with most at stake, but not all saying the same thing. */
function pick(list: View[], n: number): View[] {
  const sorted = list.filter((v) => v.weight >= 0.3).sort((a, b) => b.weight - a.weight)
  const out: View[] = []
  const count = new Map<Mood, number>()
  for (const v of sorted) {
    if (out.length >= n) break
    if ((count.get(v.mood) ?? 0) >= 2) continue
    count.set(v.mood, (count.get(v.mood) ?? 0) + 1)
    out.push(v)
  }
  return out
}

// ------------------------------------------------------------- annexation
/** How a government stands on an annexation: above 0 it recognizes it. */
export function recognitionStance(state: WorldState, observerId: string, actorId: string, victimId: string, regionIds: string[]): number {
  const e = state.entities[observerId]
  const d = doctrineFor(e)
  const op = opinionOf(state, observerId, actorId)
  const opT = opinionOf(state, observerId, victimId)
  let s = (op / 100) * 0.9 - (opT / 100) * 0.7
  if (areAllied(state, observerId, actorId)) s += 0.12
  if (areAllied(state, observerId, victimId)) s -= 0.6
  s -= e.government.type === 'democracy' ? 0.7 : 0.15
  s -= d.diplomacy * 0.1
  // Countries that fear losing land of their own back the rule against it.
  if ((state.sim?.movements ?? []).some((m) => m.countryId === observerId && m.status === 'active' && m.support > 30)) s -= 0.1
  if ((d.protects ?? []).includes(victimId)) s -= 0.5
  // Land that was the annexer's own before is another matter.
  if (regionIds.length && regionIds.every((id) => state.regions[id]?.originCountryId == null)) s += 0.5
  if (tradesWith(state, observerId, actorId)) s += 0.08
  return s
}

function onAnnexation(state: WorldState, act: WorldAct, turn: number): Reaction[] {
  const out: Reaction[] = []
  const A = state.entities[act.actorId]
  const V = act.targetId ? state.entities[act.targetId] : null
  if (!V) return out
  const land = act.regionIds ?? act.record?.regionIds ?? []
  const what = land.length && isAlive(V) ? regionList(state, land) : V.name
  const people = land.reduce((a, id) => a + (state.regions[id]?.populationShare ?? 0) * A.population.total, 0)
  // Land signed away in a peace treaty (size below 1) shocks less.
  const treaty = (act.size ?? 1) < 1
  const scale = clamp(0.4 + people / 4e6 + (isAlive(V) ? 0 : 0.5), 0.4, 1.5) * (act.size ?? 1)
  changeConduct(state, A.id, { aggression: 22 * scale, prestige: -6 * scale, credibility: -4 })
  if (isAlive(V) && !treaty) {
    adjustOpinion(state, V.id, A.id, -45)
    remember(state, V.id, A.id, 'annexation', -55, `Annexed ${what}`, turn)
    say(state, turn, out, V.id, act, `${V.name} Rejects the Annexation of ${what}`, `${V.name} said it will never accept the loss of ${what} and asked other governments not to recognize it.`, 'territorial', 'major')
  }
  const list = views(state, act)
  const rec: string[] = []
  const rej: string[] = []
  for (const v of list) {
    const s = recognitionStance(state, v.e.id, A.id, V.id, land)
    if (v.e.isPlayerControlled) continue
    if (s > 0.12) {
      rec.push(v.e.id)
      adjustOpinion(state, v.e.id, A.id, 4)
      v.mood = 'support'
      v.weight = s * voice(state, v.e) * 2 + 0.3
    } else if (s < -0.3) { // in between, a government says nothing
      rej.push(v.e.id)
      const hit = clamp(-s * 14 * scale * (0.5 + v.near), 2, 28)
      adjustOpinion(state, v.e.id, A.id, -hit)
      if (hit >= 7) remember(state, v.e.id, A.id, 'annexation', -hit * 0.8, `Annexed ${what} from ${V.name}`, turn)
      v.mood = v.near >= 0.75 && v.threat >= 40 ? 'alarm' : 'condemn'
      v.weight = -s * (0.5 + v.near) * (0.3 + voice(state, v.e)) * 1.6
    }
  }
  for (const r of (state.sim!.ownership ?? []).filter((o) => o === act.record || (o.turn === turn && o.toId === A.id && o.kind === 'annexation'))) { r.recognizedBy = rec; r.rejectedBy = rej }

  // Sanctions: from those who object strongly, use them, and can afford to.
  const punish = list.filter((v) => v.mood !== 'support' && v.weight > 0.35 && v.d.sanctionsUse >= 0.45 && (!v.ally || scale > 1.1) && v.op < 45 && !isSanctioning(state, v.e.id, A.id) && v.e.economy.gdpUsd >= A.economy.gdpUsd * 0.004 && !(scale < 1.1 && tradesWith(state, v.e.id, A.id) && v.op > 0 && !v.allyT)).sort((a, b) => b.weight - a.weight).slice(0, Math.round(5 * scale))
  for (const v of punish) applySanction(state, v.e.id, A.id)
  const speakers = pick(list, 4).filter((v) => !punish.includes(v))
  if (punish.length) {
    const names = punish.map((v) => v.e.name)
    pushNews(state, turn, withArticles(`${names[0]}${names.length > 1 ? ` and ${names.length - 1} Other ${names.length > 2 ? 'Countries' : 'Country'}` : ''} Sanction ${A.name} Over ${what}`), withArticles(`${names.join(', ')} imposed economic sanctions on ${A.name} in response to its annexation of ${what}.`), [A.id, ...punish.map((v) => v.e.id)], { category: 'diplomacy', importance: 'major', causes: [`${possessive(A.name)} annexation of ${what}`], consequences: [`Trade between ${A.name} and the countries imposing sanctions will shrink`] })
    for (const v of punish) out.push({ entityId: v.e.id, text: withArticles(`${v.e.name} imposed sanctions on ${A.name}.`) })
  }
  for (const v of speakers) {
    const X = v.e.name
    if (v.mood === 'support') say(state, turn, out, v.e.id, act, `${X} Recognizes ${what} as Part of ${A.name}`, `${X} recognized the annexation. It has ${v.op >= 20 ? `close relations with ${A.name}` : `little sympathy for ${V.name}`} and sees no interest in opposing it.`, 'diplomacy')
    else if (v.mood === 'alarm') {
      const add = raiseBudget(v.e, 0.15)
      v.e.military.mobilizationLevel = clamp(v.e.military.mobilizationLevel + 10, 0, 100)
      say(state, turn, out, v.e.id, act, `${X} Alarmed by the Annexation of ${what}`, `${X}, close to ${A.name} and wary of being next, refused to recognize the annexation and put its forces on higher readiness${add ? `. Defence spending rises to ${add.toFixed(1)}% of GDP` : ''}.`, 'military', 'major')
    } else say(state, turn, out, v.e.id, act, `${X} Condemns the Annexation of ${what}`, `${X} said borders must not be changed by force and that it continues to regard ${what} as part of ${V.name}${v.allyT ? ', its ally' : ''}.`, 'diplomacy')
  }
  pushNews(state, turn, withArticles(`${rec.length} Countries Recognize the Annexation of ${what}, ${rej.length} Reject It`), withArticles(`${rec.length ? `Among those recognizing it: ${rec.slice(0, 5).map((id) => state.entities[id].name).join(', ')}. ` : 'No government has recognized it. '}${rej.length ? `Among those rejecting it: ${[...rej].sort((a, b) => state.entities[b].economy.gdpUsd - state.entities[a].economy.gdpUsd).slice(0, 5).map((id) => state.entities[id].name).join(', ')}.` : ''}`), [A.id, V.id], { category: 'diplomacy', importance: 'medium', historyCategory: 'territorial' })
  emergencyMeeting(state, act, list, turn, out)
  shelter(state, A.id, list, turn, out)
  return out
}

/** A country with standing calls the region together. */
function emergencyMeeting(state: WorldState, act: WorldAct, list: View[], turn: number, out: Reaction[]): void {
  const near = list.filter((v) => (v.mood === 'condemn' || v.mood === 'alarm') && v.near >= 0.7 && v.weight >= 0.3)
  if (near.length < 3 || Object.values(state.sim!.conferences).some((c) => c.status === 'scheduled' && c.title.startsWith('Emergency'))) return
  const host = near.filter((v) => !v.e.isPlayerControlled).sort((a, b) => b.e.economy.gdpUsd * b.d.diplomacy - a.e.economy.gdpUsd * a.d.diplomacy)[0]
  if (!host) return
  const region = (host.e as WorldEntity & { region?: string }).region ?? 'Regional'
  const word = { Europe: 'European', Asia: 'Asian', Africa: 'African', Americas: 'American', Oceania: 'Pacific' }[region] ?? 'Regional'
  const guests = near.filter((v) => v !== host).slice(0, 14).map((v) => v.e.id)
  if (act.targetId && isAlive(state.entities[act.targetId])) guests.push(act.targetId)
  organizeConference(state, host.e.id, 'security', guests, turn, () => hash01(`${turn}${host.e.id}`), `Emergency ${word} Security Meeting`)
  out.push({ entityId: host.e.id, text: withArticles(`${host.e.name} called an emergency ${word} security meeting.`) })
}

/** Threatened neighbours look for protection in each other. */
function shelter(state: WorldState, aggressorId: string, list: View[], turn: number, out: Reaction[]): void {
  const scared = list.filter((v) => !v.e.isPlayerControlled && !v.ally && v.threat >= 38 && !v.d.neutral && !Object.values(state.wars).some((w) => w.active && [...w.attackerIds, ...w.defenderIds].includes(v.e.id)) && (v.mood === 'alarm' || v.mood === 'condemn')).sort((a, b) => b.threat - a.threat).slice(0, 8)
  for (const a of scared) for (const b of scared) {
    if (a === b || areAllied(state, a.e.id, b.e.id) || opinionOf(state, a.e.id, b.e.id) < 8 || a.e.allianceIds.length >= 5 || b.e.allianceIds.length >= 5) continue
    applyFormAlliance(state, a.e.id, b.e.id, turn)
    const A = state.entities[aggressorId].name
    pushNews(state, turn, withArticles(`${a.e.name} and ${b.e.name} Form a Defence Pact Against ${A}`), withArticles(`Alarmed by ${possessive(A)} conduct, ${a.e.name} and ${b.e.name} have promised to defend each other.`), [a.e.id, b.e.id, aggressorId], { category: 'diplomacy', importance: 'major', causes: [`Fear of ${A}`] })
    out.push({ entityId: a.e.id, text: withArticles(`${a.e.name} and ${b.e.name} formed a defence pact against ${A}.`) })
    return
  }
}

// --------------------------------------------------------------- invasion
function onInvasion(state: WorldState, act: WorldAct, turn: number): Reaction[] {
  const out: Reaction[] = []
  const A = state.entities[act.actorId]
  const V = act.targetId ? state.entities[act.targetId] : null
  if (!V) return out
  changeConduct(state, A.id, { aggression: 18, prestige: -4 })
  remember(state, V.id, A.id, 'invasion', -45, `Attacked us`, turn)
  const list = views(state, act)
  for (const v of list) {
    // Starting a war is held against a country by most, whoever it is.
    let s = 0.3 + v.opT / 100 - (v.op / 100) * 0.7 - (v.ally ? 0.25 : 0) + (v.allyT ? 0.6 : 0) + (v.e.government.type === 'democracy' ? 0.2 : 0) + (v.d.protects?.includes(V.id) ? 0.5 : 0)
    if ((v.d.rivals ?? []).includes(V.id)) s -= 0.4
    v.weight = Math.abs(s) * (0.4 + v.near) * (0.3 + voice(state, v.e)) * 1.5
    v.mood = s > 0.1 ? (v.near >= 0.95 && v.threat >= 45 ? 'alarm' : 'condemn') : s < -0.35 ? 'support' : 'monitor'
    if (s > 0.1 && v.weight > 0.25) {
      adjustOpinion(state, v.e.id, A.id, -clamp(s * 14 * v.near, 1, 18))
      if (s > 0.5 && v.near >= 0.7) remember(state, v.e.id, A.id, 'war', -8 * s, `Attacked ${V.name}`, turn)
    }
  }
  const punish = list.filter((v) => !v.e.isPlayerControlled && v.mood === 'condemn' && v.weight > 0.55 && v.d.sanctionsUse >= 0.6 && !v.ally && v.op < 30 && !isSanctioning(state, v.e.id, A.id) && !(tradesWith(state, v.e.id, A.id) && v.op > -10 && !v.allyT)).sort((a, b) => b.weight - a.weight).slice(0, 4)
  for (const v of punish) applySanction(state, v.e.id, A.id)
  if (punish.length) {
    pushNews(state, turn, withArticles(`${punish[0].e.name}${punish.length > 1 ? ` and ${punish.length - 1} Other${punish.length > 2 ? 's' : ''}` : ''} Impose Sanctions on ${A.name} After Its Attack on ${V.name}`), withArticles(`${punish.map((v) => v.e.name).join(', ')} imposed economic sanctions on ${A.name} in response to the invasion of ${V.name}.`), [A.id, V.id, ...punish.map((v) => v.e.id)], { category: 'diplomacy', importance: 'major', causes: [`${possessive(A.name)} attack on ${V.name}`] })
    for (const v of punish) out.push({ entityId: v.e.id, text: withArticles(`${v.e.name} imposed sanctions on ${A.name}.`) })
  }
  const speakers = pick(list, 4).filter((v) => !punish.includes(v) && !v.allyT && v.mood !== 'monitor' && !v.e.isPlayerControlled)
  for (const v of speakers.slice(0, 3)) {
    const X = v.e.name
    if (v.mood === 'support') say(state, turn, out, v.e.id, act, `${X} Sides With ${A.name}`, `${X} said it understands ${possessive(A.name)} position in the war with ${V.name}${(v.d.rivals ?? []).includes(V.id) ? `, a long-standing rival of its own` : ''}.`, 'war')
    else if (v.mood === 'alarm') {
      v.e.military.mobilizationLevel = clamp(v.e.military.mobilizationLevel + 12, 0, 100)
      say(state, turn, out, v.e.id, act, `${X} Puts Its Forces on Alert`, `With war next door, ${X} raised the readiness of its armed forces and condemned ${possessive(A.name)} attack on ${V.name}.`, 'military')
    } else say(state, turn, out, v.e.id, act, `${X} Condemns the Attack on ${V.name}`, `${X} called on ${A.name} to stop its offensive and withdraw.`, 'war')
  }
  emergencyMeeting(state, act, list, turn, out)
  return out
}

// ----------------------------------------------------------- everything else
/** For each act: how threatening it is to others, and whom it touches. */
const OTHER: Partial<Record<ActKind, { fear: number; care: 'target' | 'rivals' | 'actor'; aggression?: number; category: NewsCategory; text: string }>> = {
  base_abroad: { fear: 0.6, care: 'rivals', category: 'military', text: 'the new foreign base' },
  aircraft_carrier: { fear: 0.6, care: 'rivals', category: 'military', text: 'the aircraft carrier programme' },
  nuclear_weapons: { fear: 1.6, care: 'actor', aggression: 12, category: 'military', text: 'the nuclear weapons programme' },
  sanctions: { fear: 0, care: 'target', category: 'diplomacy', text: 'the sanctions' },
  alliance: { fear: 0.5, care: 'rivals', category: 'diplomacy', text: 'the new alliance' },
  trade: { fear: 0, care: 'rivals', category: 'economy', text: 'the trade agreement' },
  government_change: { fear: 0.2, care: 'actor', category: 'politics', text: 'the change of government' },
  tariffs: { fear: 0, care: 'target', category: 'economy', text: 'the tariffs' },
  mobilization: { fear: 0.9, care: 'rivals', aggression: 2, category: 'military', text: 'the mobilization' },
  exercise: { fear: 0.4, care: 'rivals', category: 'military', text: 'the military exercise' },
  threat: { fear: 0.5, care: 'target', aggression: 6, category: 'diplomacy', text: 'the threat' },
  support_opposition: { fear: 0.2, care: 'target', aggression: 3, category: 'politics', text: 'the support for the opposition' },
  sphere_of_influence: { fear: 0.8, care: 'target', aggression: 8, category: 'diplomacy', text: 'the claim to a sphere of influence' },
}

function onOther(state: WorldState, act: WorldAct, turn: number): Reaction[] {
  const rule = OTHER[act.kind]
  if (!rule) return []
  const out: Reaction[] = []
  const A = state.entities[act.actorId]
  const T = act.targetId ? state.entities[act.targetId] : null
  if (rule.aggression) changeConduct(state, A.id, { aggression: rule.aggression })
  const what = act.what ?? rule.text
  const list = views(state, act)
  const camp = A.government.type === 'democracy'
  for (const v of list) {
    const rivalOfA = v.op <= -25 || (v.d.rivals ?? []).includes(A.id)
    const rivalOfT = !!T && (v.opT <= -25 || (v.d.rivals ?? []).includes(T.id))
    const fear = rule.fear * (v.threat / 100) * v.near
    if (act.kind === 'nuclear_weapons') {
      v.weight = (0.35 + fear) * (0.4 + voice(state, v.e)) + (v.near >= 0.95 ? 0.3 : 0)
      v.mood = v.ally && v.op > 40 ? 'concern' : rivalOfA || v.near >= 0.95 ? 'alarm' : 'condemn'
    } else if (act.kind === 'government_change') {
      const same = (v.e.government.type === 'democracy') === camp
      v.weight = (0.15 + v.near * 0.3 + Math.abs(v.op) / 200) * (0.3 + voice(state, v.e)) + (v.ally ? 0.1 : 0)
      v.mood = same ? 'welcome' : v.near >= 0.7 || v.ally ? 'concern' : 'monitor'
    } else if (rule.care === 'target' && T) {
      const care = (v.allyT ? 0.6 : 0) + Math.max(0, v.opT) / 100 + ((v.d.protects ?? []).includes(T.id) ? 0.4 : 0)
      v.weight = care * (0.3 + voice(state, v.e)) * (0.5 + v.near) * 0.8 + fear * 0.5
      v.mood = rivalOfT ? 'support' : v.ally && v.op >= v.opT ? 'monitor' : care > 0.25 ? 'condemn' : 'monitor'
      if (rivalOfT) v.weight = 0.25 * (0.3 + voice(state, v.e))
    } else {
      v.weight = (rivalOfA ? 0.45 : 0) * (0.4 + v.near) + (rivalOfT ? 0.35 : 0) * (0.4 + v.near) + fear * 0.8
      v.mood = rivalOfA || rivalOfT ? 'alarm' : v.threat >= 45 && !v.ally ? 'concern' : 'monitor'
    }
  }
  for (const v of pick(list, 3)) {
    if (v.e.isPlayerControlled || v.mood === 'monitor') continue
    const X = v.e.name
    const delta = { support: 2, welcome: 3, monitor: 0, concern: -3, condemn: -6, alarm: -7 }[v.mood]
    adjustOpinion(state, v.e.id, A.id, delta)
    if (v.mood === 'alarm' && rule.fear >= 0.4) v.e.military.mobilizationLevel = clamp(v.e.military.mobilizationLevel + 5, 0, 100)
    const verb = { support: 'Backs', welcome: 'Welcomes', monitor: 'Watches', concern: 'Questions', condemn: 'Criticises', alarm: 'Warns About' }[v.mood]
    const reason = v.mood === 'support' ? `It has its own quarrel with ${T?.name}.`
      : v.mood === 'welcome' ? 'It expects cooperation to become easier.'
        : v.mood === 'alarm' ? `It regards it as directed against its own security${rule.fear >= 0.4 ? ' and has raised the readiness of its forces' : ''}.`
          : v.mood === 'condemn' ? (T ? `It has good relations with ${T.name}${v.allyT ? ', its ally' : ''}, and said the step helps nobody.` : 'It said the step makes the world less safe.')
            : 'It asked for an explanation through diplomatic channels.'
    say(state, turn, out, v.e.id, act, `${X} ${verb} ${possessive(A.name)} ${titled(what)}`, `${X} responded to ${what} by ${A.name}. ${reason}`, rule.category, v.mood === 'alarm' || act.kind === 'nuclear_weapons' ? 'medium' : 'minor')
  }
  if (act.kind === 'nuclear_weapons') {
    const punish = list.filter((v) => !v.e.isPlayerControlled && !v.ally && v.op < 20 && v.d.sanctionsUse >= 0.7 && v.weight > 0.3 && !isSanctioning(state, v.e.id, A.id)).sort((a, b) => b.weight - a.weight).slice(0, 3)
    for (const v of punish) { applySanction(state, v.e.id, A.id); say(state, turn, out, v.e.id, act, `${v.e.name} Sanctions ${A.name} Over Nuclear Weapons`, `${v.e.name} imposed sanctions on ${A.name}, saying a new nuclear power cannot be accepted.`, 'diplomacy', 'major') }
  }
  return out
}
const titled = (t: string) => t.replace(/^(?:the|a|an) /, '').replace(/\b[a-z]/g, (c) => c.toUpperCase()).replace(/\b(For|The|Of|In|To|A|With|And)\b/g, (w) => w.toLowerCase())

/** Used by tests and the hub: whether an alarmed neighbour has a case. */
export const aggressionOf = (state: WorldState, id: string): number => conductOf(state, id).aggression
