import type { CoalitionDemand, CoalitionTalks, PoliticalParty, Portfolio, WorldEntity, WorldState } from '@/domain/schemas'
import { changeLine } from './lines'
import { clamp, hash01, round } from '../ids'
import { ideologyDistance } from '../parties'
import { appointMinister, minister, portfolioTitle } from '../people'
import { orderOf, tell } from './base'

/**
 * After an election without a majority in the player's country, parties
 * bargain: each possible partner wants a ministry and a policy. Until the
 * player chooses, the natural partners govern as caretakers.
 */
export const POLICY: Record<CoalitionDemand['policy'], { name: string; does: string }> = {
  welfare: { name: 'more social spending', does: 'welfare spending up by 0.3% of GDP' },
  tax_cut: { name: 'lower taxes', does: 'taxes down by one point' },
  borders: { name: 'stricter immigration', does: 'fewer immigrants are let in' },
  climate: { name: 'clean energy and transport', does: 'public works spending up by 0.25% of GDP' },
  education: { name: 'better schools', does: 'education spending up by 0.25% of GDP' },
  defence: { name: 'a stronger army', does: 'defence spending up by 0.2% of GDP' },
}
function wishes(e: WorldEntity, p: PoliticalParty, turn: number): CoalitionDemand {
  const i = p.ideology
  const policy: CoalitionDemand['policy'] = i.nationalism > 70 ? 'borders' : i.economicLeft > 68 ? 'welfare' : i.socialLiberal > 72 ? 'climate' : i.economicLeft < 36 ? 'tax_cut' : i.nationalism > 58 ? 'defence' : 'education'
  const want: Record<CoalitionDemand['policy'], Portfolio[]> = { borders: ['interior', 'justice'], welfare: ['health', 'economy'], climate: ['energy', 'foreign'], tax_cut: ['finance', 'economy'], defence: ['defense', 'interior'], education: ['education', 'foreign'] }
  return { partyId: p.id, policy, ministry: want[policy][hash01(`${e.id}|${p.id}|${turn}|seat`) < 0.6 ? 0 : 1] }
}
export function offerCoalitions(state: WorldState, e: WorldEntity, lead: PoliticalParty, turn: number): void {
  if (!e.isPlayerControlled || !state.sim) return
  const seats = state.sim.nations[e.id].politics.seats
  const mine = seats[lead.id] ?? 0
  const others = e.parties.filter((p) => p.id !== lead.id && (seats[p.id] ?? 0) >= 2).sort((a, b) => ideologyDistance(lead, a) - ideologyDistance(lead, b)).slice(0, 6)
  if (mine > 50 || others.length < 2) return
  const sets: PoliticalParty[][] = []
  for (let m = 1; m < 1 << others.length; m++) {
    const set = others.filter((_, i) => m & (1 << i))
    if (set.length > 4 || mine + set.reduce((a, p) => a + (seats[p.id] ?? 0), 0) <= 50) continue
    // No passengers: every partner must be needed.
    if (set.some((p) => mine + set.reduce((a, q) => a + (q === p ? 0 : (seats[q.id] ?? 0)), 0) > 50)) continue
    sets.push(set)
  }
  const strain = (s: PoliticalParty[]) => s.reduce((a, p) => a + ideologyDistance(lead, p), 0) / s.length + s.length * 12
  const best = sets.sort((a, b) => strain(a) - strain(b)).slice(0, 3)
  if (!best.length) return
  const used = (l: PoliticalParty[]) => { const taken = new Set<string>(); return l.map((p) => { const w = wishes(e, p, turn); if (taken.has(w.ministry)) w.ministry = (['justice', 'science', 'health', 'economy', 'foreign'] as Portfolio[]).find((x) => !taken.has(x))!; taken.add(w.ministry); return w }) }
  const t: CoalitionTalks = { leadId: lead.id, turn, dueTurn: turn + 20, chosen: null, options: [...best.map((s, i) => ({ id: `C${i + 1}`, partners: s.map((p) => p.id), seats: round(mine + s.reduce((a, p) => a + (seats[p.id] ?? 0), 0), 1), demands: used(s) })), { id: 'M', partners: [], seats: round(mine, 1), demands: [] }] }
  orderOf(state).coalition = t
  tell(state, turn, `Coalition Talks Begin in ${e.name}`, `${lead.name} won ${mine.toFixed(1)}% of the seats and needs partners. ${best.length > 1 ? `${best.length} majorities are possible` : 'One majority is possible'}. You can choose with whom to govern, and at what price, on the Politics page.`, [e.id], { category: 'politics', importance: 'major', historyCategory: 'election', causes: ['No party has a majority'], consequences: ['A caretaker government until talks are over'] })
}
export const talksOpen = (state: WorldState): CoalitionTalks | null => { const t = state.sim?.order?.coalition; return t && !t.chosen ? t : null }

export function chooseCoalition(state: WorldState, id: string, optionId: string, turn: number): string {
  const t = orderOf(state).coalition!
  const e = state.entities[id]
  const n = state.sim!.nations[id]
  const o = t.options.find((x) => x.id === optionId) ?? t.options[0]
  t.chosen = o.id
  const nm = (p: string) => e.parties.find((x) => x.id === p)?.name ?? p
  n.politics.coalition = [t.leadId, ...o.partners]
  const done: string[] = []
  for (const d of o.demands) {
    appointMinister(state, e, d.ministry, turn, { reason: 'the coalition agreement', outgoingStatus: 'retired' })
    const m = minister(state, id, d.ministry)
    if (m) m.partyId = d.partyId
    if (d.policy === 'welfare') changeLine(state, id, 'welfare', 0.3)
    else if (d.policy === 'climate') changeLine(state, id, 'infrastructure', 0.25)
    else if (d.policy === 'education') changeLine(state, id, 'education', 0.25)
    else if (d.policy === 'tax_cut') e.economy.taxRatePct = round(Math.max(5, e.economy.taxRatePct - 1), 1)
    else if (d.policy === 'defence') e.economy.militarySpendingPctOfGdp = round(e.economy.militarySpendingPctOfGdp + 0.2, 2)
    else if (n.society) n.society.immigrationPolicy = Math.round(clamp(n.society.immigrationPolicy - 12, 0, 100))
    done.push(`${nm(d.partyId)} gets the post of ${portfolioTitle(id, d.ministry)} and ${POLICY[d.policy].name}`)
  }
  const lead = e.parties.find((p) => p.id === t.leadId)!
  const gap = o.partners.length ? o.partners.reduce((a, p) => a + ideologyDistance(lead, e.parties.find((x) => x.id === p)!), 0) / o.partners.length : 0
  n.politics.decisionMood = clamp(n.politics.decisionMood + (gap > 90 ? -3 : 2), -20, 20)
  e.government.stability = clamp(e.government.stability + (!o.partners.length ? -5 : gap > 90 ? -2 : 2), 0, 100)
  const text = o.partners.length ? `${lead.name} governs with ${o.partners.map(nm).join(' and ')} and ${o.seats}% of the seats. ${done.join('. ')}.` : `${lead.name} governs alone with ${o.seats}% of the seats and must find votes for every law.`
  tell(state, turn, `New Government Formed in ${e.name}`, text, [id], { category: 'politics', importance: 'major', historyCategory: 'government', causes: ['The election result'], consequences: done.length ? done : ['Every law needs votes from outside'] })
  return text
}
export function advanceCoalition(state: WorldState, turn: number): void {
  const t = talksOpen(state)
  if (t && turn >= t.dueTurn) chooseCoalition(state, state.playerEntityId, t.options[0].id, turn)
}
