import type { MinisterRecord, Person, Portfolio, WorldEntity, WorldState } from '@/domain/schemas'
import { budgetBalancePct } from '../modules/economy'
import { electricityDemandTwh, powerSupplyTwh, transportIndex } from './infra'
import { pushNews, withArticles } from '../modules/news'
import { ENERGY_GOODS } from './goods'
import { clamp, hash01, round } from './ids'
import { importDependence } from './markets'
import { opinionOf } from './negotiation'
import { appointMinister, portfolioTitle } from './people'
import { nudgeMood } from './politics'

/**
 * Minister performance. Every minister is judged each month by the
 * figures of their own post (the finance minister by inflation, debt and
 * the budget, the interior minister by unrest and crime, the foreign
 * minister by what other governments think of the country...). The score
 * follows results, leaning towards the minister's competence; notable
 * results go on the record. Good ministers grow more popular and learn;
 * failing ones are blamed: AI governments let them go, and the player's
 * government loses support while they stay.
 */
interface Measure { key: string; label: string; get: (s: WorldState, e: WorldEntity) => number | null; up: boolean; /** A change this large in a month is a clear result. */ scale: number; good: string; bad: string }

const society = (s: WorldState, e: WorldEntity) => s.sim?.nations[e.id]?.society ?? null
const n = (s: WorldState, e: WorldEntity) => s.sim?.nations[e.id] ?? null
const big = (s: WorldState) => Object.values(s.entities).filter((x) => x.kind === 'country').sort((a, b) => b.economy.gdpUsd - a.economy.gdpUsd).slice(0, 25).map((x) => x.id)
const standing = (s: WorldState, e: WorldEntity) => { const l = big(s).filter((x) => x !== e.id); return l.reduce((a, x) => a + opinionOf(s, x, e.id), 0) / Math.max(1, l.length) }
const warScore = (s: WorldState, e: WorldEntity) => { const w = Object.values(s.wars).filter((x) => x.active && !x.isCivilWar && (x.attackerIds.includes(e.id) || x.defenderIds.includes(e.id))); return w.length ? w.reduce((a, x) => a + (x.attackerIds.includes(e.id) ? x.warScore : -x.warScore), 0) / w.length : null }

export const MEASURES: Record<Portfolio, Measure[]> = {
  finance: [
    { key: 'inflation', label: 'inflation', get: (_s, e) => e.economy.inflationPct, up: false, scale: 0.6, good: 'Inflation came down', bad: 'Inflation rose' },
    { key: 'debt', label: 'public debt', get: (_s, e) => e.economy.debtToGdpPct, up: false, scale: 1.5, good: 'Public debt fell', bad: 'Public debt climbed' },
    { key: 'budget', label: 'the budget balance', get: (_s, e) => budgetBalancePct(e), up: true, scale: 0.8, good: 'The budget improved', bad: 'The deficit grew' },
  ],
  economy: [
    { key: 'growth', label: 'economic growth', get: (_s, e) => e.economy.growthRatePct, up: true, scale: 0.5, good: 'Growth picked up', bad: 'The economy slowed' },
    { key: 'jobs', label: 'unemployment', get: (_s, e) => e.economy.unemploymentRatePct, up: false, scale: 0.4, good: 'Unemployment fell', bad: 'Unemployment rose' },
  ],
  interior: [
    { key: 'unrest', label: 'unrest', get: (_s, e) => e.population.unrest, up: false, scale: 3, good: 'Unrest calmed', bad: 'Unrest spread' },
    { key: 'crime', label: 'crime', get: (s, e) => society(s, e)?.crime ?? null, up: false, scale: 1.5, good: 'Crime fell', bad: 'Crime rose' },
  ],
  foreign: [
    { key: 'standing', label: 'relations with the major powers', get: standing, up: true, scale: 2, good: 'Relations with the major powers improved', bad: 'Relations with the major powers worsened' },
    { key: 'sanctions', label: 'sanctions on the country', get: (s, e) => Object.values(s.sanctions).filter((x) => x.targetId === e.id).length, up: false, scale: 1, good: 'Sanctions were lifted', bad: 'New sanctions were imposed' },
  ],
  defense: [
    { key: 'ready', label: 'readiness', get: (_s, e) => e.military.ready?.overall ?? null, up: true, scale: 2, good: 'The armed forces are better prepared', bad: 'Readiness slipped' },
    { key: 'morale', label: 'morale', get: (_s, e) => e.military.morale, up: true, scale: 3, good: 'Morale in the forces rose', bad: 'Morale in the forces fell' },
    { key: 'war', label: 'the course of any war', get: warScore, up: true, scale: 6, good: 'The war went well', bad: 'The war went badly' },
  ],
  health: [
    { key: 'access', label: 'access to care', get: (s, e) => society(s, e)?.healthAccess ?? null, up: true, scale: 0.8, good: 'Access to care improved', bad: 'Hospitals struggled' },
    { key: 'life', label: 'life expectancy', get: (s, e) => n(s, e)?.demo.lifeExpectancy ?? null, up: true, scale: 0.15, good: 'Life expectancy rose', bad: 'Life expectancy fell' },
  ],
  education: [
    { key: 'quality', label: 'school quality', get: (s, e) => society(s, e)?.educationQuality ?? null, up: true, scale: 0.8, good: 'Schools improved', bad: 'Schools fell behind' },
    { key: 'literacy', label: 'literacy', get: (s, e) => society(s, e)?.literacyPct ?? null, up: true, scale: 0.3, good: 'Literacy rose', bad: 'Literacy fell' },
  ],
  energy: [
    { key: 'imports', label: 'dependence on energy imports', get: (s, e) => { const x = n(s, e); return x ? importDependence(x, ENERGY_GOODS) * 100 : null }, up: false, scale: 1.5, good: 'The country depends less on imported energy', bad: 'Dependence on imported energy grew' },
  ],
  infrastructure: [
    { key: 'transport', label: 'the transport network', get: (s, e) => { const x = n(s, e); return x ? transportIndex(x.infra) / Math.max(0.05, e.population.total / 1e6) / 10 : null }, up: true, scale: 0.5, good: 'Roads, railways and ports grew', bad: 'The transport network fell behind' },
    { key: 'power', label: 'electricity supply against demand', get: (s, e) => { const x = n(s, e); return x ? (powerSupplyTwh(x.infra) / Math.max(0.1, electricityDemandTwh(e))) * 100 : null }, up: true, scale: 0.5, good: 'Power supply kept up with demand', bad: 'Power supply fell behind demand' },
  ],
  justice: [
    { key: 'corruption', label: 'corruption', get: (s, e) => n(s, e)?.politics.corruption ?? null, up: false, scale: 1, good: 'Corruption was pushed back', bad: 'Corruption spread' },
    { key: 'crime', label: 'crime', get: (s, e) => society(s, e)?.crime ?? null, up: false, scale: 1.5, good: 'Crime fell', bad: 'Crime rose' },
  ],
  science: [
    { key: 'techs', label: 'technologies completed in the past year', get: (s, e) => { const t = n(s, e)?.tech.doneTurns; return t ? Object.values(t).filter((x) => x > s.turn - 120).length : 0 }, up: true, scale: 1, good: 'Research produced results', bad: 'Research stalled' },
    { key: 'budget', label: 'research funding', get: (s, e) => n(s, e)?.tech.budgetPctGdp ?? null, up: true, scale: 0.05, good: 'Research funding grew', bad: 'Research funding was cut' },
  ],
}

export const RATING = (raw: number): string => { const score = Math.round(raw); return score >= 78 ? 'Excellent' : score >= 62 ? 'Good' : score >= 45 ? 'Mixed' : score >= 30 ? 'Poor' : 'Failing' }

function measureAll(state: WorldState, e: WorldEntity, pf: Portfolio): Record<string, number> {
  const out: Record<string, number> = {}
  for (const m of MEASURES[pf]) { const v = m.get(state, e); if (v != null && Number.isFinite(v)) out[m.key] = v }
  return out
}
/** Where a minister's score sits with no results either way. */
const talent = (p: Person) => round(clamp(48 + (p.competence - 60) * 0.7, 15, 75), 1)
const fresh = (state: WorldState, e: WorldEntity, p: Person): MinisterRecord => { const m = measureAll(state, e, p.portfolio!); return { score: talent(p), past: [], base: m, first: { ...m }, months: 0, failing: 0, log: [] } }

/** A minister's record, started when it is first asked for. */
export const recordOf = (p: Person): MinisterRecord | null => p.perf ?? null

/** Each month: every minister is judged on the figures of the post. */
export function advanceMinisters(state: WorldState, turn: number): void {
  const sim = state.sim
  if (!sim) return
  const top = new Set(big(state))
  for (const e of Object.values(state.entities)) {
    const nat = sim.nations[e.id]
    if (!nat || e.kind !== 'country') continue
    for (const [pf, id] of Object.entries(nat.cabinet) as [Portfolio, string | null][]) {
      const p = id ? sim.people[id] : null
      if (!p || !p.alive || p.status !== 'active' || p.portfolio !== pf) continue
      if (!p.perf) { p.perf = fresh(state, e, p); continue }
      const r = p.perf
      const now = measureAll(state, e, pf)
      // How far each figure moved the right way, against what counts as a clear result.
      let sum = 0
      // And where things stand against the day the minister took office.
      let level = 0
      let best: { v: number; text: string } | null = null
      for (const m of MEASURES[pf]) {
        if (now[m.key] == null || r.base[m.key] == null) continue
        const v = clamp(((now[m.key] - r.base[m.key]) / m.scale) * (m.up ? 1 : -1), -2, 2)
        sum += v
        const f = r.first?.[m.key]
        if (f != null) level += clamp(((now[m.key] - f) / (m.scale * 8)) * (m.up ? 1 : -1), -1.5, 1.5)
        if (!best || Math.abs(v) > Math.abs(best.v)) best = { v, text: v > 0 ? m.good : m.bad }
      }
      const luck = (hash01(`${p.id}|${turn}|perf`) - 0.5) * 1.5
      // The score settles where talent and results meet: a gifted minister
      // still fails when things fall apart.
      const target = clamp(talent(p) + clamp(level, -2, 2) * 22, 5, 95)
      const pull = (target - r.score) * 0.08
      const before = r.score
      r.score = round(clamp(r.score + clamp(sum * 2.5, -6, 6) + pull + luck, 0, 100), 1)
      r.base = now
      r.months += 1
      if (r.months % 12 === 0) r.past = [...r.past, round(before, 0)].slice(-6)
      if (best && Math.abs(best.v) >= 1) r.log = [...r.log, { turn, good: best.v > 0, text: best.text }].slice(-8)
      // Learning on the job, and being liked for results.
      if (r.score >= 70) { p.competence = Math.min(95, round(p.competence + 0.03, 2)); p.popularity = clamp(p.popularity + 0.3, 0, 100) }
      if (r.score < 35) p.popularity = clamp(p.popularity - 0.4, 0, 100)
      r.failing = r.score < 30 ? r.failing + 1 : 0
      const shown = e.isPlayerControlled || top.has(e.id)
      if (before >= 30 && r.score < 30 && shown) pushNews(state, turn, `${possessive(e.name)} ${portfolioTitle(e.id, pf)} Under Fire`, `${p.name} is blamed for poor results: ${(best && !best.text.includes('improved') ? best.text : 'little has gone right').toLowerCase()}. Critics call for a resignation.`, [e.id], { category: 'politics', importance: e.isPlayerControlled ? 'medium' : 'minor', historyCategory: 'government', causes: ['Poor results in office'], consequences: ['Pressure for a change of minister'] })
      if (before < 80 && r.score >= 80 && shown && !p.reputation.includes('Praised for results')) {
        p.reputation = [...p.reputation, 'Praised for results']
        pushNews(state, turn, `Praise for ${possessive(e.name)} ${portfolioTitle(e.id, pf)}`, `${p.name} is credited with real results: ${(best?.v ?? 0) > 0 ? best!.text.toLowerCase() : 'steady, competent work'}. Some already see a future leader.`, [e.id], { category: 'politics', importance: 'minor', historyCategory: 'government', causes: ['Good results in office'] })
      }
      // Failing ministers cost the government support; AI governments let them go.
      if (r.failing >= 2) {
        if (e.isPlayerControlled) nudgeMood(state, e.id, -0.25)
        else if (r.failing >= 3 && hash01(`${p.id}|${turn}|fire`) < 0.35) {
          const next = appointMinister(state, e, pf, turn, { reason: 'poor results', outgoingStatus: 'dismissed' })
          next.perf = fresh(state, e, next)
          if (shown) pushNews(state, turn, `${possessive(e.name)} ${portfolioTitle(e.id, pf)} Dismissed`, `${p.name} has been dismissed after months of poor results. ${next.name} takes over.`, [e.id], { category: 'politics', importance: 'minor', historyCategory: 'government', causes: ['Poor results in office'], consequences: [`${next.name} appointed`] })
        }
      }
    }
  }
}
const possessive = (s: string) => withArticles(s.endsWith('s') ? `${s}'` : `${s}'s`)

/** The cabinet's average score, or null before any month in office. */
export function cabinetScore(state: WorldState, id: string): number | null {
  const nat = state.sim?.nations[id]
  if (!nat) return null
  const l = Object.values(nat.cabinet).map((x) => (x ? state.sim!.people[x]?.perf?.score : undefined)).filter((x): x is number => x != null)
  return l.length ? round(l.reduce((a, b) => a + b, 0) / l.length, 0) : null
}
