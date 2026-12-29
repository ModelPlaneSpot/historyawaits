import type { Movement, NationSim, Region, WorldEntity, WorldState } from '@/domain/schemas'
import { adjustOpinion, setRelationStatus } from '../modules/diplomacy'
import { pushNews } from '../modules/news'
import { applyGrantIndependence, transferRegion } from '../modules/territory'
import { isAlive } from '@/igpt/context'
import { composeBonuses } from './budget'
import { moneyIn, refuse, registerOrders, usdText } from './civicOrders'
import { nationOf, registerUpgrade } from './core'
import { clamp, drift, hash01, nextSimId, round } from './ids'
import { leaning } from './parties'
import { REGION_FACTS } from './regionShares'

/**
 * Regions with a will of their own, monthly. Unrest in each region follows
 * the country's mood, the region's wealth and roads. Independence movements
 * gain support when the government is unpopular or heavy-handed and lose it
 * when regions get money and self-rule. A movement with wide support demands
 * a referendum; a binding "yes" creates a new country, with its people,
 * economy and part of the army. Where voting is impossible, some take up arms.
 */
type Seed = [country: string, name: string, support: number, autonomy: number, armed: boolean, regions: string[]]
/** Movements that exist today. Support is an estimate from polls or reports. */
const SEEDS: Seed[] = [
  ['ESP', 'Catalonia', 40, 65, false, ['Barcelona', 'Gerona', 'Lérida', 'Tarragona']],
  ['ESP', 'Basque Country', 23, 80, false, ['Gipuzkoa', 'Bizkaia', 'Álava']],
  ['GBR', 'Scotland', 46, 65, false, ['Scottish Borders', 'Dumfries and Galloway', 'Clackmannanshire', 'Stirling', 'Falkirk', 'West Lothian', 'Edinburgh', 'Midlothian', 'East Lothian', 'South Ayrshire', 'North Ayshire', 'Inverclyde', 'Renfrewshire', 'West Dunbartonshire', 'Argyll and Bute', 'Highland', 'Moray', 'Aberdeenshire', 'Aberdeen', 'Angus', 'Dundee', 'Perthshire and Kinross', 'Fife', 'Eilean Siar', 'Orkney', 'Shetland Islands', 'North Lanarkshire', 'East Dunbartonshire', 'Glasgow', 'East Renfrewshire', 'East Ayrshire', 'South Lanarkshire']],
  ['CAN', 'Quebec', 35, 60, false, ['Québec']], ['CAN', 'Alberta', 24, 55, false, ['Alberta']],
  ['BEL', 'Flanders', 32, 75, false, ['West Flanders', 'East Flanders', 'Antwerp', 'Limburg', 'Flemish Brabant']],
  ['FRA', 'Corsica', 28, 35, false, ['Haute-Corse', 'Corse-du-Sud']],
  ['ITA', 'South Tyrol', 28, 80, false, ['Bozen']],
  ['IRQ', 'Kurdistan', 78, 75, false, ['Dihok', 'Arbil', 'As-Sulaymaniyah']],
  ['TUR', 'Turkish Kurdistan', 32, 5, false, ['Sirnak', 'Hakkari', 'Van', 'Mardin', 'Diyarbakir', 'Batman', 'Siirt', 'Bitlis', 'Mus', 'Agri', 'Tunceli', 'Bingöl']],
  ['IRN', 'Iranian Kurdistan', 38, 5, true, ['Kordestan']],
  ['IRN', 'Baluchestan', 34, 5, true, ['Sistan and Baluchestan']],
  ['PAK', 'Balochistan', 45, 20, true, ['Baluchistan']],
  ['IND', 'Kashmir', 45, 20, true, ['Jammu and Kashmir']], ['IND', 'Nagaland', 30, 45, false, ['Nagaland']],
  ['CHN', 'Tibet', 45, 8, false, ['Xizang']], ['CHN', 'Xinjiang', 40, 8, false, ['Xinjiang']],
  ['RUS', 'Chechnya', 30, 45, false, ['Chechnya']], ['RUS', 'Tatarstan', 20, 25, false, ['Tatarstan']],
  ['IDN', 'Papua', 55, 35, true, ['Papua', 'Papua Barat']], ['IDN', 'Aceh', 28, 65, false, ['Aceh']],
  ['NGA', 'Biafra', 38, 15, true, ['Abia', 'Anambra', 'Ebonyi', 'Enugu', 'Imo']],
  ['ETH', 'Tigray', 48, 35, false, ['Tigray']], ['ETH', 'Oromia', 28, 40, true, ['Oromiya']],
  ['CMR', 'Ambazonia', 50, 12, true, ['Nord-Ouest', 'Sud-Ouest']],
  ['SEN', 'Casamance', 22, 15, false, ['Ziguinchor', 'Sédhiou', 'Kolda']],
  ['AGO', 'Cabinda', 42, 8, true, ['Cabinda']], ['COD', 'Katanga', 26, 20, false, ['Katanga']],
  ['MLI', 'Azawad', 48, 15, true, ['Kidal', 'Gao', 'Timbuktu']],
  ['MMR', 'Kachin', 52, 30, true, ['Kachin']], ['MMR', 'Rakhine', 55, 30, true, ['Rakhine']], ['MMR', 'Shan State', 42, 35, true, ['Shan']],
  ['THA', 'Patani', 34, 10, true, ['Pattani', 'Yala', 'Narathiwat']],
  ['PHL', 'Bangsamoro', 30, 70, false, ['Lanao del Sur', 'Maguindanao', 'Basilan', 'Sulu', 'Tawi-Tawi']],
  ['BIH', 'Republika Srpska', 58, 80, false, ['Banja Luka', 'Doboj', 'Bijeljina', 'Vlasenica', 'Sarajevo-romanija', 'Foča', 'Trebinje']],
  ['MDA', 'Transnistria', 68, 85, false, ['Transnistria', 'Stîngă Nistrului', 'Camenca', 'Grigoriopol', 'Bender']],
  ['GEO', 'Abkhazia', 72, 90, false, ['Abkhazia']],
  ['YEM', 'South Yemen', 58, 45, true, ['`Adan', 'Lahij', 'Abyan', 'Shabwah', 'Hadramawt', 'Al Mahrah', 'Al Dali\'']],
  ['PNG', 'Bougainville', 90, 75, false, ['North Solomons']],
  ['TZA', 'Zanzibar', 32, 65, false, ['Zanzibar South and Central', 'Kaskazini-Unguja', 'Zanzibar West', 'Kusini-Pemba', 'Kaskazini-Pemba']],
  ['MYS', 'Sarawak', 22, 50, false, ['Sarawak']], ['USA', 'Texas', 18, 60, false, ['Texas']],
  ['DZA', 'Kabylia', 26, 5, false, ['Tizi Ouzou', 'Béjaïa']], ['AUS', 'Western Australia', 15, 60, false, ['Western Australia']],
  ['BOL', 'Santa Cruz', 28, 45, false, ['Santa Cruz']], ['BRA', 'Southern Brazil', 12, 35, false, ['Rio Grande do Sul', 'Santa Catarina', 'Paraná']],
  ['LKA', 'Tamil Eelam', 30, 15, false, ['Yāpanaya', 'Kilinŏchchi', 'Mulativ', 'Vavuniyāva', 'Mannārama']],
  ['SYR', 'Rojava', 55, 60, false, ['Hasaka (Al Haksa)']], ['ZAF', 'Western Cape', 26, 40, false, ['Western Cape']],
]

/** Puts real populations on the regions we know; the rest share what is left. */
function realShares(state: WorldState): void {
  for (const [c, facts] of Object.entries(REGION_FACTS)) {
    const e = state.entities[c]
    const own = Object.values(state.regions).filter((r) => r.countryId === c)
    // A country that has lost or won land keeps the shares it was given then.
    if (!e || !own.length || own.some((r) => r.controllerId !== c)) continue
    const people = e.population.total / 1e6
    const known = new Map(facts.map(([name, m, income]) => [name, { m, income }]))
    const share = own.map((r) => (known.has(r.name) ? known.get(r.name)!.m / people : null))
    const taken = share.reduce<number>((a, v) => a + (v ?? 0), 0)
    const weight = own.reduce((a, r, i) => a + (share[i] == null ? r.populationShare : 0), 0)
    const left = weight > 0 ? Math.max(0.02, 1 - taken) : 0
    const total = taken + left
    const pop = own.map((r, i) => (share[i] ?? (r.populationShare / weight) * left) / total)
    // Known incomes stand; the others earn what makes the average come out.
    const knownGdp = own.reduce((a, r, i) => a + (share[i] == null ? 0 : pop[i] * known.get(r.name)!.income), 0)
    const restPop = own.reduce((a, _r, i) => a + (share[i] == null ? pop[i] : 0), 0)
    const rest = restPop > 0 ? clamp((1 - knownGdp) / restPop, 0.5, 1.6) : 1
    const gdp = own.map((r, i) => pop[i] * (share[i] == null ? rest : known.get(r.name)!.income))
    const sum = gdp.reduce((a, v) => a + v, 0)
    own.forEach((r, i) => { r.populationShare = round(Math.min(1, pop[i]), 6); r.gdpShare = round(Math.min(1, gdp[i] / sum), 6) })
  }
}

registerUpgrade(18, (state) => {
  const sim = state.sim!
  if (sim.movements) return
  realShares(state)
  const byName = new Map<string, Region>()
  for (const r of Object.values(state.regions)) if (r.controllerId === r.countryId) byName.set(`${r.countryId}|${r.name}`, r)
  sim.movements = SEEDS.flatMap(([c, name, support, autonomy, armed, regions]) => {
    const ids = regions.map((x) => byName.get(`${c}|${x}`)?.id).filter((x): x is string => !!x)
    return ids.length && state.entities[c] ? [{ id: nextSimId(state, 'MOV'), countryId: c, name, regionIds: ids, support, autonomy, armed, demandTurn: null, referendumTurn: null, lastReferendum: null, status: 'active' as const, sinceTurn: 0 }] : []
  })
})

/** Who governs a region: derived from the country's parties and local mood. */
export function regionalGovernment(state: WorldState, r: Region): { party: string; leaning: string; approval: number; opposition: boolean } | null {
  const e = state.entities[r.controllerId]
  const n = state.sim?.nations[r.controllerId]
  if (!e || !n || e.government.type !== 'democracy') return null
  const parties = e.parties.filter((p) => (n.politics.seats[p.id] ?? p.seatShare) >= 4)
  if (!parties.length) return null
  // Unhappy regions elect the opposition; each keeps its own leanings.
  const anger = (r.unrest - 25) / 60 + (45 - n.politics.approval) / 100
  const w = parties.map((p) => ({ p, v: (n.politics.seats[p.id] ?? p.seatShare) * (0.45 + hash01(`${r.id}|${p.id}|region`) * 1.5) * (n.politics.coalition.includes(p.id) ? 1 - anger : 1 + anger) }))
  // The last regional election counts, if there was one (sim/affairs).
  const elected = state.sim!.affairs?.regionParty[r.id]
  const top = (elected ? parties.find((p) => p.id === elected) : undefined) ?? w.sort((a, b) => b.v - a.v)[0].p
  return { party: top.name, leaning: leaning(top), approval: Math.round(clamp(n.politics.approval * 0.5 + (60 - r.unrest) * 0.5 + (r.infrastructureLevel - 50) * 0.1, 3, 92)), opposition: !n.politics.coalition.includes(top.id) }
}

export const movementsIn = (state: WorldState, id: string): Movement[] => (state.sim?.movements ?? []).filter((m) => m.countryId === id && m.status === 'active')

export function advanceRegions(state: WorldState, turn: number, rng: () => number): void {
  const sim = state.sim
  if (!sim) return
  for (const r of Object.values(state.regions)) {
    const e = state.entities[r.controllerId]
    if (!e) continue
    // Richer regions with good roads are calmer.
    const wealth = r.populationShare > 0 ? clamp(r.gdpShare / r.populationShare, 0.3, 3) : 1
    r.unrest = round(clamp(drift(r.unrest, e.population.unrest - (wealth - 1) * 6 - (r.infrastructureLevel - 45) * 0.1, 0.06), 0, 100), 2)
  }
  const cost = new Map<string, number>()
  const mood = new Map<string, number>()
  for (const m of [...(sim.movements ?? [])]) {
    if (m.status !== 'active') continue
    const e = state.entities[m.countryId]
    const n = sim.nations[m.countryId]
    m.regionIds = m.regionIds.filter((id) => state.regions[id]?.controllerId === m.countryId)
    if (!e || !n || !isAlive(e) || !m.regionIds.length) { m.status = 'faded'; continue }
    support(state, n, m, turn)
    cost.set(e.id, (cost.get(e.id) ?? 0) + (m.autonomy / 100) * 0.05)
    if (m.armed) insurgency(state, e, n, m, turn, rng)
    if (m.referendumTurn != null) {
      if (turn >= m.referendumTurn) countReferendum(state, e, n, m, turn, rng)
      continue
    }
    demand(state, e, n, m, turn, rng)
    if (m.demandTurn != null) mood.set(e.id, (mood.get(e.id) ?? 0) - 1)
  }
  if (rng() < 0.02) newMovement(state, turn, rng)
  sim.movements = (sim.movements ?? []).filter((m) => m.status === 'active' || turn - m.sinceTurn < 2400).slice(-90)
  for (const [id, n] of Object.entries(sim.nations)) {
    const c = cost.get(id) ?? 0
    if (!c && !n.bonuses.regionCost) continue
    n.bonuses.region0 ??= round(c, 3)
    n.bonuses.regionCost = round(c - n.bonuses.region0, 3)
    n.bonuses.regionMood = round(clamp(mood.get(id) ?? 0, -3, 0))
    composeBonuses(n)
  }
}

function support(state: WorldState, n: NationSim, m: Movement, turn: number): void {
  const b = n.bonuses
  const key = `mv${m.id}`
  // The level it returns to; policy and events move it.
  b[key] ??= m.support
  const unrest = m.regionIds.reduce((a, id) => a + (state.regions[id]?.unrest ?? 0), 0) / m.regionIds.length
  const goal = clamp(b[key] + (42 - n.politics.approval) * 0.25 + (unrest - 28) * 0.15 + (n.finance ? (2 - n.finance.realGrowthPct) * 0.7 : 0) - (n.bonuses[`${key}aid`] ?? 0), 2, 96)
  m.support = round(clamp(drift(m.support, goal, 0.05) + (hash01(`${m.id}|${turn}`) - 0.5) * 1.2, 1, 97), 1)
  if (n.bonuses[`${key}aid`]) n.bonuses[`${key}aid`] = round(n.bonuses[`${key}aid`] * 0.985)
}

function insurgency(state: WorldState, e: WorldEntity, n: NationSim, m: Movement, turn: number, rng: () => number): void {
  n.bonuses.regionGrowth = -0.05
  const strength = (m.support / 100) * clamp((70 - e.government.stability) / 50, 0.1, 1.2)
  if (rng() < strength * 0.12) {
    const r = state.regions[m.regionIds[Math.floor(rng() * m.regionIds.length)]]
    r.unrest = clamp(r.unrest + 8, 0, 100)
    r.infrastructureLevel = clamp(r.infrastructureLevel - 2, 0, 100)
    e.government.stability = clamp(e.government.stability - 0.6, 0, 100)
    e.military.personnelActive = Math.max(0, Math.round(e.military.personnelActive * 0.9995))
    if (e.population.total > 4e7 || e.isPlayerControlled) pushNews(state, turn, `Fighters Attack Army Post in ${r.name}`, `Fighters who want an independent ${m.name} have attacked government forces in ${r.name}, ${e.name}. About ${Math.round(m.support)}% of people there support independence.`, [e.id], { category: 'terrorism', importance: e.isPlayerControlled ? 'medium' : 'minor', historyCategory: 'protest', causes: [`The struggle over ${m.name}`], locationRegionId: r.id, locationEntityId: e.id })
  }
  if (m.support < 22 || m.autonomy > 70) {
    m.armed = false
    if (e.population.total > 4e7 || e.isPlayerControlled) pushNews(state, turn, `Fighters in ${m.name} Lay Down Their Arms`, `The armed movement for an independent ${m.name} has announced the end of its campaign${m.autonomy > 70 ? ', content with self-rule' : ', having lost the support of the people'}.`, [e.id], { category: 'politics', importance: 'medium', historyCategory: 'government', causes: [m.autonomy > 70 ? 'Wide self-rule' : 'Fading support'] })
  }
}

function demand(state: WorldState, e: WorldEntity, n: NationSim, m: Movement, turn: number, rng: () => number): void {
  const free = e.government.type === 'democracy'
  const recent = m.lastReferendum && turn - m.lastReferendum.turn < 1200
  if (m.demandTurn == null && m.support > 50 && !recent && rng() < 0.05) {
    m.demandTurn = turn
    if (e.isPlayerControlled || e.population.total > 2e7 || e.economy.gdpUsd > 3e11) pushNews(state, turn, `${m.name} Demands a Vote on Independence`, `Leaders in ${m.name} are calling for a referendum on leaving ${e.name}; polls put support for independence at ${Math.round(m.support)}%.${e.isPlayerControlled ? ` You can "hold a referendum in ${m.name}", "grant autonomy to ${m.name}", "invest in ${m.name}" or "crack down on separatists in ${m.name}".` : ''}`, [e.id], { category: 'politics', importance: 'major', historyCategory: 'government', causes: [`Support for independence at ${Math.round(m.support)}%`, `Government approval of ${Math.round(n.politics.approval)}%`], consequences: ['Pressure on the government'], locationRegionId: m.regionIds[0], locationEntityId: e.id })
  }
  if (m.demandTurn == null) return
  if (m.support < 40) { m.demandTurn = null; return }
  if (e.id === state.playerEntityId && !state.igpt.autopilot) return
  if (turn - m.demandTurn < 60) return
  // Other governments: self-rule in democracies, now and then a vote; elsewhere, police.
  if (free && rng() < 0.012 && m.support < 62) callReferendum(state, e, m, turn)
  else if (free && m.autonomy < 85 && rng() < 0.05) giveAutonomy(state, n, m)
  else if (!free && rng() < 0.05) crackdown(state, e, n, m)
}

function callReferendum(state: WorldState, e: WorldEntity, m: Movement, turn: number): void {
  m.referendumTurn = turn + 60
  m.demandTurn = null
  if (!e.isPlayerControlled) pushNews(state, turn, `${e.name} Agrees to Independence Vote in ${m.name}`, `The people of ${m.name} will vote in six months on whether to leave ${e.name}. Polls put support at ${Math.round(m.support)}%.`, [e.id], { category: 'politics', importance: 'major', historyCategory: 'election', causes: [`The demands of ${m.name}`], consequences: ['A binding referendum in six months'] })
}
function giveAutonomy(state: WorldState, n: NationSim, m: Movement): void {
  m.autonomy = clamp(m.autonomy + 20, 0, 95)
  const key = `mv${m.id}`
  n.bonuses[key] = round(clamp((n.bonuses[key] ?? m.support) - 9, 5, 95))
  m.support = round(clamp(m.support - 4, 1, 97), 1)
  m.demandTurn = null
  for (const id of m.regionIds) if (state.regions[id]) state.regions[id].unrest = clamp(state.regions[id].unrest - 8, 0, 100)
}
function crackdown(state: WorldState, e: WorldEntity, n: NationSim, m: Movement): void {
  const key = `mv${m.id}`
  n.bonuses[key] = round(clamp((n.bonuses[key] ?? m.support) + 5, 5, 95))
  m.support = round(clamp(m.support - (e.government.type === 'democracy' ? 1 : 6), 1, 97), 1)
  m.autonomy = clamp(m.autonomy - 10, 0, 100)
  m.demandTurn = null
  for (const id of m.regionIds) if (state.regions[id]) state.regions[id].unrest = clamp(state.regions[id].unrest + 12, 0, 100)
  e.population.unrest = clamp(e.population.unrest + 2, 0, 100)
  if (!m.armed && m.support > 45 && hash01(`${m.id}|${n.politics.approval}`) < 0.3) m.armed = true
  for (const x of Object.values(state.entities).filter((c) => c.government.type === 'democracy' && c.id !== e.id).sort((a, b) => b.economy.gdpUsd - a.economy.gdpUsd).slice(0, 8)) adjustOpinion(state, x.id, e.id, -2)
}

function countReferendum(state: WorldState, e: WorldEntity, n: NationSim, m: Movement, turn: number, rng: () => number): void {
  // Undecided voters lean to what they know; the campaign can surprise.
  const yes = round(clamp(m.support - 1.5 + (rng() - 0.5) * 9, 3, 97), 1)
  m.referendumTurn = null
  m.lastReferendum = { turn, yesPct: yes }
  if (yes <= 50) {
    n.bonuses[`mv${m.id}`] = round(Math.max(8, (n.bonuses[`mv${m.id}`] ?? m.support) - 8))
    m.support = round(Math.max(5, m.support - 4), 1)
    n.politics.decisionMood += 3
    pushNews(state, turn, `${m.name} Votes to Stay in ${e.name}`, `In the independence referendum, ${yes}% voted to leave and ${round(100 - yes, 1)}% to stay. The question is expected to rest for a decade.`, [e.id], { category: 'politics', importance: 'major', historyCategory: 'election', causes: ['A referendum agreed by the government'], consequences: ['The country stays whole'] })
    return
  }
  becomeCountry(state, e, m, turn, yes)
}

/** Turns a movement's regions into a country; returns its id. */
export function becomeCountry(state: WorldState, parent: WorldEntity, m: Movement, turn: number, yes: number): string | null {
  const regions = m.regionIds.map((id) => state.regions[id]).filter((r) => r?.controllerId === parent.id)
  if (!regions.length || regions.length >= parent.territoryRegionIds.length) return null
  const people = regions.reduce((a, r) => a + r.populationShare, 0)
  const wealth = regions.reduce((a, r) => a + r.gdpShare, 0)
  const before = { pop: parent.population.total, gdp: parent.economy.gdpUsd, treasury: parent.economy.treasuryUsd, debt: parent.economy.debtToGdpPct, men: parent.military.personnelActive }
  const largest = [...regions].sort((a, b) => b.populationShare - a.populationShare)[0]
  const id = applyGrantIndependence(state, parent.id, largest.id, turn)
  if (!id) return null
  const e = state.entities[id]
  const oldCapital = parent.territoryRegionIds.map((r) => state.regions[r]).find((r) => r?.isCapitalRegion)
  for (const r of regions) {
    if (r.id !== largest.id) {
      transferRegion(state, r.id, id, turn, false)
      r.originCountryId ??= r.countryId
      r.acquired = { kind: 'independence', turn, fromId: parent.id }
      r.countryId = id
    }
    r.disputed = false
    r.populationShare = round(r.populationShare / Math.max(1e-6, people), 5)
    r.gdpShare = round(r.gdpShare / Math.max(1e-6, wealth), 5)
  }
  if (!oldCapital) {
    const next = parent.territoryRegionIds.map((r) => state.regions[r]).filter(Boolean).sort((a, b) => b.populationShare - a.populationShare)[0]
    if (next) next.isCapitalRegion = true
  }
  for (const rid of parent.territoryRegionIds) {
    const r = state.regions[rid]
    if (!r) continue
    r.populationShare = clamp(round(r.populationShare / Math.max(0.01, 1 - people), 5), 0, 1)
    r.gdpShare = clamp(round(r.gdpShare / Math.max(0.01, 1 - wealth), 5), 0, 1)
  }
  // People, output, debt and soldiers are divided, never duplicated.
  e.name = m.name
  e.officialName = `Republic of ${m.name}`
  e.population.total = Math.round(before.pop * people)
  parent.population.total = before.pop - e.population.total
  e.economy.gdpUsd = before.gdp * wealth
  parent.economy.gdpUsd = before.gdp - e.economy.gdpUsd
  e.economy.treasuryUsd = before.treasury * wealth
  parent.economy.treasuryUsd = before.treasury - e.economy.treasuryUsd
  e.economy.debtToGdpPct = before.debt
  e.economy.gdpPerCapitaUsd = e.economy.gdpUsd / Math.max(1, e.population.total)
  e.military.personnelActive = Math.round(before.men * people * 0.5)
  parent.military.personnelActive = before.men - e.military.personnelActive
  e.government.stability = 52
  setRelationStatus(state, parent.id, id, 'neutral')
  adjustOpinion(state, parent.id, id, 25)
  adjustOpinion(state, id, parent.id, 25)
  // Lines of the parent's economy move with the factories and mines.
  const pn = state.sim!.nations[parent.id]
  nationOf(state, id)
  const cn = state.sim!.nations[id]
  if (pn && cn) {
    for (const k of ['prod', 'cons', 'reserves'] as const) for (let i = 0; i < pn.trade[k].length; i++) {
      const part = pn.trade[k][i] * (k === 'cons' ? people : wealth)
      cn.trade[k][i] = round(part, 4)
      pn.trade[k][i] = round(pn.trade[k][i] - part, 4)
    }
    cn.trade.openness = pn.trade.openness
    const c = pn.society?.cohorts
    if (c) pn.society!.cohorts = c.map((x) => Math.round(x * (1 - people)))
    pn.politics.decisionMood -= 10
    // The parent's growth record starts again from its new size.
    for (const n of [pn, cn]) {
      if (n.finance) { n.finance.realGdpUsd = n === pn ? n.finance.realGdpUsd * (1 - wealth) : e.economy.gdpUsd }
      n.bonuses.finGdp = n === pn ? parent.economy.gdpUsd : e.economy.gdpUsd
      delete n.bonuses.force
      delete n.bonuses.perWorker0
    }
    if (pn.climate) { pn.climate.co20 = round(pn.climate.co20 * (1 - wealth)); pn.climate.co2Mt = round(pn.climate.co2Mt * (1 - wealth)); pn.climate.energy0 = 0 }
  }
  parent.government.stability = clamp(parent.government.stability - 10, 0, 100)
  m.status = 'independent'
  const last = state.news[state.news.length - 1]
  if (last && last.turn === turn && last.headline.includes('declares independence')) state.news.pop()
  pushNews(state, turn, `${m.name} Becomes Independent`, `${yes}% voted to leave ${parent.name}, and ${m.name} is now a country of ${(e.population.total / 1e6).toFixed(1)} million people. It takes ${Math.round(wealth * 100)}% of the old state's economy and its share of the debt.`, [parent.id, id], { category: 'territorial', importance: 'critical', historyCategory: 'territorial', causes: [`A referendum with ${yes}% in favour`], consequences: ['A new country', `${parent.name} loses ${Math.round(people * 100)}% of its population`], locationRegionId: largest.id })
  return id
}

/** Long neglect makes new movements, in large countries with angry regions. */
function newMovement(state: WorldState, turn: number, rng: () => number): void {
  const taken = new Set((state.sim!.movements ?? []).filter((m) => m.status === 'active').flatMap((m) => m.regionIds))
  const c = Object.values(state.regions).filter((r) => r.unrest > 48 && !r.isCapitalRegion && !taken.has(r.id) && r.controllerId === r.countryId && (state.entities[r.controllerId]?.territoryRegionIds.length ?? 0) > 5 && r.populationShare > 0.01)
  const r = c[Math.floor(rng() * c.length)]
  if (!r) return
  const e = state.entities[r.controllerId]
  state.sim!.movements!.push({ id: nextSimId(state, 'MOV'), countryId: e.id, name: r.name, regionIds: [r.id], support: 22, autonomy: 10, armed: false, demandTurn: null, referendumTurn: null, lastReferendum: null, status: 'active', sinceTurn: turn })
  if (e.isPlayerControlled || e.population.total > 3e7) pushNews(state, turn, `Independence Movement Founded in ${r.name}`, `Angry at the government of ${e.name}, activists in ${r.name} have founded a movement for independence. About a fifth of people there support it.`, [e.id], { category: 'politics', importance: 'medium', historyCategory: 'protest', causes: [`Unrest in ${r.name}`], locationRegionId: r.id, locationEntityId: e.id })
}

// ------------------------------------------------------------------ orders

const plain = (x: string) => x.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/^the\s+/, '').trim()
function movementNamed(state: WorldState, id: string, name: string): Movement | null {
  const q = plain(name)
  return q.length < 3 ? null : (movementsIn(state, id).find((m) => plain(m.name) === q) ?? movementsIn(state, id).find((m) => plain(m.name).includes(q) || q.includes(plain(m.name)) || m.regionIds.some((r) => plain(state.regions[r]?.name ?? '') === q)) ?? null)
}
const need = (s: WorldState, id: string, name: string): Movement => movementNamed(s, id, name) ?? refuse(`There is no independence movement in "${name}". ${movementsIn(s, id).length ? `Those in your country: ${movementsIn(s, id).map((m) => m.name).join(', ')}.` : 'Your country has none.'}`)
const ownRegions = (s: WorldState, id: string, name: string): { label: string; ids: string[] } => {
  const m = movementNamed(s, id, name)
  if (m) return { label: m.name, ids: m.regionIds }
  const r = s.entities[id].territoryRegionIds.map((x) => s.regions[x]).filter(Boolean)
  const hit = r.find((x) => plain(x.name) === plain(name)) ?? r.find((x) => plain(x.name).includes(plain(name)))
  return hit ? { label: hit.name, ids: [hit.id] } : refuse(`You control no region called "${name}".`)
}

registerOrders(
  {
    kind: 'region_vote', category: 'government', importance: 'major', prompt: 'region_vote|<region> (binding independence referendum in one of your regions)',
    parse: (t) => { const m = t.match(/\b(?:hold|call|allow|organi[sz]e|agree\s+to|permit)\b.*\breferendum\b.*?\b(?:in|for|on\s+(?:the\s+)?independence\s+(?:of|in|for))\s+(?:the\s+)?(.+)$/i); return m && !/\bbill\b/i.test(t) ? { detail: m[1].replace(/\s+on\s+independence$/i, '').trim() } : null },
    label: (p) => `Hold an independence referendum in ${p.detail}`,
    headline: (p, _w, A) => `${A} Agrees to Independence Vote in ${p.detail}`,
    mood: () => -2,
    apply: (d, id, p, turn) => {
      const m = need(d, id, p.detail)
      if (m.referendumTurn != null) refuse(`A referendum in ${m.name} is already planned.`)
      callReferendum(d, d.entities[id], m, turn)
      return `${m.name} will vote in six months. The result is binding: with more than half in favour, it becomes a country of its own and takes its people, economy and share of the debt. Polls put support at ${Math.round(m.support)}%; money and self-rule can still change minds.`
    },
  },
  {
    kind: 'region_autonomy', category: 'government', prompt: 'region_autonomy|<region> (grant self-rule)',
    parse: (t) => { const m = t.match(/\b(?:grant|give|offer|expand|increase|more)\b.*\b(?:autonomy|self[- ](?:rule|government)|devolution)\b\s+(?:to|for|in)\s+(?:the\s+)?(.+)$/i) ?? t.match(/\bgive\s+(?:the\s+)?(.+?)\s+(?:more\s+)?(?:autonomy|self[- ]rule)/i); return m ? { detail: m[1].trim() } : null },
    label: (p) => `Give ${p.detail} more self-rule`,
    headline: (p, _w, A) => `${A} Grants ${p.detail} More Self-Rule`,
    lean: () => 0.2,
    mood: () => -0.8,
    apply: (d, id, p) => {
      const m = need(d, id, p.detail)
      if (m.autonomy >= 95) refuse(`${m.name} already governs itself in everything but name.`)
      const before = m.autonomy
      giveAutonomy(d, d.sim!.nations[id], m)
      return `${m.name}'s self-rule goes from ${before} to ${m.autonomy} out of 100. Calls for independence soften over the coming years (support is ${Math.round(m.support)}%), and the region costs the budget a little more.`
    },
  },
  {
    kind: 'region_crackdown', category: 'government', importance: 'major', prompt: 'region_crackdown|<region> (police action against separatists in your own region)',
    parse: (t) => { const m = t.match(/\b(?:crack\s+down\s+on|suppress|arrest|ban|outlaw|crush)\b.*\b(?:separatis\w+|independence\s+movement|secession\w*)\b(?:\s+(?:in|of|from)\s+(?:the\s+)?(.+))?$/i); return m ? { detail: (m[1] ?? '').trim() } : null },
    label: (p) => `Crack down on separatists${p.detail ? ` in ${p.detail}` : ''}`,
    headline: (p, _w, A) => `${A} Cracks Down on Separatists${p.detail ? ` in ${p.detail}` : ''}`,
    mood: () => -1,
    apply: (d, id, p) => {
      const m = p.detail ? need(d, id, p.detail) : (movementsIn(d, id).sort((a, b) => b.support - a.support)[0] ?? refuse('Your country has no independence movement.'))
      crackdown(d, d.entities[id], d.sim!.nations[id], m)
      return `Leaders of the movement in ${m.name} are arrested and its marches banned. Open support drops to ${Math.round(m.support)}%, but anger grows underneath, democracies abroad object${m.armed ? ', and some of its members have taken up arms' : ''}.`
    },
  },
  {
    kind: 'region_invest', category: 'economy', prompt: 'region_invest|<region> (quantity = USD; roads, jobs and services in one of your regions)',
    parse: (t, { world, me }) => {
      const m = t.match(/\b(?:invest|spend)\b.*\b(?:in|on)\s+(?:the\s+)?(?:region\s+(?:of\s+)?|province\s+(?:of\s+)?)?(.+?)(?:\s+(?:region|province))?$/i)
      if (!m) return null
      const q = plain(m[1])
      const own = me.territoryRegionIds.some((r) => plain(world.regions[r]?.name ?? '') === q) || (world.sim?.movements ?? []).some((x) => x.countryId === me.id && x.status === 'active' && plain(x.name) === q)
      return own ? { detail: m[1].trim(), quantity: moneyIn(t) } : null
    },
    label: (p) => `Invest ${p.quantity ? usdText(p.quantity) : 'money'} in ${p.detail}`,
    headline: (p, _w, A) => `${A} Announces Investment Plan for ${p.detail}`,
    mood: () => 0.4,
    apply: (d, id, p) => {
      const e = d.entities[id]
      const { label, ids } = ownRegions(d, id, p.detail)
      const usd = p.quantity ?? e.economy.gdpUsd * 0.001
      if (usd > e.economy.treasuryUsd) refuse(`The treasury holds only ${usdText(e.economy.treasuryUsd)}.`)
      e.economy.treasuryUsd -= usd
      const share = ids.reduce((a, r) => a + d.regions[r].gdpShare, 0)
      const weight = clamp((usd / Math.max(1, e.economy.gdpUsd * share)) * 100, 0.05, 12)
      for (const r of ids) {
        d.regions[r].infrastructureLevel = round(clamp(d.regions[r].infrastructureLevel + weight * 2, 0, 100))
        d.regions[r].unrest = round(clamp(d.regions[r].unrest - weight * 2.5, 0, 100))
      }
      const m = movementNamed(d, id, p.detail)
      if (m) { const k = `mv${m.id}aid`; const b = d.sim!.nations[id].bonuses; b[k] = round(clamp((b[k] ?? 0) + weight * 1.5, 0, 20)) }
      return `${usdText(usd)} (${((usd / Math.max(1, e.economy.gdpUsd * share)) * 100).toFixed(1)}% of the region's yearly output) goes into roads, schools and jobs in ${label}. Unrest there eases${m ? `, and support for independence (${Math.round(m.support)}%) will fall for some time` : ''}.`
    },
  },
)
