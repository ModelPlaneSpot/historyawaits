import type { IntlOrg, IntlOrgKind, Vote, WorldState } from '@/domain/schemas'
import { doctrineFor } from '@/igpt/doctrines'
import { adjustOpinion } from '../modules/diplomacy'
import { pushNews } from '../modules/news'
import { registerUpgrade } from './core'
import { clamp, nextSimId, round } from './ids'
import { opinionOf, stanceOn, tallyPasses } from './negotiation'
import { noteBallot } from './affairs/store'
import { setBilateralTariff } from './tradePolicy'

/** Region fields exist on countries only. */
const geo = (e: unknown) => (e ?? {}) as { region?: string; subregion?: string; unMember?: boolean }

/**
 * International organizations (spec part 4): the real UN, EU, NATO, AU,
 * ASEAN, Arab League, OAS, BRICS, SCO, GCC, Mercosur, CSTO, OPEC and WTO,
 * plus any the player or the AI founds. Membership is decided by a vote
 * of the members (negotiation.ts); policies have real effects:
 *
 * - single_market / free_trade: duties between members removed or capped,
 *   and a growth bonus (bonuses.orgGrowth) that scales with the share of
 *   the member's trade that stays inside the bloc;
 * - cohesion_funds: the EU budget, paid by GDP, is partly paid back to the
 *   poorer members' treasuries;
 * - oil_quota: OPEC cuts output (a market disruption) when the oil price
 *   falls and lifts it when the price is high;
 * - tariff_rules: WTO members get a small growth bonus while their general
 *   tariff stays moderate;
 * - collective_defense: membership is a defense pact (NATO's is the
 *   existing TREATY-NATO alliance, kept in step both ways);
 * - development_bank: a share of the dues is lent on to poorer members;
 * - consultation: members' opinions of each other drift slowly upward.
 *
 * Dues are booked by budget.ts (programLines).
 */

export const ORG_POLICY_LABEL: Record<string, string> = {
  single_market: 'Single market: no duties between members',
  free_trade: 'Free-trade area: duties between members capped at 5%',
  cohesion_funds: 'Cohesion funds for the poorer members',
  oil_quota: 'Oil production quotas',
  tariff_rules: 'Rules-based trade, moderate tariffs',
  collective_defense: 'Collective defense: an attack on one is an attack on all',
  development_bank: 'Development lending to poorer members',
  consultation: 'Regular summits and consultation',
  security_council: 'Security Council: binding resolutions, five vetoes',
}

interface OrgDef {
  id: string
  name: string
  abbrev: string
  kind: IntlOrgKind
  hq: string
  rule: IntlOrg['votingRule']
  budgetBn: number
  policies: string[]
  members: (s: WorldState) => string[]
  /** Who may apply. */
  eligible: (s: WorldState, id: string) => boolean
  veto?: string[]
  treatyId?: string
}

const byRegion = (r: string) => (s: WorldState) => Object.values(s.entities).filter((e) => geo(e).region === r && e.kind === 'country').map((e) => e.id)
const inRegion = (...r: string[]) => (s: WorldState, id: string) => r.includes(geo(s.entities[id]).region ?? '') || r.includes(geo(s.entities[id]).subregion ?? '')
const list = (...ids: string[]) => (s: WorldState) => ids.filter((id) => s.entities[id])
const anyone = () => true

const EU = ['AUT', 'BEL', 'BGR', 'HRV', 'CYP', 'CZE', 'DNK', 'EST', 'FIN', 'FRA', 'DEU', 'GRC', 'HUN', 'IRL', 'ITA', 'LVA', 'LTU', 'LUX', 'MLT', 'NLD', 'POL', 'PRT', 'ROU', 'SVK', 'SVN', 'ESP', 'SWE']
const ARAB = ['DZA', 'BHR', 'COM', 'DJI', 'EGY', 'IRQ', 'JOR', 'KWT', 'LBN', 'LBY', 'MRT', 'MAR', 'OMN', 'PSE', 'QAT', 'SAU', 'SOM', 'SDN', 'SYR', 'TUN', 'ARE', 'YEM']
const NOT_WTO = new Set(['PRK', 'IRN', 'IRQ', 'SYR', 'ETH', 'SOM', 'ERI', 'TKM', 'LBN', 'BTN', 'AZE', 'UZB', 'BIH', 'SRB', 'SDN', 'SSD', 'LBY', 'DZA', 'AND', 'VAT', 'MCO', 'SMR', 'PLW', 'NRU', 'TUV', 'KIR', 'MHL', 'FSM', 'XKX', 'PSE', 'ESH', 'CYN', 'SOL', 'GAZ', 'BLR', 'GNQ'])

export const ORG_DEFS: OrgDef[] = [
  { id: 'UN', name: 'United Nations', abbrev: 'UN', kind: 'global', hq: 'New York', rule: 'two_thirds', budgetBn: 3.6, policies: ['security_council', 'consultation'], veto: ['USA', 'GBR', 'FRA', 'RUS', 'CHN'],
    members: (s) => Object.values(s.entities).filter((e) => geo(e).unMember).map((e) => e.id), eligible: anyone },
  { id: 'EU', name: 'European Union', abbrev: 'EU', kind: 'economic_union', hq: 'Brussels', rule: 'unanimity', budgetBn: 190, policies: ['single_market', 'cohesion_funds', 'consultation'],
    members: list(...EU), eligible: inRegion('Europe') },
  { id: 'NATO', name: 'North Atlantic Treaty Organization', abbrev: 'NATO', kind: 'defense', hq: 'Brussels', rule: 'unanimity', budgetBn: 4.6, policies: ['collective_defense', 'consultation'], treatyId: 'TREATY-NATO',
    members: (s) => (s.treaties['TREATY-NATO']?.memberIds ?? []).filter((id) => s.entities[id]), eligible: inRegion('Europe', 'North America') },
  { id: 'AU', name: 'African Union', abbrev: 'AU', kind: 'regional', hq: 'Addis Ababa', rule: 'two_thirds', budgetBn: 0.6, policies: ['free_trade', 'consultation'],
    members: byRegion('Africa'), eligible: inRegion('Africa') },
  { id: 'ASEAN', name: 'Association of Southeast Asian Nations', abbrev: 'ASEAN', kind: 'regional', hq: 'Jakarta', rule: 'unanimity', budgetBn: 0.02, policies: ['free_trade', 'consultation'],
    members: (s) => Object.values(s.entities).filter((e) => geo(e).subregion === 'South-Eastern Asia').map((e) => e.id), eligible: inRegion('South-Eastern Asia') },
  { id: 'ARAB', name: 'Arab League', abbrev: 'Arab League', kind: 'regional', hq: 'Cairo', rule: 'majority', budgetBn: 0.06, policies: ['consultation'],
    members: list(...ARAB), eligible: (s, id) => ARAB.includes(id) || inRegion('Northern Africa', 'Western Asia')(s, id) },
  { id: 'OAS', name: 'Organization of American States', abbrev: 'OAS', kind: 'regional', hq: 'Washington, D.C.', rule: 'two_thirds', budgetBn: 0.16, policies: ['consultation'],
    members: (s) => byRegion('Americas')(s).filter((id) => !['CUB', 'NIC', 'VEN'].includes(id)), eligible: inRegion('Americas') },
  { id: 'BRICS', name: 'BRICS', abbrev: 'BRICS', kind: 'economic_union', hq: 'Shanghai', rule: 'unanimity', budgetBn: 0.05, policies: ['development_bank', 'consultation'],
    members: list('BRA', 'RUS', 'IND', 'CHN', 'ZAF', 'EGY', 'ETH', 'IRN', 'ARE', 'IDN'), eligible: anyone },
  { id: 'SCO', name: 'Shanghai Cooperation Organisation', abbrev: 'SCO', kind: 'security', hq: 'Beijing', rule: 'unanimity', budgetBn: 0.03, policies: ['consultation'],
    members: list('CHN', 'RUS', 'KAZ', 'KGZ', 'TJK', 'UZB', 'IND', 'PAK', 'IRN', 'BLR'), eligible: inRegion('Asia', 'Eastern Europe') },
  { id: 'GCC', name: 'Gulf Cooperation Council', abbrev: 'GCC', kind: 'regional', hq: 'Riyadh', rule: 'unanimity', budgetBn: 0.05, policies: ['free_trade', 'consultation'],
    members: list('SAU', 'ARE', 'KWT', 'QAT', 'BHR', 'OMN'), eligible: (_s, id) => ['SAU', 'ARE', 'KWT', 'QAT', 'BHR', 'OMN', 'YEM', 'IRQ', 'JOR'].includes(id) },
  { id: 'MERCOSUR', name: 'Mercosur', abbrev: 'Mercosur', kind: 'trade', hq: 'Montevideo', rule: 'unanimity', budgetBn: 0.03, policies: ['free_trade', 'consultation'],
    members: list('ARG', 'BRA', 'PRY', 'URY', 'BOL'), eligible: inRegion('South America') },
  { id: 'CSTO', name: 'Collective Security Treaty Organization', abbrev: 'CSTO', kind: 'security', hq: 'Moscow', rule: 'unanimity', budgetBn: 0.02, policies: ['consultation'],
    members: list('RUS', 'BLR', 'KAZ', 'KGZ', 'TJK', 'ARM'), eligible: inRegion('Central Asia', 'Eastern Europe', 'Western Asia') },
  { id: 'OPEC', name: 'Organization of the Petroleum Exporting Countries', abbrev: 'OPEC', kind: 'energy', hq: 'Vienna', rule: 'unanimity', budgetBn: 0.03, policies: ['oil_quota'],
    members: list('SAU', 'IRQ', 'IRN', 'KWT', 'ARE', 'VEN', 'DZA', 'NGA', 'LBY', 'GAB', 'GNQ', 'COG'), eligible: (s, id) => (s.sim?.nations[id]?.trade.prod[0] ?? 0) > 5 },
  { id: 'WTO', name: 'World Trade Organization', abbrev: 'WTO', kind: 'trade', hq: 'Geneva', rule: 'unanimity', budgetBn: 0.23, policies: ['tariff_rules'],
    members: (s) => Object.values(s.entities).filter((e) => e.kind === 'country' && !NOT_WTO.has(e.id)).map((e) => e.id), eligible: anyone },
]
const DEF_BY_ID = Object.fromEntries(ORG_DEFS.map((d) => [d.id, d]))

const NO_ARTICLE = new Set(['NATO', 'ASEAN', 'BRICS', 'MERCOSUR', 'OPEC'])
/** "the European Union" / "NATO"; short = the abbreviation; upper = "The". */
export function theOrg(o: IntlOrg, short = false, lower = true): string {
  const n = short ? o.abbrev : o.name
  return NO_ARTICLE.has(o.id) ? n : `${lower ? 'the' : 'The'} ${n}`
}

/** The organization named in free text ("the EU", "nato", "African Union"). */
export function findOrg(state: WorldState, text: string | null | undefined): IntlOrg | null {
  if (!text) return null
  const t = ` ${text.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ')} `
  const orgs = Object.values(state.sim?.orgs ?? {}).filter((o) => o.active)
  const names = (o: IntlOrg) => [o.name, o.abbrev, o.id, ...(ALIASES[o.id] ?? [])].map((x) => x.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim())
  let best: IntlOrg | null = null
  let len = 0
  for (const o of orgs) for (const n of names(o)) if (n && t.includes(` ${n} `) && n.length > len) { best = o; len = n.length }
  return best
}
const ALIASES: Record<string, string[]> = {
  UN: ['united nations', 'the un'],
  EU: ['european union', 'the eu', 'eu'],
  NATO: ['north atlantic alliance', 'nato alliance'],
  AU: ['african union'],
  ARAB: ['arab league', 'league of arab states'],
  OAS: ['organisation of american states'],
  SCO: ['shanghai cooperation organization', 'shanghai pact'],
  GCC: ['gulf cooperation council', 'gulf council'],
  CSTO: ['collective security treaty organisation'],
  WTO: ['world trade organisation'],
  OPEC: ['opec'],
}

/** The id of a real organization named in free text, from the built-in list
 *  (for parsing before the save has organizations). */
export function matchOrgName(text: string | null | undefined): string | null {
  if (!text) return null
  const t = ` ${text.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ')} `
  let best: string | null = null
  let len = 0
  for (const d of ORG_DEFS) for (const n of [d.name, d.abbrev, d.id, ...(ALIASES[d.id] ?? [])]) {
    const k = n.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim()
    if (k && t.includes(` ${k} `) && k.length > len) { best = d.id; len = k.length }
  }
  return best
}

function memberGdp(state: WorldState, ids: string[]): number {
  return ids.reduce((a, id) => a + (state.entities[id]?.economy.gdpUsd ?? 0), 0)
}

export function membershipsOf(state: WorldState, id: string): IntlOrg[] {
  return Object.values(state.sim?.orgs ?? {}).filter((o) => o.active && o.memberIds.includes(id))
}

/** Annual dues a country pays to an organization (its GDP share of the budget). */
export function duesOf(state: WorldState, org: IntlOrg, id: string): number {
  const g = state.entities[id]?.economy.gdpUsd ?? 0
  return org.budgetUsd * (g / Math.max(1, memberGdp(state, org.memberIds.includes(id) ? org.memberIds : [...org.memberIds, id])))
}

/** Seeds the real organizations into a sim that has none. */
export function seedOrganizations(state: WorldState): void {
  const sim = state.sim!
  for (const def of ORG_DEFS) {
    if (sim.orgs[def.id]) continue
    const members = def.members(state)
    const biggest = [...members].sort((a, b) => (state.entities[b]?.economy.gdpUsd ?? 0) - (state.entities[a]?.economy.gdpUsd ?? 0))
    sim.orgs[def.id] = {
      id: def.id,
      name: def.name,
      abbrev: def.abbrev,
      kind: def.kind,
      hq: def.hq,
      foundedTurn: null,
      founderId: null,
      memberIds: members,
      vetoIds: (def.veto ?? []).filter((v) => members.includes(v)),
      votingRule: def.rule,
      chairId: biggest[0] ?? null,
      secretaryGeneral: null,
      budgetUsd: def.budgetBn * 1e9,
      policies: [...def.policies],
      treatyId: def.treatyId ?? null,
      active: true,
    }
  }
}

registerUpgrade(7, (state) => {
  const sim = state.sim!
  // Dues are part of the starting budgets: move each country's baseline so
  // seeding the organizations into an old save doesn't look like new spending.
  const before: Record<string, number> = {}
  for (const e of Object.values(state.entities)) before[e.id] = Object.values(sim.orgs).filter((o) => o.active && o.memberIds.includes(e.id)).reduce((a, o) => a + duesOf(state, o, e.id), 0)
  seedOrganizations(state)
  for (const e of Object.values(state.entities)) {
    const n = sim.nations[e.id]
    if (!n || n.bonuses.programBaseline == null) continue
    const after = membershipsOf(state, e.id).reduce((a, o) => a + duesOf(state, o, e.id), 0)
    n.bonuses.programBaseline += ((after - before[e.id]) / Math.max(1, e.economy.gdpUsd)) * 100
  }
})

// ------------------------------------------------------------------ votes

export interface VoteResult {
  passed: boolean
  votes: Record<string, Vote>
  reasons: Record<string, string>
  vetoedBy: string[]
}

/** No alliance takes in a country that is already at war: its members would
 *  be in that war the same day. */
const wouldBringWar = (state: WorldState, org: IntlOrg, id: string) => org.kind === 'defense' && Object.values(state.wars).some((w) => w.active && !w.isCivilWar && [...w.attackerIds, ...w.defenderIds].includes(id))

/** The members vote on admitting `applicantId`. */
export function voteOnAdmission(state: WorldState, org: IntlOrg, applicantId: string, rng: () => number): VoteResult {
  const votes: Record<string, Vote> = {}
  const reasons: Record<string, string> = {}
  const weights: Record<string, number> = {}
  const war = wouldBringWar(state, org, applicantId)
  for (const m of org.memberIds) {
    if (!state.entities[m]) continue
    if (war) { votes[m] = 'no'; reasons[m] = 'it is at war, and admitting it would mean joining that war'; weights[m] = state.entities[m].economy.gdpUsd; continue }
    const s = stanceOn(state, m, { kind: 'admit', applicantId, orgId: org.id }, rng())
    votes[m] = s.vote
    reasons[m] = s.reason
    weights[m] = state.entities[m].economy.gdpUsd
  }
  const vetoedBy = org.votingRule === 'unanimity' ? Object.keys(votes).filter((m) => votes[m] === 'no') : org.vetoIds.filter((v) => votes[v] === 'no')
  return { passed: tallyPasses(org.votingRule, votes, weights, org.vetoIds), votes, reasons, vetoedBy }
}

export function admitMember(state: WorldState, org: IntlOrg, id: string, turn: number): void {
  if (org.memberIds.includes(id)) return
  org.memberIds.push(id)
  if (org.treatyId) {
    const t = state.treaties[org.treatyId]
    if (t && !t.memberIds.includes(id)) t.memberIds.push(id)
    const e = state.entities[id]
    if (e && !e.allianceIds.includes(org.treatyId)) e.allianceIds.push(org.treatyId)
  }
  for (const m of org.memberIds) if (m !== id) adjustOpinion(state, id, m, 6)
  const name = state.entities[id]?.name ?? id
  pushNews(state, turn, `${name} Joins ${theOrg(org, true)}`, `${name} has been admitted to ${theOrg(org)} after a vote of its members. It will pay about ${fmtUsd(duesOf(state, org, id))} a year in dues${org.policies.length ? ` and takes part in its policies: ${org.policies.map((p) => ORG_POLICY_LABEL[p]?.toLowerCase() ?? p).join('; ')}` : ''}.`, [id, ...org.memberIds.filter((m) => m !== id).slice(0, 4)], {
    category: 'diplomacy', importance: org.memberIds.length > 20 || org.kind === 'defense' ? 'major' : 'medium', historyCategory: 'organization',
    consequences: [`${name} is now one of ${org.memberIds.length} members.`],
  })
}

export function removeMember(state: WorldState, org: IntlOrg, id: string, turn: number, expelled = false): void {
  if (!org.memberIds.includes(id)) return
  org.memberIds = org.memberIds.filter((m) => m !== id)
  org.vetoIds = org.vetoIds.filter((m) => m !== id)
  if (org.chairId === id) org.chairId = org.memberIds[0] ?? null
  if (org.treatyId) {
    const t = state.treaties[org.treatyId]
    if (t) t.memberIds = t.memberIds.filter((m) => m !== id)
    const e = state.entities[id]
    if (e) e.allianceIds = e.allianceIds.filter((a) => a !== org.treatyId)
  }
  for (const m of org.memberIds) adjustOpinion(state, id, m, expelled ? -12 : -6)
  const name = state.entities[id]?.name ?? id
  if (org.memberIds.length < 2) org.active = false
  pushNews(state, turn, expelled ? `${name} Expelled From ${theOrg(org, true)}` : `${name} Leaves ${theOrg(org, true)}`, `${name} ${expelled ? 'has been expelled from' : 'has formally withdrawn from'} ${theOrg(org)}. ${org.active ? `The organization now has ${org.memberIds.length} members.` : 'With fewer than two members left, the organization has ceased to function.'}${org.policies.includes('single_market') || org.policies.includes('free_trade') ? ` ${name} loses its duty-free access to the members' markets.` : ''}`, [id, ...org.memberIds.slice(0, 4)], {
    category: 'diplomacy', importance: org.memberIds.length > 20 || org.kind === 'defense' ? 'major' : 'medium', historyCategory: 'organization',
  })
}

export interface FoundResult {
  org: IntlOrg | null
  joined: string[]
  declined: { id: string; reason: string }[]
}

const KIND_POLICIES: Record<IntlOrgKind, string[]> = {
  global: ['consultation'],
  defense: ['collective_defense', 'consultation'],
  economic_union: ['single_market', 'consultation'],
  trade: ['free_trade'],
  development_bank: ['development_bank'],
  regional: ['free_trade', 'consultation'],
  energy: ['oil_quota'],
  security: ['consultation'],
}

/** Founds a new organization: each invited country decides whether to join. */
export function foundOrganization(state: WorldState, founderId: string, name: string, kind: IntlOrgKind, inviteeIds: string[], turn: number, rng: () => number, agreed?: string[]): FoundResult {
  const sim = state.sim!
  const joined = [founderId]
  const declined: FoundResult['declined'] = []
  for (const id of inviteeIds) {
    if (id === founderId || !state.entities[id]) continue
    if (agreed?.includes(id)) { joined.push(id); continue }
    const s = stanceOn(state, id, { kind: 'found', founderId, orgKind: kind }, rng())
    if (s.vote === 'yes') joined.push(id)
    else declined.push({ id, reason: s.reason })
  }
  if (joined.length < 2) return { org: null, joined, declined }
  const id = nextSimId(state, 'ORG')
  const abbrev = name.split(/\s+/).filter((w) => /^[A-Z]/.test(w) && !/^(Of|The|And|For)$/.test(w)).map((w) => w[0]).join('') || name.slice(0, 4).toUpperCase()
  const founder = state.entities[founderId]
  const org: IntlOrg = {
    id, name, abbrev: abbrev.length >= 2 ? abbrev : name, kind, hq: founder.capital ?? founder.name, foundedTurn: turn, founderId, memberIds: joined, vetoIds: [],
    votingRule: kind === 'defense' || kind === 'economic_union' ? 'unanimity' : 'majority', chairId: founderId, secretaryGeneral: null,
    budgetUsd: Math.max(0.01e9, memberGdp(state, joined) * 0.00002), policies: [...KIND_POLICIES[kind]], treatyId: null, active: true,
  }
  if (kind === 'defense') {
    const tid = `TREATY-${id}`
    state.treaties[tid] = { id: tid, type: 'defense_pact', memberIds: [...joined], signedTurn: turn, active: true }
    org.treatyId = tid
    for (const m of joined) state.entities[m].allianceIds.push(tid)
  }
  sim.orgs[id] = org
  for (const a of joined) for (const b of joined) if (a < b) adjustOpinion(state, a, b, 8)
  pushNews(state, turn, `${name} Founded`, `${founder.name} and ${joined.length - 1} other ${joined.length === 2 ? 'country' : 'countries'} (${joined.slice(1).map((m) => state.entities[m].name).join(', ')}) have founded the ${name}, headquartered in ${org.hq}. Its aims: ${org.policies.map((p) => ORG_POLICY_LABEL[p]?.toLowerCase() ?? p).join('; ')}.${declined.length ? ` ${declined.map((d) => state.entities[d.id].name).join(', ')} declined to join.` : ''}`, joined, {
    category: 'diplomacy', importance: 'major', historyCategory: 'organization',
  })
  return { org, joined, declined }
}

// ------------------------------------------------------------------ monthly

const fmtUsd = (v: number) => (v >= 1e9 ? `$${(v / 1e9).toFixed(1)} billion` : `$${Math.max(1, Math.round(v / 1e6))} million`)

/** Monthly: keep NATO in step with its treaty, apply each policy, and let
 *  AI countries apply to (or leave) organizations now and then. */
export function advanceOrganizations(state: WorldState, turn: number, rng: () => number): void {
  const sim = state.sim
  if (!sim) return
  if (Object.keys(sim.orgs).length === 0) seedOrganizations(state)
  const growth: Record<string, number> = {}
  const add = (id: string, v: number) => { growth[id] = (growth[id] ?? 0) + v }

  for (const org of Object.values(sim.orgs)) {
    if (!org.active) continue
    // Members that no longer exist (annexed) drop out.
    org.memberIds = org.memberIds.filter((m) => state.entities[m])
    if (org.treatyId) {
      const t = state.treaties[org.treatyId]
      if (t) org.memberIds = t.memberIds.filter((m) => state.entities[m])
    }
    if (org.memberIds.length < 2) { org.active = false; continue }
    const members = new Set(org.memberIds)

    for (const p of org.policies) {
      if (p === 'single_market' || p === 'free_trade') {
        const cap = p === 'single_market' ? 0 : 5
        const bonus = p === 'single_market' ? 0.35 : 0.15
        for (const m of org.memberIds) {
          const n = sim.nations[m]
          if (!n) continue
          for (const [pid, r] of Object.entries(n.trade.tariffsOn)) if (members.has(pid) && r > cap) setBilateralTariff(state, m, pid, cap)
          // The bonus scales with how much of the country's trade is with the bloc.
          const partners = n.trade.importPartners
          const share = partners.length ? partners.filter((x) => members.has(x)).length / partners.length : 0
          add(m, bonus * share)
        }
      } else if (p === 'cohesion_funds') {
        const pool = (org.budgetUsd / 12) * 0.35
        const avg = memberGdp(state, org.memberIds) / Math.max(1, org.memberIds.reduce((a, m) => a + state.entities[m].population.total, 0))
        const poor = org.memberIds.filter((m) => state.entities[m].economy.gdpPerCapitaUsd < avg * 0.9)
        const wsum = poor.reduce((a, m) => a + state.entities[m].population.total, 0)
        for (const m of poor) state.entities[m].economy.treasuryUsd += pool * (state.entities[m].population.total / Math.max(1, wsum))
      } else if (p === 'development_bank') {
        const pool = (org.budgetUsd / 12) * 0.5
        const poor = org.memberIds.filter((m) => state.entities[m].economy.gdpPerCapitaUsd < 15000)
        for (const m of poor) { state.entities[m].economy.treasuryUsd += pool / poor.length; add(m, 0.03) }
      } else if (p === 'tariff_rules') {
        for (const m of org.memberIds) if ((sim.nations[m]?.trade.tariffPct ?? 0) <= 12) add(m, 0.05)
      } else if (p === 'oil_quota') {
        const price = sim.markets.oil?.price ?? 1
        const active = sim.disruptions.some((d) => d.cause === `${org.abbrev} production cut`)
        if (price < 0.88 && !active) {
          for (const m of org.memberIds) sim.disruptions.push({ id: nextSimId(state, 'DIS'), goods: ['oil'], severity: 0.06, sourceId: m, cause: `${org.abbrev} production cut`, untilTurn: turn + 60 })
          pushNews(state, turn, `${org.abbrev} Cuts Oil Output`, `With crude prices ${Math.round((1 - price) * 100)}% below their 2027 level, ${theOrg(org)} has agreed to cut its members' production by about 6% for six months to support the market.`, org.memberIds.slice(0, 6), { category: 'economy', importance: 'major', historyCategory: 'trade' })
        } else if (price > 1.35 && active) {
          sim.disruptions = sim.disruptions.filter((d) => d.cause !== `${org.abbrev} production cut`)
          pushNews(state, turn, `${org.abbrev} Restores Oil Output`, `With crude prices ${Math.round((price - 1) * 100)}% above their 2027 level, ${theOrg(org)} has ended its production cuts early.`, org.memberIds.slice(0, 6), { category: 'economy', importance: 'medium', historyCategory: 'trade' })
        }
      } else if (p === 'consultation' && turn % 30 === 0) {
        // Members drift a little closer, up to a friendly ceiling.
        const ids = org.memberIds.length > 40 ? [] : org.memberIds
        for (const a of ids) for (const b of ids) if (a < b && opinionOf(state, a, b) < 35) adjustOpinion(state, a, b, 0.6)
      }
    }
    // The chair rotates once a year.
    if (turn % 122 < 10 && org.memberIds.length > 1) org.chairId = org.memberIds[Math.floor(turn / 122) % org.memberIds.length]
  }
  for (const [id, n] of Object.entries(sim.nations)) n.bonuses.orgGrowth = round(clamp(growth[id] ?? 0, 0, 0.6), 3)

  aiApplications(state, turn, rng)
}

/** Now and then a country that is close to a bloc applies to join it, or
 *  one that has fallen out with its members leaves. At most one a month. */
function aiApplications(state: WorldState, turn: number, rng: () => number): void {
  if (rng() > 0.35) return
  const sim = state.sim!
  const orgs = Object.values(sim.orgs).filter((o) => o.active && o.id !== 'UN' && o.id !== 'WTO')
  const candidates: { id: string; org: IntlOrg; score: number; leave: boolean }[] = []
  for (const org of orgs) {
    const def = DEF_BY_ID[org.id]
    const sample = org.memberIds.slice(0, 12)
    for (const e of Object.values(state.entities)) {
      if (e.isPlayerControlled || e.kind !== 'country') continue
      const member = org.memberIds.includes(e.id)
      if (!member && ((def && !def.eligible(state, e.id)) || wouldBringWar(state, org, e.id))) continue
      if (!member && !def && !org.memberIds.some((m) => geo(state.entities[m]).subregion === geo(e).subregion)) continue
      const avg = sample.reduce((a, m) => a + opinionOf(state, e.id, m), 0) / Math.max(1, sample.length)
      const d = doctrineFor(e)
      if (org.kind === 'defense' && d.neutral) continue
      if (!member && avg > 30) candidates.push({ id: e.id, org, score: avg / 100 + d.diplomacy * 0.3, leave: false })
      if (member && avg < -30) candidates.push({ id: e.id, org, score: -avg / 100, leave: true })
    }
  }
  if (!candidates.length) return
  // One change of membership per organization a year.
  const recent = new Set<string>()
  for (let i = sim.history.length - 1; i >= 0 && sim.history[i].turn > turn - 122; i--) {
    const h = sim.history[i]
    if (h.category === 'organization') for (const o of orgs) if (h.title.endsWith(o.abbrev) || h.title.includes(` ${o.abbrev} `) || h.title.startsWith(o.abbrev)) recent.add(o.id)
  }
  const open = candidates.filter((c) => !recent.has(c.org.id))
  if (!open.length) return
  candidates.length = 0
  candidates.push(...open)
  candidates.sort((a, b) => b.score - a.score)
  const c = candidates[Math.floor(rng() * Math.min(3, candidates.length))]
  const name = state.entities[c.id].name
  if (c.leave) return removeMember(state, c.org, c.id, turn)
  const r = voteOnAdmission(state, c.org, c.id, rng)
  noteBallot(state, c.org.id, c.id, r.votes, r.passed, turn)
  if (r.passed) admitMember(state, c.org, c.id, turn)
  else {
    const against = (r.vetoedBy.length ? r.vetoedBy : Object.keys(r.votes).filter((m) => r.votes[m] === 'no')).slice(0, 3).map((m) => state.entities[m]?.name ?? m)
    pushNews(state, turn, `${theOrg(c.org, true, false)} Rejects ${name}'s Application`, `${name} applied to join ${theOrg(c.org)}, but the members turned it down${against.length ? ` -- ${against.join(', ')} ${against.length === 1 ? 'voted' : 'voted'} against` : ''}.`, [c.id, ...c.org.memberIds.slice(0, 3)], { category: 'diplomacy', importance: 'medium', historyCategory: 'organization' })
  }
}
