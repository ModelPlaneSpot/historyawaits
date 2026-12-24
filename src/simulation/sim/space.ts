import type { NationSim, WorldEntity, WorldState } from '@/domain/schemas'
import { isAlive } from '@/igpt/context'
import { adjustOpinion } from '../modules/diplomacy'
import { pushNews } from '../modules/news'
import { GOOD_INDEX } from './goods'
import { clamp, round } from './ids'
import { nudgeMood } from './politics'

/**
 * Space programmes (spec part 8). A space agency's budget (% of GDP) builds
 * up a fund each month; missions draw on it (and on the treasury for the
 * rest). Missions take years, can fail, and have real effects: satellites
 * improve telecoms, navigation (military), forecasting (farming) and
 * reconnaissance (intelligence); crewed and deep-space successes bring
 * prestige, approval at home and goodwill abroad; late-century missions
 * bring power and metals home.
 */
export interface MissionDef {
  id: string
  name: string
  costUsd: number
  months: number
  /** Technology needed (techTree.ts). */
  tech?: string
  /** Chance of success for a first-timer with average technology. */
  success: number
  prestige: number
  description: string
}

const B = 1e9
export const MISSIONS: MissionDef[] = [
  { id: 'comm_satellite', name: 'Communications satellite', costUsd: 0.3 * B, months: 12, success: 0.93, prestige: 0.5, description: 'Better telecoms and broadband coverage.' },
  { id: 'nav_satellite', name: 'Navigation satellites', costUsd: 0.6 * B, months: 18, success: 0.92, prestige: 1, description: 'An own positioning system: precision weapons and logistics.' },
  { id: 'weather_satellite', name: 'Weather satellite', costUsd: 0.4 * B, months: 12, success: 0.93, prestige: 0.5, description: 'Better forecasts for farmers.' },
  { id: 'recon_satellite', name: 'Reconnaissance satellite', costUsd: 0.8 * B, months: 18, success: 0.9, prestige: 0.5, description: 'Watch foreign military movements from orbit.' },
  { id: 'science_satellite', name: 'Space telescope', costUsd: 1.0 * B, months: 30, success: 0.9, prestige: 3, description: 'Astronomy and Earth science; research prestige.' },
  { id: 'lunar_probe', name: 'Robotic lunar lander', costUsd: 0.6 * B, months: 24, success: 0.7, prestige: 5, description: 'A probe to the surface of the Moon.' },
  { id: 'mars_probe', name: 'Mars orbiter', costUsd: 1.5 * B, months: 36, success: 0.75, prestige: 7, description: 'A probe into orbit around Mars.' },
  { id: 'megaconstellation', name: 'Satellite internet constellation', costUsd: 12 * B, months: 48, tech: 'reusable_rockets', success: 0.95, prestige: 4, description: 'Thousands of satellites: broadband everywhere, resilient military links.' },
  { id: 'crewed_flight', name: 'Crewed orbital flight', costUsd: 4 * B, months: 36, tech: 'crewed_spaceflight', success: 0.88, prestige: 12, description: 'Astronauts launched on the country’s own rocket.' },
  { id: 'space_station', name: 'National space station', costUsd: 25 * B, months: 72, tech: 'orbital_station', success: 0.9, prestige: 14, description: 'A permanently crewed laboratory in orbit.' },
  { id: 'lunar_landing', name: 'Crewed Moon landing', costUsd: 45 * B, months: 84, tech: 'lunar_landing', success: 0.82, prestige: 25, description: 'Astronauts on the Moon.' },
  { id: 'lunar_base', name: 'Lunar base', costUsd: 90 * B, months: 96, tech: 'lunar_base', success: 0.85, prestige: 22, description: 'A permanent base at the lunar south pole.' },
  { id: 'space_solar', name: 'Orbital solar power station', costUsd: 60 * B, months: 84, tech: 'space_solar', success: 0.85, prestige: 10, description: 'Beams 10 GW of clean power to Earth.' },
  { id: 'asteroid_mining', name: 'Asteroid mining expedition', costUsd: 50 * B, months: 96, tech: 'asteroid_mining', success: 0.75, prestige: 15, description: 'Brings back rare metals worth a large share of world output.' },
  { id: 'mars_crewed', name: 'Crewed Mars landing', costUsd: 220 * B, months: 120, tech: 'mars_mission', success: 0.75, prestige: 40, description: 'The first humans on Mars.' },
]
export const MISSION_BY_ID: Record<string, MissionDef> = Object.fromEntries(MISSIONS.map((m) => [m.id, m]))

/** Find a mission from free text. */
export function findMission(text: string | null | undefined): MissionDef | null {
  if (!text) return null
  const t = text.toLowerCase()
  if (MISSION_BY_ID[t]) return MISSION_BY_ID[t]
  const RULES: [RegExp, string][] = [
    [/humans? (on|to) mars|crewed mars|manned mars|astronauts? (on|to) mars/, 'mars_crewed'],
    [/mars/, 'mars_probe'],
    [/moon base|lunar base|base on the moon/, 'lunar_base'],
    [/(crewed|manned|astronauts?|humans?).*(moon|lunar)|(moon|lunar) landing/, 'lunar_landing'],
    [/moon|lunar/, 'lunar_probe'],
    [/space station/, 'space_station'],
    [/crewed|manned|astronaut|cosmonaut|human spaceflight/, 'crewed_flight'],
    [/constellation|starlink|satellite internet/, 'megaconstellation'],
    [/spy|recon|surveillance|military satellite/, 'recon_satellite'],
    [/navigation|gps|positioning/, 'nav_satellite'],
    [/weather/, 'weather_satellite'],
    [/telescope|science|observatory/, 'science_satellite'],
    [/solar power|space solar/, 'space_solar'],
    [/asteroid/, 'asteroid_mining'],
    [/satellite|communications?/, 'comm_satellite'],
  ]
  for (const [re, id] of RULES) if (re.test(t)) return MISSION_BY_ID[id]
  return null
}

/** The country that sells launches to those with no launch site. */
export function launchProvider(state: WorldState, buyerId: string): string | null {
  const opinionOf = (id: string) => state.entities[buyerId]?.relations.find((r) => r.otherEntityId === id)?.opinion ?? 0
  const sellers = ['USA', 'FRA', 'CHN', 'IND', 'JPN', 'RUS'].filter((id) => id !== buyerId && state.entities[id] && isAlive(state.entities[id]) && (state.sim?.nations[id]?.infra.launchSites ?? 0) > 0 && opinionOf(id) > -20)
  return sellers.sort((a, b) => opinionOf(b) - opinionOf(a))[0] ?? null
}

/** Why a country cannot start a mission now, or null. */
export function missionProblem(state: WorldState, e: WorldEntity, n: NationSim, m: MissionDef): string | null {
  if (!n.space.agency) return `${e.name} has no space agency. Found one first ("found a space agency").`
  if (m.tech && !n.tech.done.includes(m.tech)) return `${m.name} needs ${m.tech.replace(/_/g, ' ')} technology, which ${e.name} does not have yet.`
  if (n.infra.launchSites === 0 && !launchProvider(state, e.id)) return `${e.name} has no launch site, and no friendly country will sell it a launch.`
  if (n.infra.launchSites === 0 && m.costUsd > 5 * B) return `${m.name} needs a launch site of its own -- build a spaceport first.`
  if (n.space.programs.some((p) => p.status === 'in_progress' && p.kind === m.id) && m.costUsd > 2 * B) return `${e.name} already has a ${m.name.toLowerCase()} in progress.`
  const cost = missionCost(n, m)
  if ((n.space.fundUsd ?? 0) + e.economy.treasuryUsd < cost) return `${m.name} costs $${(cost / B).toFixed(1)}B, more than the space fund and treasury hold.`
  return null
}

/** Buying a launch abroad costs 30% more. */
export function missionCost(n: NationSim, m: MissionDef): number {
  return n.infra.launchSites > 0 ? m.costUsd : m.costUsd * 1.3
}

/** Chance of success, from experience (launches) and technology. */
export function missionOdds(e: WorldEntity, n: NationSim, m: MissionDef): number {
  const experience = Math.min(0.08, Math.log10(1 + n.space.launches) * 0.03)
  return clamp(m.success + experience + (e.military.techLevel - 50) / 500 + (n.tech.done.includes('reusable_rockets') ? 0.02 : 0), 0.3, 0.97)
}

/** Commits the money and starts the mission. Returns the program id. */
export function startMission(state: WorldState, e: WorldEntity, n: NationSim, m: MissionDef, turn: number, partnerIds: string[] = []): string {
  const cost = missionCost(n, m)
  const fromFund = Math.min(n.space.fundUsd ?? 0, cost)
  n.space.fundUsd = (n.space.fundUsd ?? 0) - fromFund
  e.economy.treasuryUsd -= cost - fromFund
  const id = `SP-${e.id}-${turn}-${m.id}`
  n.space.programs.push({ id, kind: m.id, startTurn: turn, completeTurn: turn + m.months * 10, costUsd: cost, partnerIds, status: 'in_progress', launchedBy: n.infra.launchSites > 0 ? null : launchProvider(state, e.id) })
  return id
}

function applySuccess(state: WorldState, e: WorldEntity, n: NationSim, m: MissionDef, turn: number): void {
  const s = n.space
  const sats = s.satellites
  switch (m.id) {
    case 'comm_satellite': sats.comm += 1; n.infra.telecom = clamp(n.infra.telecom + 0.5, 0, 100); break
    case 'nav_satellite': sats.nav += 4; e.military.techLevel = clamp(e.military.techLevel + (sats.nav <= 8 ? 1.5 : 0.2), 0, 100); break
    case 'weather_satellite': sats.weather += 1; if (sats.weather <= 6) for (const g of ['grain', 'food'] as const) n.trade.prod[GOOD_INDEX[g]] *= 1.004; break
    case 'recon_satellite': sats.recon += 1; break
    case 'science_satellite': sats.science += 1; break
    case 'megaconstellation': sats.comm += 1500; n.infra.telecom = clamp(n.infra.telecom + 8, 0, 100); e.military.techLevel = clamp(e.military.techLevel + 1, 0, 100); break
    case 'crewed_flight': s.crewed = true; break
    case 'space_station': s.stations += 1; break
    case 'lunar_probe':
    case 'lunar_landing':
    case 'lunar_base': s.lunarMissions += 1; break
    case 'mars_probe':
    case 'mars_crewed': s.deepSpaceMissions += 1; break
    case 'space_solar': n.infra.solarGw += 40; break // 10 GW of round-the-clock power (solar-equivalent capacity)
    case 'asteroid_mining': n.trade.prod[GOOD_INDEX.rare_earths] *= 1.4; n.trade.prod[GOOD_INDEX.copper] *= 1.05; break
    default: break
  }
  s.prestige = round(clamp(s.prestige + m.prestige, 0, 100), 1)
  if (m.prestige >= 5) {
    nudgeMood(state, e.id, Math.min(6, m.prestige / 4))
    // Goodwill abroad, among the countries already on decent terms.
    for (const r of e.relations) if (r.opinion > -10 && r.status !== 'war') adjustOpinion(state, r.otherEntityId, e.id, Math.min(4, m.prestige / 8))
  }
  const firstEver = !Object.entries(state.sim!.nations).some(([id, x]) => id !== e.id && x.space.programs.some((p) => p.kind === m.id && p.status === 'success'))
  const big = m.prestige >= 5 || e.id === state.playerEntityId
  if (big) pushNews(state, turn, `${e.name}: ${m.name} Succeeds`, `${s.agency ?? e.name} has completed its ${m.name.toLowerCase()} mission. ${m.description}${firstEver && m.prestige >= 10 ? ' It is the first such mission of the campaign.' : ''}`, [e.id], { category: 'economy', importance: m.prestige >= 20 ? 'major' : m.prestige >= 5 ? 'medium' : 'minor', historyCategory: 'space', causes: [`Space budget of ${s.budgetPctGdp.toFixed(2)}% of GDP`], consequences: [`Prestige ${Math.round(s.prestige)}/100`] })
}

/** Monthly: fund the agencies, finish missions, let AI agencies plan new ones. */
export function advanceSpace(state: WorldState, turn: number, rng: () => number): void {
  const sim = state.sim
  if (!sim) return
  for (const e of Object.values(state.entities)) {
    if (!isAlive(e)) continue
    const n = sim.nations[e.id]
    if (!n?.space.agency) continue
    const s = n.space
    s.fundUsd = (s.fundUsd ?? 0) + ((s.budgetPctGdp / 100) * e.economy.gdpUsd) / 12 * 0.5 // half of the budget runs the agency itself
    for (const p of s.programs) {
      if (p.status !== 'in_progress' || p.completeTurn > turn) continue
      const m = MISSION_BY_ID[p.kind]
      if (!m) {
        p.status = 'failure'
        continue
      }
      s.launches += m.id === 'megaconstellation' ? 60 : m.costUsd > 20 * B ? 6 : 1
      if (rng() < missionOdds(e, n, m)) {
        p.status = 'success'
        applySuccess(state, e, n, m, turn)
      } else {
        p.status = 'failure'
        if (m.prestige >= 3 || e.id === state.playerEntityId) {
          nudgeMood(state, e.id, -Math.min(4, m.prestige / 5))
          pushNews(state, turn, `${e.name}'s ${m.name} Fails`, `The ${m.name.toLowerCase()} mission of ${s.agency} has failed${m.costUsd >= 10 * B ? `, a loss of $${(p.costUsd / B).toFixed(0)}B` : ''}. Engineers are studying what went wrong.`, [e.id], { category: 'economy', importance: m.prestige >= 10 ? 'medium' : 'minor', historyCategory: 'space', causes: ['Launch or mission failure'], consequences: ['Lost investment', 'A setback for national prestige'] })
        }
      }
    }
    // Keep the record short: finished missions beyond the last 20 go.
    const done = s.programs.filter((p) => p.status !== 'in_progress')
    if (done.length > 20) s.programs = [...s.programs.filter((p) => p.status === 'in_progress'), ...done.slice(-20)]
    if (e.id === state.playerEntityId && !state.igpt.autopilot) continue
    const next = aiMission(state, e, n)
    if (next && (s.fundUsd ?? 0) >= missionCost(n, next) && s.programs.filter((p) => p.status === 'in_progress').length < 3) {
      startMission(state, e, n, next, turn)
    }
  }
}

/** What an AI space agency works toward next. */
function aiMission(state: WorldState, e: WorldEntity, n: NationSim): MissionDef | null {
  const s = n.space
  const sats = s.satellites
  const wantsPrestige = n.ai.objectives.some((o) => o.kind === 'space_prestige') || e.economy.gdpUsd > 3e12
  const military = n.ai.priorities.military > 0.6
  const order: string[] = []
  if (sats.comm < 3) order.push('comm_satellite')
  if (military && sats.recon < 4) order.push('recon_satellite')
  if (sats.weather < 2) order.push('weather_satellite')
  if (e.economy.gdpUsd > 5e11 && sats.nav < 8) order.push('nav_satellite')
  if (wantsPrestige) order.push('mars_crewed', 'lunar_base', 'lunar_landing', 'space_station', 'crewed_flight', 'megaconstellation', 'mars_probe', 'lunar_probe', 'science_satellite')
  else if (e.economy.gdpUsd > 1e12) order.push('science_satellite', 'lunar_probe')
  for (const id of order) {
    const m = MISSION_BY_ID[id]
    const program = s.programs.some((p) => p.kind === id && p.status === 'in_progress')
    const repeatable = ['comm_satellite', 'recon_satellite', 'weather_satellite', 'nav_satellite', 'science_satellite', 'lunar_probe', 'mars_probe'].includes(id)
    const doneOnce = s.programs.some((p) => p.kind === id && p.status === 'success') || (id === 'crewed_flight' && s.crewed) || (id === 'space_station' && s.stations > 0)
    if (program || (!repeatable && doneOnce)) continue
    if (missionProblem(state, e, n, m)) continue
    return m
  }
  return null
}
