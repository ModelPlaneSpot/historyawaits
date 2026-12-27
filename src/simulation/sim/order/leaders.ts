import type { Person, WorldEntity, WorldState } from '@/domain/schemas'
import { doctrineFor } from '@/igpt/doctrines'
import { clamp, hash01, round } from '../ids'
import { careerNote, leaderOffice } from '../people'
import { powerOf, report, type Round } from './base'

/**
 * Leaders. A country's usual conduct (igpt/doctrines.ts) describes it under
 * the leaders of 2027. Whoever comes after them brings their own character:
 * it shifts how bold, warlike, diplomatic or money-minded the country is,
 * for as long as they are in office.
 */
export interface Traits { aggression: number; risk: number; diplomacy: number; economy: number; military: number }
type Shift = Partial<Traits>
const CHARACTER: Record<string, Shift & { says: string }> = {
  pragmatic: { economy: 0.1, diplomacy: 0.08, aggression: -0.05, says: 'does what works and keeps every door open' },
  ideological: { aggression: 0.12, diplomacy: -0.12, risk: 0.05, says: 'puts conviction before advantage' },
  cautious: { risk: -0.2, aggression: -0.1, diplomacy: 0.05, says: 'avoids risks and hates surprises' },
  combative: { aggression: 0.2, risk: 0.15, diplomacy: -0.15, military: 0.12, says: 'looks for confrontation and rarely backs down' },
  charismatic: { diplomacy: 0.12, risk: 0.05, says: 'wins people over, at home and abroad' },
  technocratic: { economy: 0.15, risk: -0.08, military: -0.05, says: 'trusts experts and figures' },
  populist: { aggression: 0.08, diplomacy: -0.1, risk: 0.1, economy: -0.05, says: 'does what is popular today' },
  'consensus-seeking': { diplomacy: 0.18, aggression: -0.12, risk: -0.08, says: 'wants everyone at the table' },
  ambitious: { risk: 0.15, aggression: 0.06, military: 0.06, says: 'wants a place in history' },
  loyalist: { risk: -0.05, says: 'follows the party line' },
}
const PRIORITY: Record<keyof Traits, string> = { aggression: 'standing up to rivals', risk: 'bold moves', diplomacy: 'friends abroad', economy: 'the economy', military: 'the armed forces' }

export function leaderOf(state: WorldState, id: string): Person | null {
  const e = state.entities[id]
  const pol = state.sim?.nations[id]?.politics
  if (!e || !pol) return null
  const pid = leaderOffice(e) === 'hos' ? pol.hosId : pol.hogId
  return pid ? (state.sim!.people[pid] ?? null) : null
}

/** What the character of a leader adds to the country's usual conduct. */
function shiftOf(state: WorldState, e: WorldEntity, p: Person): Traits {
  const c = CHARACTER[p.personality] ?? {}
  const party = e.parties.find((x) => x.id === p.partyId)
  const nation = party ? (party.ideology.nationalism - 50) / 100 : 0
  const market = party ? (50 - party.ideology.economicLeft) / 100 : 0
  const drive = (p.ambition - 50) / 100
  const own = (k: string) => (hash01(`${p.id}|${p.name}|${k}`) - 0.5) * 0.08
  // A parliament holds a leader back; one-man rule does not.
  const reach = state.sim!.nations[e.id].politics.coalition.length > 1 ? 0.7 : e.government.type === 'democracy' ? 0.85 : 1.15
  const v = (base: number | undefined, extra: number, k: string) => round(clamp(((base ?? 0) + extra + own(k)) * reach, -0.3, 0.3), 3)
  return { aggression: v(c.aggression, nation * 0.2, 'a'), risk: v(c.risk, drive * 0.2, 'r'), diplomacy: v(c.diplomacy, -nation * 0.2, 'd'), economy: v(c.economy, market * 0.1, 'e'), military: v(c.military, nation * 0.12, 'm') }
}

export interface Profile {
  person: Person
  /** 0-100. */
  traits: Traits
  character: string
  priorities: string[]
  /** Took office during the game: their character has changed the country. */
  own: boolean
}
export function profileOf(state: WorldState, id: string): Profile | null {
  const person = leaderOf(state, id)
  const e = state.entities[id]
  if (!person || !e) return null
  const d = doctrineFor(e)
  const traits: Traits = { aggression: Math.round(d.aggression * 100), risk: Math.round(d.riskTolerance * 100), diplomacy: Math.round(d.diplomacy * 100), economy: Math.round(d.economicFocus * 100), military: Math.round(d.militaryFocus * 100) }
  const priorities = (Object.keys(traits) as (keyof Traits)[]).filter((k) => k !== 'risk').sort((a, b) => traits[b] - traits[a]).slice(0, 2).map((k) => PRIORITY[k])
  return { person, traits, character: CHARACTER[person.personality]?.says ?? 'keeps their thoughts to themselves', priorities, own: !!e.leaderBias }
}

/** How two leaders get on, -100 to 100: temperament, convictions, and how
 *  long both have been around to know each other. */
export function rapport(state: WorldState, a: string, b: string): number {
  const p = leaderOf(state, a)
  const q = leaderOf(state, b)
  if (!p || !q) return 0
  const [x, y] = [p.id, q.id].sort()
  const chem = (hash01(`${x}|${y}|chemistry`) - 0.5) * 60
  const calm = ['consensus-seeking', 'charismatic', 'pragmatic']
  const sharp = ['combative', 'ideological', 'populist']
  const temper = [p, q].reduce((s, l) => s + (calm.includes(l.personality) ? 10 : sharp.includes(l.personality) ? -10 : 0), 0)
  const party = (l: Person, id: string) => state.entities[id].parties.find((z) => z.id === l.partyId)
  const pa = party(p, a)
  const pb = party(q, b)
  const close = pa && pb ? 20 - (Math.abs(pa.ideology.economicLeft - pb.ideology.economicLeft) + Math.abs(pa.ideology.nationalism - pb.ideology.nationalism)) * 0.4 : 0
  return Math.round(clamp(chem + temper + close, -100, 100))
}
export const rapportWord = (v: number): string => (v >= 35 ? 'close' : v >= 12 ? 'good' : v > -12 ? 'businesslike' : v > -35 ? 'cool' : 'bad')

/** Monthly: a change at the top changes the country. */
export function advanceLeaders(r: Round): void {
  for (const e of r.alive) {
    const pw = powerOf(r.state, e.id)
    if (!pw) continue
    const p = leaderOf(r.state, e.id)
    if (!p || p.id === pw.leaderId) continue
    const first = pw.leaderId === null
    pw.leaderId = p.id
    if (first || e.isPlayerControlled) continue
    const before = doctrineFor(e)
    e.leaderBias = shiftOf(r.state, e, p)
    const after = doctrineFor(e)
    // A new course in a large country is worth a report.
    const big = Math.max(Math.abs(after.aggression - before.aggression), Math.abs(after.diplomacy - before.diplomacy)) >= 0.16
    if (!big || e.economy.gdpUsd < 3e11) continue
    const harder = after.aggression - before.aggression > 0.1 || after.diplomacy - before.diplomacy < -0.1
    careerNote(p, r.turn, harder ? 'Set a harder course in foreign policy' : 'Set a more conciliatory course in foreign policy')
    report(r, `${p.name} Sets ${harder ? 'a Harder' : 'a More Conciliatory'} Course for ${e.name}`, `${p.name}, ${p.title}, ${CHARACTER[p.personality]?.says ?? 'has other ideas'}. Diplomats expect ${e.name} to be ${harder ? 'more confrontational abroad' : 'easier to talk to'} than under the previous leader.`, [e.id], { category: 'politics', importance: 'medium', historyCategory: 'leadership', causes: ['A change of leader'], consequences: [harder ? 'A more assertive foreign policy' : 'More room for agreements'] })
  }
}
