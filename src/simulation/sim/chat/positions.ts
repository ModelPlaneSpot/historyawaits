import type { Chat, ChatView, War, WorldState } from '@/domain/schemas'
import { doctrineFor } from '@/igpt/doctrines'
import { isSanctioning } from '../../modules/diplomacy'
import { forcesOf, militaryStrength } from '../../modules/military'
import { occupiedIn } from '../../modules/peace'
import { mainFear } from '../agreements'
import { usdText } from '../civicOrders'
import { fossilShare } from '../climate'
import { clamp, hash01 } from '../ids'
import { opinionOf, stanceOn } from '../negotiation'
import { nameOf } from '../order/base'
import { membershipsOf } from '../organizations'
import { areAllied, atWarTogether, conductOf, memoriesOf, nearness, threatOf } from '../relations'
import { chatsOf } from './store'
import type { Matter } from './topic'

/** Where a government stands on a matter and what it can say for it. Every
 *  argument is a fact of the present world (key: so nobody repeats it). */
export interface Position { score: number; reason: string; side: string | null; facts: Fact[] }
export interface Fact { key: string; weight: number; text: string }

export const partiesOf = (w: War): string[] => [...w.attackerIds, ...w.defenderIds]
export const matterWar = (state: WorldState, m: { warId: string | null }): War | null => { const w = m.warId ? state.wars[m.warId] : null; return w?.active ? w : null }
/** Feeling plus doctrine and alliances, about -2 to 2. */
export function leaning(state: WorldState, id: string, x: string): number {
  if (id === x) return 2
  const d = doctrineFor(state.entities[id])
  return opinionOf(state, id, x) / 100 + ((d.rivals ?? []).includes(x) ? -0.45 : 0) + ((d.protects ?? []).includes(x) ? 0.45 : 0) + (areAllied(state, id, x) ? 0.35 : 0) + (atWarTogether(state, id, x) ? -1.2 : 0)
}
const pickFor = (id: string, l: string[]) => l[Math.floor(hash01(`${id}|${l[0]}`) * l.length)]
const pct = (v: number) => `${Math.abs(v).toFixed(1)}%`
const months = (ticks: number) => { const n = Math.max(1, Math.round(ticks / 10)); return n >= 24 ? `${Math.round(n / 12)} years` : `${n} month${n === 1 ? '' : 's'}` }

/** The side of a war a government is on, or null. */
export function sideIn(state: WorldState, id: string, w: War): { side: string | null; enemy: string; own: boolean; gap: number } {
  const [a, b] = [w.attackerIds[0], w.defenderIds[0]]
  if (w.attackerIds.includes(id)) return { side: a, enemy: b, own: true, gap: 2 }
  if (w.defenderIds.includes(id)) return { side: b, enemy: a, own: true, gap: 2 }
  // Whoever started it loses sympathy with those who care for the rules.
  const gap = leaning(state, id, a) - leaning(state, id, b) - (doctrineFor(state.entities[id]).diplomacy - 0.4) * 0.35
  return { side: gap > 0.3 ? a : gap < -0.3 ? b : null, enemy: gap > 0 ? b : a, own: false, gap }
}

export function positionOn(state: WorldState, chat: Chat, id: string, m: Matter): Position {
  const me = state.playerEntityId
  const e = state.entities[id]
  const d = doctrineFor(e)
  const noise = hash01(`${id}|${m.subject}|${m.warId ?? m.ids.join()}|${chat.id}`)
  const war = matterWar(state, m)
  const s = war ? sideIn(state, id, war) : null
  let score = 0
  let reason = ''
  const st = (p: Parameters<typeof stanceOn>[2]) => { const v = stanceOn(state, id, p, noise); score = v.score; reason = v.reason }
  if (m.aim === 'press' && m.targetId) {
    if (m.targetId === id) { score = -1.2; reason = 'would be the target' } else st({ kind: 'sanctions', proposerId: me, targetId: m.targetId })
  } else if (m.aim === 'help' && m.targetId) {
    const enemy = war ? (war.attackerIds.includes(m.targetId) ? war.defenderIds[0] : war.attackerIds[0]) : null
    score = m.targetId === id ? 1.2 : leaning(state, id, m.targetId) * 0.8 - (enemy ? leaning(state, id, enemy) * 0.4 : 0) - (d.neutral ? 0.25 : 0) + (noise - 0.5) * 0.15
    reason = score > 0 ? 'wants to help' : 'sees no reason to take that side'
  } else if (war && (m.aim === 'calm' || m.subject === 'war')) st({ kind: 'ceasefire', proposerId: me, sideA: war.attackerIds, sideB: war.defenderIds })
  else switch (m.subject) {
    case 'sanctions': { const x = m.ids[0]; if (x && x !== id) st({ kind: 'sanctions', proposerId: me, targetId: x }); else { score = (d.sanctionsUse - 0.45) * 0.9; reason = 'its own experience with sanctions' } break }
    case 'trade': st({ kind: 'tariff_cut', proposerId: me }); break
    case 'climate': st({ kind: 'climate', proposerId: me }); break
    case 'nuclear': case 'arms': st({ kind: 'arms_control', proposerId: me }); if (m.subject === 'nuclear') score += forcesOf(e).warheads > 0 ? -0.2 : 0.2; break
    case 'aid': st({ kind: 'aid', proposerId: me }); break
    case 'border': st({ kind: 'border', proposerId: me, partyIds: m.ids.length ? m.ids : [me, id] }); break
    case 'crisis': { const [a, b] = m.ids; score = a && b && a !== id && b !== id ? 0.15 + (d.diplomacy - 0.5) * 0.8 - Math.abs(leaning(state, id, a) - leaning(state, id, b)) * 0.3 : 0.1 + (d.diplomacy - 0.5) * 0.5; reason = 'wants the crisis contained'; break }
    case 'energy': { const r = e.economy.resources; score = Math.max(r.oil ?? 0, r.naturalGas ?? 0) > 60 ? -0.1 + leaning(state, id, me) * 0.3 : 0.3; reason = score > 0 ? 'needs secure supplies' : 'earns its living with exports'; break }
    case 'migration': { const n = e.parties.find((p) => p.ruling)?.ideology.nationalism ?? 50; score = 0.25 - (n - 45) / 70; reason = score > 0 ? 'would share the burden' : 'will not take in more people'; break }
    case 'health': case 'terror': score = 0.35 + leaning(state, id, me) * 0.25; reason = 'a common danger'; break
    case 'technology': score = 0.15 + leaning(state, id, me) * 0.6; reason = score > 0 ? 'would gain from it' : 'fears for its know-how'; break
    default: st({ kind: 'security', proposerId: me })
  }
  // A proposal is also judged by who makes it.
  if (m.ask === 'proposal' && !s?.own) score += clamp(opinionOf(state, id, me) / 400, -0.2, 0.2)
  const calmed = chat.marks[`compromise|${m.subject}`]
  if (calmed != null && state.turn - calmed < 30 && Math.abs(score) < 0.4) score += 0.1
  return { score: clamp(score, -1.5, 1.5), reason, side: s?.side ?? null, facts: factsFor(state, chat, id, m, score) }
}
export const viewOf = (score: number): ChatView['view'] => (score > 0.12 ? 'for' : score < -0.12 ? 'against' : 'open')

export function factsFor(state: WorldState, chat: Chat, id: string, m: Matter, score: number): Fact[] {
  const out: Fact[] = []
  const e = state.entities[id]
  const n = state.sim!.nations[id]
  const d = doctrineFor(e)
  const N = (x: string) => nameOf(state, x)
  const add = (key: string, weight: number, text: string) => out.push({ key, weight, text })
  const war = matterWar(state, m)
  const about = [...new Set([...(m.targetId ? [m.targetId] : []), ...m.ids])].filter((x) => x !== id && state.entities[x])
  if (war) {
    const s = sideIn(state, id, war)
    const [a, b] = [war.attackerIds[0], war.defenderIds[0]]
    const mine = war.attackerIds.includes(id) ? war.warScore : -war.warScore
    const held = occupiedIn(state, war)
    if (s.own) {
      if (war.defenderIds.includes(id)) add('own:attacked', 5, `It was ${N(a)} that attacked us, and that must not be forgotten in this discussion.`)
      else add('own:reasons', 4, 'We went to war for reasons that we have set out openly, and those reasons have not disappeared.')
      if (mine < -15) add('own:losing', 4, 'Our people are paying a terrible price, and every week counts.')
      if (mine > 20) add('own:winning', 4, 'The situation at the front is in our favour, and any agreement will have to reflect that.')
      const lost = held.filter((r) => r.countryId === id).length
      if (lost) add('own:occupied', 6, `${lost === 1 ? `${held.find((r) => r.countryId === id)!.name} is` : `${lost} of our regions are`} under foreign occupation. No settlement can pass over that.`)
      if ((war.aid ?? []).some((x) => x.toId === id)) add('own:aid', 1, 'We thank those who have helped us. We know who they are, and who they are not.')
    } else {
      const near = Math.max(nearness(e, state.entities[a]), nearness(e, state.entities[b]))
      if (near === 1) add('war:near', 4, `This war is being fought close to us. We would be the first to feel it if it spread.`)
      if (held.length && (d.expansionism ?? 0.3) < 0.55) add('war:borders', 3, `${held.length === 1 ? 'A region is' : `${held.length} regions are`} under occupation today. Borders must not be redrawn by force.`)
      if (state.turn - war.startTurn > 25 || war.startTurn <= 0) add('war:length', 1.5, `After ${war.startTurn <= 0 ? 'years' : months(state.turn - war.startTurn)} of fighting, ${Math.abs(war.warScore) < 20 ? 'neither side is close to a decision' : `${N(war.warScore > 0 ? a : b)} has the upper hand, but the war is not over`}.`)
      const strong = [a, b].find((x) => forcesOf(state.entities[x]).warheads > 0)
      if (strong) add('war:nuclear', 2.5, `${N(strong)} is a nuclear power. Nobody here can want this to get out of hand.`)
      if (d.neutral) add('war:neutral', 4, `We are neutral, and that is exactly why we can offer ${e.capital} as a place to meet.`)
      if (s.side) add('war:side', 3, areAllied(state, id, s.side) ? `${N(s.side)} is our ally. Our commitments are not up for discussion.` : `We do not hide that ${N(s.side)} has our sympathy.`)
      else add('war:both', 1.5, `We have relations with both ${N(a)} and ${N(b)}, and we mean to keep them.`)
    }
  }
  const inWar = !!war && partiesOf(war).includes(id)
  for (const x of about.slice(0, 3)) {
    const X = N(x)
    const partner = n?.trade.importPartners.includes(x)
    if (partner) add(`trade:${x}`, 3, `${X} is one of our most important suppliers. We cannot ignore what a break would cost our own people.`)
    else if (n?.trade.exportPartners?.includes(x)) add(`export:${x}`, 2.5, `Many of our companies sell to ${X}, and thousands of jobs depend on it.`)
    if (!war && areAllied(state, id, x)) add(`ally:${x}`, 3, `${X} is our ally, and we speak with allies before we speak about them.`)
    if ((d.rivals ?? []).includes(x)) add(`rival:${x}`, 3, `We have watched ${X} for a long time, and nothing it has done surprises us.`)
    if ((d.protects ?? []).includes(x)) add(`protects:${x}`, 3, `The security of ${X} matters to our own.`)
    if (isSanctioning(state, id, x)) add(`sanc:${x}`, 2.5, `We already have sanctions in force against ${X}.`)
    const th = threatOf(state, id, x)
    if (!inWar && th.value >= 45 && nearness(e, state.entities[x]) >= 0.75) add(`threat:${x}`, 3.5, `We live next to ${X}, and ${th.why[0] ?? 'we take it seriously'}.`)
    const mem = memoriesOf(state, id, x)[0]
    if (mem && Math.abs(mem.weight) >= 4) add(`mem:${x}`, 3, `${mem.weight > 0 ? 'We remember' : 'We have not forgotten'} that ${X} ${mem.text[0].toLowerCase()}${mem.text.slice(1)}.`)
    if (conductOf(state, x).aggression > 35) add(`aggr:${x}`, 2, `${X} has used force too often in recent years for anyone to look away.`)
  }
  const c = e.economy
  switch (m.subject) {
    case 'trade':
      add('eco:growth', 2.5, c.growthRatePct < 1 ? `Our economy is ${c.growthRatePct < 0 ? `shrinking by ${pct(c.growthRatePct)} a year` : `growing by only ${pct(c.growthRatePct)} a year`}. ${pickFor(id, ['We need open markets, not new barriers.', 'Every obstacle to our exports costs jobs that we cannot spare.', 'Trade is the cheapest stimulus there is.', 'We cannot afford a tariff war with anybody.'])}` : `Our economy is growing by ${pct(c.growthRatePct)} a year, and trade has a large part in that.`)
      if ((n?.trade.tariffPct ?? 0) > 9) add('eco:tariff', 3, `Our tariffs average ${pct(n.trade.tariffPct)}. They protect industries that could not yet stand on their own.`)
      if (c.inflationPct > 7) add('eco:prices', 3, `With inflation at ${pct(c.inflationPct)}, our first duty is to keep food and fuel affordable.`)
      if (c.debtToGdpPct > 95) add('eco:debt', 2, `Our debt stands at ${Math.round(c.debtToGdpPct)}% of our economy. That leaves little room for promises.`)
      break
    case 'climate': {
      if (n?.climate) add('cli:co2', n.climate.co2Mt > 800 ? 3 : 1.6, `${pickFor(id, ['We emit', 'Our country puts out', 'Our share is'])} about ${Math.round(n.climate.co2Mt).toLocaleString('en-US')} million tonnes of CO2 a year${n.climate.netZeroYear ? `, and we have set ${n.climate.netZeroYear} as the year for net zero` : ''}.`)
      if (n) { const f = fossilShare(n); add('cli:power', 2, f > 0.55 ? `${Math.round(f * 100)}% of our electricity still comes from fossil fuel. ${pickFor(id, ['We cannot change that overnight.', 'Replacing those plants takes money and years.', 'If we switched them off tomorrow, our cities would go dark.'])}` : `Only ${Math.round(f * 100)}% of our electricity comes from fossil fuel, so we know that it can be done.`) }
      if (d.economicFocus > 0.6) add('cli:industry', 1.8, pickFor(id, ['Our factories compete with countries that have no such rules. A target must not drive them away.', 'Clean technology is also a market, and we intend to sell in it.']))
      if (state.entities[id].latlng && Math.abs(state.entities[id].latlng[0]) < 25) add('cli:heat', 2.4, 'We already live with heat and storms that others only read about.')
      if (c.gdpPerCapitaUsd < 8000) add('cli:poor', 3.5, 'Those who caused most of the problem should pay most of the bill. We still have millions to lift out of poverty.')
      break
    }
    case 'nuclear': { const w = forcesOf(e).warheads; add('nuc:own', 3, w > 0 ? 'Our own weapons exist to prevent a war, not to fight one.' : 'We have no nuclear weapons, and we want a world in which nobody feels the need for them.'); break }
    case 'arms': add('arms:spend', 2.5, `We spend ${pct(c.militarySpendingPctOfGdp)} of our economy on defence. ${score > 0 ? 'We would gladly spend less if others did.' : 'That is what our situation demands.'}`); break
    case 'energy': { const r = c.resources; const rich = Math.max(r.oil ?? 0, r.naturalGas ?? 0) > 60; add('energy:own', 3, rich ? 'Oil and gas pay for our schools and hospitals. We will be a reliable supplier, at a fair price.' : 'We depend on energy from abroad, and every shock reaches our households within weeks.'); break }
    case 'aid': add('aid:self', 2.5, c.gdpPerCapitaUsd > 30000 ? `We already do our part, and our budget is under strain${c.debtToGdpPct > 80 ? ` with a debt of ${Math.round(c.debtToGdpPct)}% of our economy` : ''}.` : 'We know from our own experience what help at the right moment can do.'); break
    case 'migration': add('mig:self', 2.5, e.population.unrest > 45 ? 'The mood in our country is tense, and we cannot ask too much of our people.' : 'We can organize this if the burden is shared fairly.'); break
    case 'health': add('health:self', 2, 'No border has ever stopped a disease. Early warnings and shared vaccines cost far less than a crisis.'); break
    case 'terror': add('terror:self', 2, 'Terrorist groups work across borders. Our services will have to do the same.'); break
    case 'technology': add('tech:self', 2, e.military.techLevel >= 70 ? 'We have something to offer here, and we will want to know who gets access to it.' : 'We do not want to be left behind while others set the rules.'); break
    default:
  }
  if (['security', 'general', 'crisis', 'border', 'arms'].includes(m.subject)) {
    const f = mainFear(state, id)
    if (f && f.value >= 38) add('fear', 3, `Our own concern is ${N(f.id)}: ${threatOf(state, id, f.id).why[0] ?? 'its intentions are unclear'}.`)
    const o = membershipsOf(state, id).find((x) => x.kind === 'defense')
    if (o) add('org', 1.5, `For us, ${o.abbrev} remains the foundation of our security.`)
    if (d.neutral) add('neutral', 3, 'We remain neutral, and we judge every proposal by that.')
    const ratio = militaryStrength(state.entities[state.playerEntityId]) / Math.max(1, militaryStrength(e))
    if (ratio > 12) add('small', 2, 'We are a small country. Rules protect us better than weapons ever could.')
  }
  // What it said about the same matter elsewhere still holds.
  const before = Object.values(chatsOf(state)).find((x) => x.id !== chat.id && x.views[id] && x.views[id].subject === m.subject && x.views[id].ids.join() === m.ids.join() && state.turn - x.views[id].turn < 240)
  if (before && before.views[id].view === viewOf(score) && m.subject !== 'general') add('before', 3.5, `We told you so when we last spoke about this, and our position has not changed.`)
  if (m.aim === 'press' && m.targetId && m.targetId !== id) {
    if (c.growthRatePct < 0.8) add('press:cost', 2.5, `Our own economy is ${c.growthRatePct < 0 ? 'shrinking' : 'barely growing'}. We will have to explain to our people why they should bear this as well.`)
    else if (score > 0) add('press:able', 1.8, 'It will cost us something too. We are prepared to carry our part of it.')
    if (score > 0.3) add('press:law', 1.6, pickFor(id, ['If this has no consequences, others will draw their own conclusions.', 'Rules that nobody enforces are not rules.', 'Silence would be understood as consent.']))
    if (score < -0.1) add('press:talk', 1.6, pickFor(id, ['Whoever wants a solution must be able to pick up the telephone.', 'We have seen where isolation leads, and it was never to peace.', 'We do not take part in campaigns against single countries.']))
  }
  if (m.aim === 'help' && m.targetId && m.targetId !== id && score > 0.1) add('help:self', 2, c.gdpPerCapitaUsd > 25000 ? `We can help with money and equipment. An economy of ${usdText(c.gdpUsd)} can do more than speak.` : 'We cannot give much, but what we can give, we will.')
  return out.sort((x, y) => y.weight - x.weight)
}
