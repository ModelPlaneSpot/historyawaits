import { grieve, noteMinister } from './life/store'
import type { NationSim, Person, PersonRole, Portfolio, WorldEntity, WorldState } from '@/domain/schemas'
import { turnToDate } from '../gameDate'
import { pushNews } from '../modules/news'
import { registerNationUpgrade } from './core'
import { clamp, hash01, nextSimId } from './ids'
import { BIRTH_YEARS, HEIRS, PERSONALITIES, PORTFOLIO_TITLES, PORTFOLIO_TITLE_OVERRIDES, SUCCESSORS, poolFor } from './peopleData'

/**
 * The people of the living world: heads of state and government, heirs,
 * ministers, party leaders, generals, central bankers and spy chiefs.
 *
 * - Real officeholders come from the leaders data (with their real ages);
 *   everyone else is generated from the country's name pool.
 * - Everyone ages. Deaths follow real mortality by age; officials also
 *   retire. Whoever holds an office when they die is succeeded according
 *   to the country's political system (heir, vice president, ruling party,
 *   the regime's inner circle, a military council, a conclave).
 * - Every appointment, death and succession is recorded in the person's
 *   career and in the world history.
 */

export const CORE_PORTFOLIOS: Portfolio[] = ['finance', 'foreign', 'defense', 'interior', 'economy']
export const ALL_PORTFOLIOS: Portfolio[] = ['finance', 'foreign', 'defense', 'interior', 'economy', 'health', 'education', 'energy', 'infrastructure', 'justice', 'science']

export const yearOf = (turn: number): number => turnToDate(turn).getUTCFullYear()
export const ageOf = (p: Person, turn: number): number => yearOf(turn) - p.birthYear

/** Collective leaderships (councils, juntas) do not age or die. */
const COLLECTIVE = /\b(council|leadership|junta|committee|presidium|provisional government)\b/i

const MONARCH_TITLE = /\b(king|queen|emir|sultan|grand duke|prince of|sovereign prince|monarch|yang di-pertuan|tenno|emperor)\b/i

export type PoliticalSystem = 'absolute_monarchy' | 'constitutional_monarchy' | 'presidential' | 'parliamentary' | 'semi_presidential' | 'one_party' | 'junta' | 'theocracy' | 'papal'

/** How power passes in a country, from its government data. */
export function politicalSystem(e: WorldEntity): PoliticalSystem {
  const g = e.government
  if (e.id === 'VAT') return 'papal'
  const monarch = g.type === 'monarchy' || MONARCH_TITLE.test(g.headOfStateTitle ?? '') || !!HEIRS[g.headOfState]
  if (monarch) return g.headOfStateRole === 'power' ? 'absolute_monarchy' : 'constitutional_monarchy'
  if (g.type === 'military_junta') return 'junta'
  if (g.type === 'theocracy' || /supreme leader/i.test(g.headOfStateTitle ?? '')) return 'theocracy'
  if (g.type === 'communist_state' || g.type === 'authoritarian' || g.type === 'failed_state') return 'one_party'
  if (!g.headOfGovernment) return 'presidential'
  if (g.headOfStateRole === 'power') return g.headOfGovernmentRole === 'shared' ? 'semi_presidential' : 'presidential'
  if (g.headOfGovernmentRole === 'power') return 'parliamentary'
  return 'semi_presidential'
}

/** The office that actually runs the country: 'hos' or 'hog'. */
export function leaderOffice(e: WorldEntity): 'hos' | 'hog' {
  const g = e.government
  if (!g.headOfGovernment) return 'hos'
  if (g.headOfStateRole === 'power') return 'hos'
  return 'hog'
}

function pick<T>(arr: T[], key: string): T {
  return arr[Math.floor(hash01(key) * arr.length) % arr.length]
}

/** A plausible name from the country's pool, unique within the country. */
export function generateName(state: WorldState, countryId: string, key: string, gender: 'm' | 'f'): string {
  const pool = poolFor(countryId)
  const taken = new Set(Object.values(state.sim?.people ?? {}).filter((p) => p.countryId === countryId).map((p) => p.name))
  for (let i = 0; i < 12; i++) {
    const first = pick(gender === 'f' ? pool.f : pool.m, `${key}|f|${i}`)
    const last = pick(pool.s, `${key}|s|${i}`)
    const name = `${first} ${last}`
    if (!taken.has(name)) return name
  }
  return `${pick(pool.m, key)} ${pick(pool.s, `${key}|x`)}-${pick(pool.s, `${key}|y`)}`
}

export interface PersonInit {
  role: PersonRole
  title: string
  portfolio?: Portfolio | null
  name?: string
  real?: boolean
  birthYear?: number
  partyId?: string | null
  gender?: 'm' | 'f'
  competence?: number
  note?: string
}

/** Creates a person and records the start of their career. */
export function addPerson(state: WorldState, e: WorldEntity, init: PersonInit, turn: number): Person {
  const sim = state.sim!
  const id = nextSimId(state, 'P')
  const key = `${e.id}|${init.role}|${init.portfolio ?? ''}|${id}`
  const lowShare = /^(SAU|ARE|QAT|KWT|BHR|OMN|YEM|IRN|AFG|IRQ|SYR|LBY|SDN|GAZ|PRK|VAT)$/.test(e.id)
  const female = init.gender ? init.gender === 'f' : hash01(`${key}|g`) < (lowShare ? 0.04 : init.role === 'minister' ? 0.3 : 0.15)
  const gender = female ? 'f' : 'm'
  const name = init.name ?? generateName(state, e.id, key, gender)
  const ageBase = init.role === 'minister' ? 48 : init.role === 'head_of_state' || init.role === 'head_of_government' ? 56 : 52
  const birthYear = init.birthYear ?? BIRTH_YEARS[name] ?? yearOf(turn) - Math.round(ageBase + hash01(`${key}|age`) * 18)
  const party = init.partyId !== undefined ? init.partyId : (e.government.rulingPartyId ?? null)
  const ideology = e.parties.find((p) => p.id === party)?.name ?? (e.government.type === 'democracy' ? 'independent' : 'regime loyalist')
  const p: Person = {
    id,
    name,
    countryId: e.id,
    role: init.role,
    portfolio: init.portfolio ?? null,
    title: init.title,
    birthYear,
    ideology,
    partyId: party,
    competence: Math.round(init.competence ?? 40 + hash01(`${key}|c`) * 45),
    loyalty: Math.round(45 + hash01(`${key}|l`) * 50),
    popularity: Math.round(30 + hash01(`${key}|p`) * 40),
    ambition: Math.round(25 + hash01(`${key}|a`) * 70),
    personality: pick(PERSONALITIES, `${key}|pers`),
    real: init.real ?? false,
    alive: true,
    status: 'active',
    allyIds: [],
    rivalIds: [],
    career: [{ turn, text: init.note ?? `${init.title}` }],
    reputation: [],
    gender,
    endTurn: null,
  }
  sim.people[id] = p
  return p
}

export function portfolioTitle(countryId: string, portfolio: Portfolio): string {
  return PORTFOLIO_TITLE_OVERRIDES[countryId]?.[portfolio] ?? PORTFOLIO_TITLES[portfolio]
}

/** Countries large enough to get a full cabinet and senior officials. */
const fullGovernment = (e: WorldEntity) => e.economy.gdpUsd >= 100e9 || e.isPlayerControlled

/** The people of one country at the start of play. */
export function initPeopleFor(state: WorldState, e: WorldEntity, n: NationSim, turn = state.turn): void {
  const g = e.government
  const pol = n.politics
  if (pol.hosId && state.sim!.people[pol.hosId]) return
  const leaderTitle = (t: string | null | undefined, fallback: string) => t ?? fallback
  const hos = addPerson(state, e, { role: 'head_of_state', title: leaderTitle(g.headOfStateTitle, 'Head of State'), name: g.headOfState, real: !!BIRTH_YEARS[g.headOfState] || !/council|leadership|junta/i.test(g.headOfState), partyId: politicalSystem(e).includes('monarchy') ? null : undefined, competence: 55 + hash01(`${e.id}|hosc`) * 25 }, turn)
  pol.hosId = hos.id
  if (g.headOfGovernment) {
    const hog = addPerson(state, e, { role: 'head_of_government', title: leaderTitle(g.headOfGovernmentTitle, 'Head of Government'), name: g.headOfGovernment, real: true, competence: 55 + hash01(`${e.id}|hogc`) * 25 }, turn)
    pol.hogId = hog.id
  } else pol.hogId = null
  // The heir of a reigning monarch.
  const sys = politicalSystem(e)
  if (sys === 'absolute_monarchy' || sys === 'constitutional_monarchy') {
    const known = HEIRS[g.headOfState]
    const existing = known && Object.values(state.sim!.people).find((p) => p.name === known.name && p.countryId === e.id)
    if (known && known.name === g.headOfGovernment && pol.hogId) pol.heirId = pol.hogId
    else if (existing) pol.heirId = existing.id
    else {
      const heir = addPerson(state, e, { role: 'head_of_state', title: 'Heir to the throne', name: known?.name ?? undefined, birthYear: known?.born, real: !!known, gender: known?.female ? 'f' : 'm', partyId: null }, turn)
      heir.status = 'heir'
      heir.career = [{ turn, text: 'Heir to the throne' }]
      pol.heirId = heir.id
    }
  }
  // The cabinet.
  const portfolios = fullGovernment(e) ? ALL_PORTFOLIOS : CORE_PORTFOLIOS
  for (const pf of portfolios) {
    if (n.cabinet[pf]) continue
    const m = addPerson(state, e, { role: 'minister', title: portfolioTitle(e.id, pf), portfolio: pf }, turn)
    n.cabinet[pf] = m.id
  }
  // The opposition leader in a multi-party democracy.
  if (g.type === 'democracy') {
    const opp = [...e.parties].filter((p) => p.id !== g.rulingPartyId).sort((a, b) => b.approval - a.approval)[0]
    if (opp) addPerson(state, e, { role: 'opposition_leader', title: `Leader of ${opp.name}`, partyId: opp.id }, turn)
  }
  if (fullGovernment(e)) {
    addPerson(state, e, { role: 'military_commander', title: 'Chief of the Defence Staff', partyId: null }, turn)
    addPerson(state, e, { role: 'central_banker', title: 'Governor of the Central Bank', partyId: null }, turn)
    addPerson(state, e, { role: 'intelligence_director', title: `Director of ${n.intel.agency || 'National Intelligence'}`, partyId: null }, turn)
  }
}

registerNationUpgrade(3, (state, e, n) => initPeopleFor(state, e, n))
// The ministry of transport and infrastructure (new in version 30).
registerNationUpgrade(30, (state, e, n) => {
  if (!('infrastructure' in n.cabinet)) n.cabinet.infrastructure = null
  if (!fullGovernment(e) || n.cabinet.infrastructure || !n.cabinet.finance) return
  const m = addPerson(state, e, { role: 'minister', title: portfolioTitle(e.id, 'infrastructure'), portfolio: 'infrastructure' }, state.turn)
  n.cabinet.infrastructure = m.id
})

// ------------------------------------------------------------------ queries

export function peopleOf(state: WorldState, countryId: string, activeOnly = true): Person[] {
  return Object.values(state.sim?.people ?? {}).filter((p) => p.countryId === countryId && (!activeOnly || (p.alive && (p.status === 'active' || p.status === 'heir'))))
}

export function minister(state: WorldState, countryId: string, pf: Portfolio): Person | null {
  const id = state.sim?.nations[countryId]?.cabinet[pf]
  return id ? (state.sim!.people[id] ?? null) : null
}

export function personIn(state: WorldState, countryId: string, role: PersonRole): Person | null {
  return peopleOf(state, countryId).find((p) => p.role === role) ?? null
}

/** Records a step in someone's career (and, if notable, in their reputation). */
export function careerNote(p: Person, turn: number, text: string, reputation?: string): void {
  p.career.push({ turn, text })
  if (p.career.length > 30) p.career.splice(1, p.career.length - 30)
  if (reputation && !p.reputation.includes(reputation)) p.reputation.push(reputation)
}

// ------------------------------------------------------------------ appointments

/** Puts a new minister in charge of a portfolio; the old one leaves office. */
export function appointMinister(state: WorldState, e: WorldEntity, pf: Portfolio, turn: number, opts: { name?: string; reason?: string; outgoingStatus?: string } = {}): Person {
  const n = state.sim!.nations[e.id]
  const oldId = n.cabinet[pf]
  const old = oldId ? state.sim!.people[oldId] : null
  if (old && old.alive && old.status === 'active') {
    old.status = opts.outgoingStatus ?? 'dismissed'
    old.endTurn = turn
    careerNote(old, turn, `Left office as ${old.title}${opts.reason ? ` (${opts.reason})` : ''}`)
  }
  // Pick the best of three candidates from the ruling camp.
  let best: Person
  if (!opts.name) {
    const cands = [0, 1, 2].map((i) => ({ i, c: 40 + hash01(`${e.id}|${pf}|${turn}|cand${i}`) * 50 }))
    const top = cands.sort((a, b) => b.c - a.c)[0]
    best = addPerson(state, e, { role: 'minister', title: portfolioTitle(e.id, pf), portfolio: pf, competence: top.c, note: `Appointed ${portfolioTitle(e.id, pf)}` }, turn)
  } else best = addPerson(state, e, { role: 'minister', title: portfolioTitle(e.id, pf), portfolio: pf, name: opts.name, note: `Appointed ${portfolioTitle(e.id, pf)}` }, turn)
  n.cabinet[pf] = best.id
  if (old) noteMinister(state, e.id, pf, old.name, best.name, opts.reason ?? 'a new appointment', turn)
  return best
}

// ------------------------------------------------------------------ aging and death

/** Annual chance of dying at an age (Gompertz fit to national life tables;
 *  leaders get the best medical care, so slightly below the average). */
export function annualMortality(age: number): number {
  return clamp(Math.exp(-10.9 + 0.094 * age), 0.0002, 0.6)
}

/**
 * Monthly: people age, some die, some retire. Real people are matched by
 * name across countries (the King of the United Kingdom is also King of
 * Canada, Australia and the other realms).
 */
export function advancePeople(state: WorldState, turn: number, rng: () => number): void {
  const sim = state.sim
  if (!sim) return
  const year = yearOf(turn)
  const deadNames = new Set<string>()
  const checked = new Set<string>()
  for (const p of Object.values(sim.people)) {
    if (!p.alive || COLLECTIVE.test(p.name)) continue
    const age = year - p.birthYear
    if (p.real) {
      if (checked.has(p.name)) continue
      checked.add(p.name)
      // Real people: the same draw for every country they appear in.
      if (hash01(`${p.name}|${turn}|death`) < annualMortality(age) / 12) deadNames.add(p.name)
      continue
    }
    if (rng() < annualMortality(age) / 12) {
      die(state, p, turn)
      continue
    }
    // Officials retire in their seventies (not monarchs, not presidents).
    if ((p.role === 'minister' || p.role === 'central_banker' || p.role === 'military_commander' || p.role === 'intelligence_director') && p.status === 'active' && age >= 72 && rng() < 0.02) {
      retire(state, p, turn)
    }
  }
  if (deadNames.size) for (const p of Object.values(sim.people)) if (p.alive && p.real && deadNames.has(p.name)) die(state, p, turn)
  // Prune long-gone generated people to keep saves small.
  if (turn % 120 === 0) {
    for (const [id, p] of Object.entries(sim.people)) {
      const gone = !p.real && p.status !== 'active' && p.status !== 'heir' && p.endTurn != null
      const minor = p.role !== 'head_of_state' && p.role !== 'head_of_government'
      if (gone && minor && turn - p.endTurn! > 240) delete sim.people[id]
    }
  }
}

function retire(state: WorldState, p: Person, turn: number): void {
  const e = state.entities[p.countryId]
  p.status = 'retired'
  p.endTurn = turn
  careerNote(p, turn, `Retired as ${p.title}`)
  if (!e) return
  if (p.role === 'minister' && p.portfolio && state.sim!.nations[e.id]?.cabinet[p.portfolio] === p.id) {
    const next = appointMinister(state, e, p.portfolio, turn, { reason: 'retirement', outgoingStatus: 'retired' })
    if (e.isPlayerControlled || e.economy.gdpUsd > 500e9)
      pushNews(state, turn, `${e.name}'s ${p.title} Retires`, `${p.name}, ${p.title} of ${e.name}, has retired at ${ageOf(p, turn)}. ${next.name} takes over the post.`, [e.id], { category: 'politics', importance: 'minor', historyCategory: 'leadership', causes: ['Retirement'], consequences: [`${next.name} appointed ${next.title}`] })
  } else if (p.role !== 'minister') {
    const repl = addPerson(state, e, { role: p.role, title: p.title, partyId: p.partyId, note: `Appointed ${p.title}` }, turn)
    careerNote(repl, turn, `Succeeded ${p.name}`)
  }
}

/** A death, and whatever succession it sets off. */
export function die(state: WorldState, p: Person, turn: number): void {
  p.alive = false
  p.status = 'deceased'
  p.endTurn = turn
  const age = ageOf(p, turn)
  careerNote(p, turn, `Died at the age of ${age}`)
  const e = state.entities[p.countryId]
  if (!e) return
  const n = state.sim!.nations[e.id]
  if (!n) return
  const pol = n.politics
  if (pol.hosId === p.id || pol.hogId === p.id) grieve(state, e.id, 0, `the death of ${p.name}, ${p.title}`, turn)
  if (pol.hosId === p.id) succeedHeadOfState(state, e, n, p, turn)
  else if (pol.hogId === p.id) succeedHeadOfGovernment(state, e, n, p, turn, 'death')
  else if (pol.heirId === p.id) {
    pol.heirId = null
    const sys = politicalSystem(e)
    if (sys.includes('monarchy')) {
      const monarch = pol.hosId ? state.sim!.people[pol.hosId] : null
      const heir = addPerson(state, e, { role: 'head_of_state', title: 'Heir to the throne', partyId: null, name: royalName(state, e, monarch, `${p.id}|h`, 'm'), gender: 'm', birthYear: yearOf(turn) - 20 - Math.round(hash01(`${p.id}|h`) * 25) }, turn)
      heir.status = 'heir'
      pol.heirId = heir.id
    }
    pushNews(state, turn, `${p.name} Dies at ${age}`, `${p.name}, heir to the throne of ${e.name}, has died at the age of ${age}. ${pol.heirId ? `${state.sim!.people[pol.heirId].name} is now first in line.` : ''}`, [e.id], { category: 'politics', importance: 'major', historyCategory: 'leadership', causes: [age >= 70 ? 'Old age' : 'Sudden illness'], consequences: ['A new heir to the throne'] })
  } else if (p.role === 'minister' && p.portfolio && n.cabinet[p.portfolio] === p.id) {
    const next = appointMinister(state, e, p.portfolio, turn, { reason: 'death in office', outgoingStatus: 'deceased' })
    pushNews(state, turn, `${e.name}'s ${p.title} Dies in Office`, `${p.name}, ${p.title} of ${e.name}, has died at the age of ${age}. ${next.name} has been appointed to succeed them.`, [e.id], { category: 'politics', importance: e.isPlayerControlled ? 'major' : 'minor', historyCategory: 'leadership', causes: [age >= 70 ? 'Old age' : 'Sudden illness'], consequences: [`${next.name} appointed ${next.title}`] })
  } else if (p.role === 'opposition_leader' && p.partyId) {
    const party = e.parties.find((x) => x.id === p.partyId)
    const next = addPerson(state, e, { role: 'opposition_leader', title: p.title, partyId: p.partyId, note: `Elected leader of ${party?.name ?? 'the party'}` }, turn)
    if (e.isPlayerControlled) pushNews(state, turn, `Opposition Leader ${p.name} Dies`, `${p.name}, leader of ${party?.name ?? 'the opposition'} in ${e.name}, has died at ${age}. The party has chosen ${next.name} as its new leader.`, [e.id], { category: 'politics', importance: 'medium', historyCategory: 'leadership', causes: ['Death'], consequences: [`${next.name} leads the opposition`] })
  } else if (p.role === 'military_commander' || p.role === 'central_banker' || p.role === 'intelligence_director') {
    addPerson(state, e, { role: p.role, title: p.title, partyId: null, note: `Appointed ${p.title} after the death of ${p.name}` }, turn)
  }
}

/** Sets the office-holder names the rest of the game shows. */
function setHeadOfState(e: WorldEntity, p: Person): void {
  e.government.headOfState = p.name
}
function setHeadOfGovernment(e: WorldEntity, p: Person | null): void {
  e.government.headOfGovernment = p ? p.name : null
}

function succeedHeadOfState(state: WorldState, e: WorldEntity, n: NationSim, dead: Person, turn: number): void {
  const pol = n.politics
  const sys = politicalSystem(e)
  const age = ageOf(dead, turn)
  const title = e.government.headOfStateTitle ?? 'Head of State'
  let successor: Person
  let how: string
  let stabilityHit: number
  const sim = state.sim!
  switch (sys) {
    case 'absolute_monarchy':
    case 'constitutional_monarchy': {
      const known = HEIRS[dead.name]
      let heir = pol.heirId ? sim.people[pol.heirId] : null
      if (!heir || !heir.alive) heir = addPerson(state, e, { role: 'head_of_state', title, partyId: null, gender: 'm', name: royalName(state, e, dead, `${e.id}|${turn}|heir`, 'm'), birthYear: yearOf(turn) - 30 - Math.round(hash01(`${e.id}|${turn}|heir`) * 20) }, turn)
      // A crown prince who was also prime minister leaves that post.
      if (pol.hogId === heir.id) {
        pol.hogId = null
        const pm = addPerson(state, e, { role: 'head_of_government', title: e.government.headOfGovernmentTitle ?? 'Prime Minister', note: `Appointed ${e.government.headOfGovernmentTitle ?? 'Prime Minister'} by the new monarch` }, turn)
        pol.hogId = pm.id
        setHeadOfGovernment(e, pm)
      }
      const regnal = known && known.name === heir.name ? known.regnal : regnalName(heir.name)
      heir.name = regnal
      heir.role = 'head_of_state'
      heir.title = title
      heir.status = 'active'
      careerNote(heir, turn, `Acceded as ${title}`, 'Monarch')
      successor = heir
      how = `${heir.name} has acceded to the throne`
      // The new monarch's heir.
      const nextKnown = HEIRS[regnal]
      const female = nextKnown?.female ?? hash01(`${heir.id}|child`) < 0.3
      const nextHeir = addPerson(state, e, { role: 'head_of_state', title: 'Heir to the throne', partyId: null, gender: female ? 'f' : 'm', name: nextKnown?.name ?? royalName(state, e, heir, `${heir.id}|child`, female ? 'f' : 'm'), real: !!nextKnown, birthYear: nextKnown?.born ?? Math.max(heir.birthYear + 22, yearOf(turn) - 45) }, turn)
      nextHeir.status = 'heir'
      pol.heirId = nextHeir.id
      stabilityHit = sys === 'absolute_monarchy' ? 4 : 1
      break
    }
    case 'presidential':
    case 'semi_presidential': {
      const known = SUCCESSORS[e.id]
      if (known && !Object.values(sim.people).some((x) => x.name === known.name && x.countryId === e.id)) {
        successor = addPerson(state, e, { role: 'head_of_state', title, name: known.name, birthYear: known.born, real: true, note: `Sworn in as ${title} after the death of ${dead.name}` }, turn)
        how = `${known.title} ${known.name} has been sworn in as president`
      } else {
        successor = addPerson(state, e, { role: 'head_of_state', title, note: `Sworn in as ${title} after the death of ${dead.name}` }, turn)
        how = `${successor.name}, ${sys === 'presidential' ? 'the vice president' : 'the constitutional successor'}, has been sworn in`
      }
      stabilityHit = 4
      break
    }
    case 'parliamentary': {
      successor = addPerson(state, e, { role: 'head_of_state', title, partyId: null, note: `Elected ${title} by parliament` }, turn)
      how = `Parliament has elected ${successor.name} as the new ${title}`
      stabilityHit = 1
      break
    }
    case 'papal': {
      successor = addPerson(state, e, { role: 'head_of_state', title, partyId: null, birthYear: yearOf(turn) - 62 - Math.round(hash01(`${turn}|pope`) * 12), gender: 'm', note: 'Elected Pope by the conclave' }, turn)
      successor.name = `Pope ${successor.name.split(' ')[0]} I`
      how = `the conclave of cardinals has elected ${successor.name}`
      stabilityHit = 0
      break
    }
    default: {
      // Regimes: the most senior figure takes over -- the head of
      // government if there is one, otherwise a power broker from the
      // inner circle. The transition shakes the regime.
      const hog = pol.hogId ? sim.people[pol.hogId] : null
      const plan = sim.affairs?.successors[e.id]
      const chosen = plan ? sim.people[plan.personId] : null
      const planned = !!chosen?.alive && chosen.status === 'active' && chosen.countryId === e.id && chosen.id !== dead.id
      if (planned && chosen.id !== hog?.id) {
        // The succession was settled in advance (sim/affairs/home.ts).
        successor = chosen
        const pf = chosen.portfolio
        if (pf) {
          n.cabinet[pf] = null
          appointMinister(state, e, pf, turn, { reason: 'promoted' })
        }
      } else if (hog && hog.alive) {
        successor = hog
        pol.hogId = null
        const pm = addPerson(state, e, { role: 'head_of_government', title: e.government.headOfGovernmentTitle ?? 'Prime Minister', note: 'Appointed head of government by the new leader' }, turn)
        pol.hogId = pm.id
        setHeadOfGovernment(e, pm)
      } else {
        const inner = peopleOf(state, e.id).filter((x) => x.role === 'minister' || x.role === 'military_commander').sort((a, b) => b.ambition + b.loyalty * 0.3 - (a.ambition + a.loyalty * 0.3))[0]
        successor = inner ?? addPerson(state, e, { role: 'head_of_state', title }, turn)
        if (inner?.portfolio) {
          n.cabinet[inner.portfolio] = null
          appointMinister(state, e, inner.portfolio, turn, { reason: 'promoted' })
        }
      }
      successor.role = 'head_of_state'
      successor.title = title
      successor.portfolio = null
      careerNote(successor, turn, `Became ${title}`)
      how = planned ? `${successor.name}, the chosen successor, has taken over` : `${successor.name} has taken power`
      stabilityHit = planned ? 3 : sys === 'junta' ? 10 : sys === 'theocracy' ? 6 : 8
      e.government.coupRisk = clamp(e.government.coupRisk + stabilityHit, 0, 100)
      break
    }
  }
  pol.hosId = successor.id
  setHeadOfState(e, successor)
  e.government.stability = clamp(e.government.stability - stabilityHit, 0, 100)
  if (leaderOffice(e) === 'hos') pol.termsServed = 1
  const leads = leaderOffice(e) === 'hos'
  pushNews(
    state,
    turn,
    `${title} ${dead.name} Dies at ${age}`,
    `${dead.name}, ${title}, has died at the age of ${age}. ${capitalize(how)}. ${leads ? `The change at the top ${stabilityHit >= 6 ? 'has opened a tense period of uncertainty in' : 'is being closely watched in'} ${e.name} and abroad.` : `The office is largely ceremonial; the government of ${e.name} continues.`}`,
    [e.id],
    {
      category: 'politics',
      importance: leads || e.economy.gdpUsd > 1e12 || dead.name === 'Charles III' ? 'critical' : 'major',
      historyCategory: 'leadership',
      causes: [age >= 70 ? 'Old age' : 'Sudden illness'],
      consequences: [`${successor.name} becomes ${title}`, ...(stabilityHit >= 6 ? ['A period of political uncertainty'] : [])],
    },
  )
}

/** A new head of government: after a death, a resignation or an election. */
export function succeedHeadOfGovernment(state: WorldState, e: WorldEntity, n: NationSim, outgoing: Person | null, turn: number, reason: 'death' | 'resignation' | 'election' | 'no_confidence', incoming?: Person): Person {
  const pol = n.politics
  const title = e.government.headOfGovernmentTitle ?? 'Prime Minister'
  let next = incoming ?? null
  if (!next) {
    // The ruling party picks one of its senior ministers.
    const ruling = e.government.rulingPartyId
    const cands = peopleOf(state, e.id).filter((x) => x.role === 'minister' && (!ruling || x.partyId === ruling))
    const plan = state.sim!.affairs?.successors[e.id]?.personId
    next = cands.find((x) => x.id === plan) ?? cands.sort((a, b) => b.competence + b.ambition + b.popularity - (a.competence + a.ambition + a.popularity))[0] ?? null
    if (next?.portfolio) {
      const pf = next.portfolio
      n.cabinet[pf] = null
      appointMinister(state, e, pf, turn, { reason: 'promoted' })
    }
    if (!next) next = addPerson(state, e, { role: 'head_of_government', title }, turn)
  }
  if (outgoing && outgoing.alive) {
    outgoing.status = reason === 'election' ? 'defeated' : 'resigned'
    outgoing.endTurn = turn
    careerNote(outgoing, turn, reason === 'election' ? `Lost office as ${title} at the election` : `Resigned as ${title}`)
  }
  next.role = 'head_of_government'
  next.title = title
  next.portfolio = null
  next.status = 'active'
  careerNote(next, turn, `Became ${title}`)
  pol.hogId = next.id
  pol.termsServed = 1
  setHeadOfGovernment(e, next)
  if (reason === 'death' && outgoing) {
    const age = ageOf(outgoing, turn)
    pushNews(state, turn, `${title} ${outgoing.name} Dies at ${age}`, `${outgoing.name}, ${title} of ${e.name}, has died in office at the age of ${age}. ${next.name} has been chosen to lead the government.`, [e.id], {
      category: 'politics',
      importance: leaderOffice(e) === 'hog' ? 'critical' : 'major',
      historyCategory: 'leadership',
      causes: [age >= 70 ? 'Old age' : 'Sudden illness'],
      consequences: [`${next.name} becomes ${title}`],
    })
    e.government.stability = clamp(e.government.stability - 3, 0, 100)
  }
  return next
}

/** A member of the royal family: "Prince Robert", or in the Gulf
 *  monarchies "Hassan bin Mohammed Al Saud" (son of the reigning line). */
function royalName(state: WorldState, e: WorldEntity, parent: Person | null, key: string, gender: 'm' | 'f'): string {
  const pool = poolFor(e.id)
  const first = pick(gender === 'f' ? pool.f : pool.m, key)
  const dyn = /\b(Al [A-Z][\w-]+)$/.exec(parent?.name ?? e.government.headOfState)?.[1]
  if (dyn) {
    const father = (parent?.name ?? '').split(' ')[0] || 'Abdullah'
    return `${first} ${gender === 'f' ? 'bint' : 'bin'} ${father} ${dyn}`
  }
  void state
  return `${gender === 'f' ? 'Princess' : 'Prince'} ${first}`
}

/** The name a royal heir reigns under: "Prince Robert" becomes "Robert I". */
function regnalName(name: string): string {
  const m = /^(?:Crown\s+)?(?:Prince|Princess)\s+(\S+)/.exec(name)
  return m ? `${m[1]} I` : name
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1)
}
