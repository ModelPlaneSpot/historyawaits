import type { StructuredAction, WorldState } from '@/domain/schemas'
import { pushNews } from '../modules/news'
import { applyCrisisResponse, crisisOptions, findCrisis, ladderStage } from '../sim/crises'
import { hash01 } from '../sim/ids'
import { OPS, findOp, maxOps, opCost, opOdds, opProblem, startOp } from '../sim/intel'
import type { ValidationResult } from './actionValidator'
import { withSim } from './simActions'

/** Orders of the intelligence and crisis systems (sim/intel.ts, sim/crises.ts). */
export function validateIntelAction(state: WorldState, a: StructuredAction, turn: number): ValidationResult | null {
  switch (a.action) {
    case 'found_intel_agency':
      return validateFoundAgency(state, a.actor, a.note)
    case 'set_intel_budget':
      return validateIntelBudget(state, a.actor, a.percent, a.note)
    case 'intel_operation':
      return validateOperation(state, a.actor, a.note, a.target, turn)
    case 'crisis_response':
      return validateCrisisResponse(state, a.actor, a.note, a.target, turn)
    default:
      return null
  }
}

const usd = (v: number) => (Math.abs(v) >= 1e9 ? `$${(v / 1e9).toFixed(1)} billion` : `$${Math.max(1, Math.round(v / 1e6))} million`)
const simOf = (state: WorldState) => (state.sim ? state : withSim(state, () => {})).sim!

function validateFoundAgency(state: WorldState, actorId: string, note: string | null): ValidationResult {
  const e = state.entities[actorId]
  const n = simOf(state).nations[actorId]
  if (n.intel.agency) return { ok: false, message: `${e.name} already has an intelligence service: ${n.intel.agency}.` }
  const name = note?.trim() ? note.trim().replace(/\b\w/g, (c) => c.toUpperCase()) : `${e.name} National Intelligence Service`
  const budget = Math.max(5e6, e.economy.gdpUsd * 0.0004)
  const out = withSim(state, (d) => {
    const i = d.sim!.nations[actorId].intel
    i.agency = name
    i.budgetUsd = Math.round(budget)
  })
  return { ok: true, state: out, message: `${e.name} has founded the ${name} with a budget of ${usd(budget)} a year (0.04% of GDP). It will start building a picture of the countries that matter to ${e.name} within months.` }
}

function validateIntelBudget(state: WorldState, actorId: string, percent: number | null, note: string | null): ValidationResult {
  const e = state.entities[actorId]
  const n = simOf(state).nations[actorId]
  if (!n.intel.agency) return { ok: false, message: `${e.name} has no intelligence service yet. Order "found an intelligence agency" first.` }
  const cur = n.intel.budgetUsd
  const curPct = (cur / e.economy.gdpUsd) * 100
  let next = percent != null ? (percent / 100) * e.economy.gdpUsd : null
  if (next == null && /double/.test(note ?? '')) next = cur * 2
  if (next == null && /halve|half/.test(note ?? '')) next = cur / 2
  if (next == null || !Number.isFinite(next)) return { ok: false, message: `To what level? ${n.intel.agency} gets ${usd(cur)} a year (${curPct.toFixed(2)}% of GDP); for example "raise the intelligence budget to 0.2% of GDP".` }
  next = Math.round(Math.max(1e6, Math.min(e.economy.gdpUsd * 0.01, next)))
  const out = withSim(state, (d) => { d.sim!.nations[actorId].intel.budgetUsd = next! })
  return { ok: true, state: out, message: `${n.intel.agency}'s budget is now ${usd(next)} a year (${((next / e.economy.gdpUsd) * 100).toFixed(2)}% of GDP, was ${usd(cur)}). More money means deeper coverage of foreign countries, up to ${maxOps({ ...n, intel: { ...n.intel, budgetUsd: next } })} operations at once and better counter-intelligence.` }
}

function validateOperation(state: WorldState, actorId: string, note: string | null, target: string | null, turn: number): ValidationResult {
  const e = state.entities[actorId]
  const sim = simOf(state)
  const n = sim.nations[actorId]
  const kind = findOp(note)
  if (!kind) return { ok: false, message: `Which operation? ${Object.values(OPS).map((o) => o.name.toLowerCase()).join(', ')}. For example "spy on Iran" or "launch a cyber attack on Russia".` }
  const tgt = kind === 'counterintel' ? null : target
  const probe = { ...state, sim } as WorldState
  const problem = opProblem(probe, actorId, kind, tgt)
  if (problem) return { ok: false, message: `${OPS[kind].name} cannot go ahead: ${problem}.` }
  const cost = opCost(n, kind)
  if (cost > e.economy.treasuryUsd) return { ok: false, message: `${OPS[kind].name} costs ${usd(cost)}, more than the treasury holds.` }
  const odds = tgt ? opOdds(probe, actorId, kind, tgt) : opOdds(probe, actorId, kind, actorId)
  const out = withSim(state, (d) => { startOp(d, actorId, kind, tgt, turn) })
  const t = tgt ? state.entities[tgt].name : e.name
  return {
    ok: true,
    state: out,
    message: `${n.intel.agency} has begun ${OPS[kind].name.toLowerCase()}${tgt ? ` against ${t}` : ''} (${usd(cost)}, about ${OPS[kind].months} months). ${OPS[kind].description} Analysts put the odds of success at ${Math.round(odds.success * 100)}%${tgt ? ` and of being caught at ${Math.round(odds.discovery * 100)}%` : ''}. The outcome will appear in the Intelligence tab; nothing is announced publicly.`,
  }
}

function validateCrisisResponse(state: WorldState, actorId: string, note: string | null, target: string | null, turn: number): ValidationResult {
  const e = state.entities[actorId]
  const sim = simOf(state)
  const probe = { ...state, sim } as WorldState
  const [ref, optRaw] = (note ?? '').includes('|') ? (note ?? '').split('|') : [note ?? '', note ?? '']
  const crisis = findCrisis(probe, `${ref} ${target ? state.entities[target]?.name ?? '' : ''}`, actorId)
  const active = Object.values(sim.crises).filter((c) => c.status === 'active')
  if (!crisis) return { ok: false, message: active.length ? `Which crisis? Active: ${active.map((c) => c.title).join('; ')}.` : 'There is no active crisis to respond to.' }
  const options = crisisOptions(probe, crisis, actorId)
  const o = optRaw.toLowerCase()
  const want =
    options.find((x) => x.id === o) ??
    options.find((x) => x.id.startsWith('back:') && (target ? x.id === `back:${target}` : o.includes((state.entities[x.id.slice(5)]?.name ?? '#').toLowerCase()) && /back|support|side with/.test(o))) ??
    options.find((x) => (/mediat/.test(o) && x.id === 'mediate') || (/back down|de-?escalat|defuse|stand down/.test(o) && x.id === 'de_escalate') || (/talk|negotiat/.test(o) && x.id === 'talks') || (/warn/.test(o) && x.id === 'warn') || (/mobili/.test(o) && x.id === 'mobilize') || (/sanction/.test(o) && x.id === 'sanction') || (/austerity|cuts/.test(o) && x.id === 'austerity') || (/stimulus/.test(o) && x.id === 'stimulus') || (/bailout|imf/.test(o) && x.id === 'seek_bailout') || (/reform/.test(o) && x.id === 'reforms') || (/crack ?down/.test(o) && x.id === 'crackdown') || (/aid|help/.test(o) && x.id === 'aid'))
  if (!want) return { ok: false, message: `What should ${e.name} do about the ${crisis.title}? Options: ${options.map((x) => `${x.label.toLowerCase()} (${x.effect})`).join('; ') || 'none left -- each response can be used once per crisis'}.` }
  let result = ''
  const rng = (() => { let i = 0; return () => hash01(`${actorId}|${turn}|${crisis.id}|${i++}`) })()
  const out = withSim(state, (d) => {
    const c = d.sim!.crises[crisis.id]
    result = applyCrisisResponse(d, c, actorId, want.id, turn, rng)
    pushNews(d, turn, `${e.name} ${want.news} in ${c.title}`, `${result.charAt(0).toUpperCase()}${result.slice(1)}`, [actorId, ...c.partyIds.filter((p) => p !== actorId)], {
      category: 'diplomacy', importance: 'medium', historyCategory: 'crisis', threadId: c.id,
    })
  })
  return { ok: true, state: out, message: `${result.charAt(0).toUpperCase()}${result.slice(1)} The crisis is at ${ladderStage(out.sim!.crises[crisis.id].escalation).toLowerCase()}.` }
}
