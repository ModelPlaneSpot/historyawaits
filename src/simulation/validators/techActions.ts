import type { StructuredAction, WorldState } from '@/domain/schemas'
import { PUBLIC_SHARE_OF_RESEARCH } from '../sim/budget'
import { canResearch, effectSummary, knownShares, monthsToFinish, researchPerMonthB, setResearch, techCostB } from '../sim/research'
import { MISSIONS, findMission, launchProvider, missionCost, missionOdds, missionProblem, startMission } from '../sim/space'
import { TECHS, TECH_BY_ID, findTech } from '../sim/techTree'
import type { ValidationResult } from './actionValidator'
import { withSim } from './simActions'

/** Orders of the research and space systems (sim/research.ts, sim/space.ts). */
export function validateTechAction(state: WorldState, a: StructuredAction, turn: number): ValidationResult | null {
  switch (a.action) {
    case 'start_research':
      return validateStartResearch(state, a.actor, a.note, a.quantity, turn)
    case 'set_research_budget':
      return validateResearchBudget(state, a.actor, a.percent, a.note)
    case 'found_space_agency':
      return validateFoundSpaceAgency(state, a.actor, a.note)
    case 'set_space_budget':
      return validateSpaceBudget(state, a.actor, a.percent, a.note)
    case 'launch_space_mission':
      return validateLaunchMission(state, a.actor, a.note, turn)
    default:
      return null
  }
}

const usd = (v: number) => (Math.abs(v) >= 1e12 ? `$${(v / 1e12).toFixed(2)} trillion` : Math.abs(v) >= 1e9 ? `$${(v / 1e9).toFixed(1)} billion` : `$${Math.round(v / 1e6)} million`)
const months = (m: number) => (!Number.isFinite(m) ? 'never at the current budget' : m >= 24 ? `about ${(m / 12).toFixed(1)} years` : `about ${m} months`)

function validateStartResearch(state: WorldState, actorId: string, note: string | null, quantity: number | null, turn: number): ValidationResult {
  const t = findTech(note)
  if (!t) return { ok: false, message: `Research what? For example "research quantum computing", "research fusion power" or "research drone swarms". There are ${TECHS.length} technologies in the Research tab.` }
  const sim = (state.sim ? state : withSim(state, () => {})).sim!
  const n = sim.nations[actorId]
  const e = state.entities[actorId]
  if (n.tech.done.includes(t.id)) return { ok: false, message: `${e.name} already has ${t.name.toLowerCase()}.` }
  if (!canResearch(n, t)) {
    const missing = t.prereqs.filter((p) => !n.tech.done.includes(p)).map((p) => TECH_BY_ID[p]?.name ?? p)
    return { ok: false, message: `${t.name} builds on ${missing.join(' and ')}, which ${e.name} has not developed yet. Research ${missing.length > 1 ? 'those' : 'that'} first.` }
  }
  const extra = quantity && quantity > 0 ? quantity : 0
  if (extra > e.economy.treasuryUsd) return { ok: false, message: `An extra ${usd(extra)} for research is more than the treasury holds (${usd(e.economy.treasuryUsd)}).` }
  let eta = 0
  let cost = 0
  const next = withSim(state, (d) => {
    const dn = d.sim!.nations[actorId]
    setResearch(dn, t.id, turn, true)
    if (extra > 0) {
      dn.tech.current!.progress += extra / 1e9
      d.entities[actorId].economy.treasuryUsd -= extra
    }
    const shares = knownShares(d)
    cost = techCostB(t, shares)
    eta = monthsToFinish(d.entities[actorId], dn, t, shares)
  })
  const shares = knownShares(state)
  const holders = Object.values(state.sim?.nations ?? {}).filter((x) => x.tech.done.includes(t.id)).length
  return {
    ok: true,
    state: next,
    message: `${e.name}'s research effort now goes to ${t.name.toLowerCase()} (${t.description[0].toLowerCase()}${t.description.slice(1, -1)}). It needs about $${cost}B of research${holders ? ` -- cheaper because ${holders} ${holders === 1 ? 'country already has' : 'countries already have'} it (${Math.round((shares[t.id] ?? 0) * 100)}% of the world economy)` : ', and no country has it yet'}. At the current research budget (${n.tech.budgetPctGdp.toFixed(1)}% of GDP, $${researchPerMonthB(e, n).toFixed(1)}B a month) it should be ready in ${months(eta)}${extra ? `, sooner thanks to the extra ${usd(extra)}` : ''}. When complete: ${effectSummary(t).join('; ') || 'prestige'}.`,
  }
}

function validateResearchBudget(state: WorldState, actorId: string, percent: number | null, note: string | null): ValidationResult {
  const e = state.entities[actorId]
  const cur = state.sim?.nations[actorId]?.tech.budgetPctGdp ?? 1
  let pct = percent
  if (pct == null && /double/.test(note ?? '')) pct = cur * 2
  if (pct == null && /halve|half/.test(note ?? '')) pct = cur / 2
  if (pct == null || !Number.isFinite(pct)) return { ok: false, message: `To what level? National research spending is ${cur.toFixed(1)}% of GDP; for example "raise research spending to 4% of GDP".` }
  const next = Math.round(Math.max(0.1, Math.min(8, pct)) * 100) / 100
  if (Math.abs(next - cur) < 0.01) return { ok: false, message: `Research spending is already ${cur.toFixed(1)}% of GDP.` }
  const publicCost = ((next - cur) / 100) * e.economy.gdpUsd * PUBLIC_SHARE_OF_RESEARCH
  const out = withSim(state, (d) => {
    d.sim!.nations[actorId].tech.budgetPctGdp = next
  })
  return {
    ok: true,
    state: out,
    message: `National research spending ${next > cur ? 'rises' : 'falls'} from ${cur.toFixed(1)}% to ${next.toFixed(1)}% of GDP. The public share (${Math.round(PUBLIC_SHARE_OF_RESEARCH * 100)}%; the rest is business R&D the government encourages through grants and tax credits) ${publicCost > 0 ? 'costs' : 'saves'} the budget about ${usd(Math.abs(publicCost))} a year, and research ${next > cur ? 'speeds up' : 'slows down'} in proportion from next month.`,
  }
}

function validateFoundSpaceAgency(state: WorldState, actorId: string, note: string | null): ValidationResult {
  const e = state.entities[actorId]
  const n = state.sim?.nations[actorId]
  if (n?.space.agency) return { ok: false, message: `${e.name} already has a space agency: ${n.space.agency}.` }
  const cost = Math.max(0.1e9, e.economy.gdpUsd * 0.0003)
  if (e.economy.treasuryUsd < cost) return { ok: false, message: `Founding a space agency costs about ${usd(cost)}, more than the treasury holds.` }
  const name = note?.trim() ? note.trim().replace(/\b\w/g, (c) => c.toUpperCase()) : `${e.name} Space Agency`
  const out = withSim(state, (d) => {
    const s = d.sim!.nations[actorId].space
    s.agency = name
    s.budgetPctGdp = Math.max(s.budgetPctGdp, 0.02)
    s.fundUsd = 0
    d.entities[actorId].economy.treasuryUsd -= cost
  })
  const sites = out.sim!.nations[actorId].infra.launchSites
  const provider = sites ? null : launchProvider(out, actorId)
  return {
    ok: true,
    state: out,
    message: `${name} is founded, with ${usd(cost)} to set it up and a budget of 0.02% of GDP (${usd(e.economy.gdpUsd * 0.0002)} a year; change it with "set the space budget to 0.1% of GDP"). Half of the budget runs the agency, the other half builds up a fund for missions. ${sites ? `${e.name} has ${sites} launch site${sites > 1 ? 's' : ''} of its own.` : provider ? `With no launch site of its own, ${e.name} will buy launches from ${state.entities[provider].name} (30% dearer) until it builds a spaceport.` : 'It has no launch site, and no friendly country sells launches.'} First missions within reach: ${MISSIONS.filter((m) => !m.tech).slice(0, 4).map((m) => m.name.toLowerCase()).join(', ')}.`,
  }
}

function validateSpaceBudget(state: WorldState, actorId: string, percent: number | null, note: string | null): ValidationResult {
  const e = state.entities[actorId]
  const s = state.sim?.nations[actorId]?.space
  if (!s?.agency) return { ok: false, message: `${e.name} has no space agency yet. Found one first ("found a national space agency").` }
  let pct = percent
  if (pct == null && /double/.test(note ?? '')) pct = s.budgetPctGdp * 2
  if (pct == null && /halve|half/.test(note ?? '')) pct = s.budgetPctGdp / 2
  if (pct == null || !Number.isFinite(pct)) return { ok: false, message: `To what level? The space budget is ${s.budgetPctGdp.toFixed(2)}% of GDP (NASA's is about 0.11% of US GDP).` }
  const next = Math.round(Math.max(0, Math.min(1.5, pct)) * 1000) / 1000
  if (Math.abs(next - s.budgetPctGdp) < 0.001) return { ok: false, message: `The space budget is already ${next}% of GDP.` }
  const delta = ((next - s.budgetPctGdp) / 100) * e.economy.gdpUsd
  const out = withSim(state, (d) => {
    d.sim!.nations[actorId].space.budgetPctGdp = next
  })
  return {
    ok: true,
    state: out,
    message: `The budget of ${s.agency} ${next > s.budgetPctGdp ? 'rises' : 'falls'} from ${s.budgetPctGdp.toFixed(2)}% to ${next.toFixed(2)}% of GDP, ${delta > 0 ? 'an extra' : 'a saving of'} ${usd(Math.abs(delta))} a year. Half goes to the missions fund, now ${usd(state.sim!.nations[actorId].space.fundUsd ?? 0)}.`,
  }
}

function validateLaunchMission(state: WorldState, actorId: string, note: string | null, turn: number): ValidationResult {
  const m = findMission(note)
  const e = state.entities[actorId]
  if (!m) return { ok: false, message: `Which mission? For example "launch a communications satellite", "launch a spy satellite", "send a probe to Mars", "send astronauts to the Moon". The Space tab lists them all.` }
  const sim = (state.sim ? state : withSim(state, () => {})).sim!
  const n = sim.nations[actorId]
  const problem = missionProblem(state, e, n, m)
  if (problem) return { ok: false, message: problem }
  const cost = missionCost(n, m)
  const fromFund = Math.min(n.space.fundUsd ?? 0, cost)
  const odds = missionOdds(e, n, m)
  const provider = n.infra.launchSites > 0 ? null : launchProvider(state, actorId)
  const out = withSim(state, (d) => {
    startMission(d, d.entities[actorId], d.sim!.nations[actorId], m, turn)
  })
  return {
    ok: true,
    state: out,
    message: `${n.space.agency} begins the ${m.name.toLowerCase()} mission: ${m.description[0].toLowerCase()}${m.description.slice(1)} It costs ${usd(cost)}${fromFund > 0 ? ` (${usd(fromFund)} from the space fund${cost > fromFund ? `, ${usd(cost - fromFund)} from the treasury` : ''})` : ', from the treasury'}${provider ? `, including a launch bought from ${state.entities[provider].name}` : ''}, and takes ${months(m.months)}. Engineers put the chance of success at ${Math.round(odds * 100)}%.`,
  }
}
