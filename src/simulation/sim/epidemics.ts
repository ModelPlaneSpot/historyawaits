import type { Epidemic, NationEpidemic, NationSim, WorldEntity, WorldState } from '@/domain/schemas'
import { AGE_GROUPS } from '@/domain/schemas'
import { pushNews } from '../modules/news'
import { isAlive } from '@/igpt/context'
import { composeBonuses } from './budget'
import { moneyIn, refuse, registerOrders, usdText } from './civicOrders'
import { clamp, nextSimId, round } from './ids'

/**
 * Epidemics. An outbreak starts in one country and spreads along travel and
 * trade; in each country it grows with contagiousness, contacts (which
 * restrictions reduce) and the share still unprotected. Full hospitals raise
 * the death rate. A vaccine takes a year or more and reaches rich countries
 * first. Most outbreaks are contained; a pandemic comes about once in a
 * generation. Runs every tick while an epidemic is active, and costs nothing
 * otherwise.
 */
const DAYS = 3
const ILL_DAYS = 9
const KINDS = [
  { name: 'influenza', r0: 2.1, ifr: 0.006 },
  { name: 'coronavirus', r0: 2.9, ifr: 0.007 },
  { name: 'haemorrhagic fever', r0: 1.45, ifr: 0.25 },
  { name: 'cholera', r0: 1.35, ifr: 0.012 },
  { name: 'measles-like virus', r0: 3.6, ifr: 0.002 },
]
export const MEASURES = ['No restrictions', 'Health advice and testing', 'Closures and distancing', 'Lockdown']
/** How much contacts fall, growth lost (points a year) and approval cost. */
const CONTACT = [1, 0.82, 0.58, 0.34]
const DRAG = [0, 0.3, 1.8, 5.5]
const FATIGUE = [0, 0, 1, 2.5]

/** Medicine available to a country, 0.3-1.6. */
const care = (e: WorldEntity, n: NationSim) => clamp(0.35 + (n.society?.healthAccess ?? 55) / 80 + (n.bonuses.lifeExpectancy ?? 0) * 0.03, 0.3, 1.6) * (e.economy.gdpPerCapitaUsd > 8000 ? 1.1 : 0.95)

export function startEpidemic(state: WorldState, originId: string, turn: number, kind: { name: string; r0: number; ifr: number }): Epidemic {
  const sim = state.sim!
  const year = new Date(Date.UTC(state.calendarStartYear ?? 2027, 0, 1 + turn * 3)).getUTCFullYear()
  const ep: Epidemic = { id: nextSimId(state, 'EPI'), name: `${kind.name} of ${year}`, originId, startTurn: turn, r0: round(kind.r0), ifr: round(kind.ifr, 4), vaccine: 0, vaccineTurn: null, declaredPandemic: false, endTurn: null, deaths: 0, infected: 0 }
  sim.epidemics = [...(sim.epidemics ?? []), ep].slice(-8)
  infect(state, originId, ep, turn, 2000)
  const e = state.entities[originId]
  pushNews(state, turn, `Outbreak of ${kind.name[0].toUpperCase()}${kind.name.slice(1)} in ${e.name}`, `Doctors in ${e.name} report a fast-growing outbreak of ${kind.name}. About ${Math.round(kind.ifr * 1000) / 10}% of those infected die, and each case infects ${ep.r0} others. Health authorities abroad are on alert.`, [originId], { category: 'disaster', importance: 'major', historyCategory: 'disaster', causes: ['A new strain spreading between people'], consequences: ['Risk of spread to neighbouring countries'] })
  return ep
}

function infect(state: WorldState, id: string, ep: Epidemic, turn: number, cases: number): void {
  const n = state.sim!.nations[id]
  const e = state.entities[id]
  if (!n || !e || n.epidemic || e.population.total < 1) return
  n.epidemic = { id: ep.id, infected: Math.min(0.01, cases / e.population.total), recovered: 0, vaccinated: 0, deaths: 0, measures: 0, bordersClosed: false, chosen: false, sinceTurn: turn }
}

export const activeEpidemic = (state: WorldState): Epidemic | undefined => state.sim?.epidemics?.find((x) => x.endTurn == null)

export function advanceEpidemics(state: WorldState, turn: number, monthEnd: boolean, rng: () => number): void {
  const sim = state.sim
  if (!sim) return
  const ep = activeEpidemic(state)
  if (!ep) {
    // About one notable outbreak every four years, a pandemic strain in one of six.
    if (monthEnd && turn > 120 && rng() < 0.021) {
      const live = Object.values(state.entities).filter((e) => isAlive(e) && e.population.total > 2e6)
      const w = live.map((e) => Math.sqrt(e.population.total) * (1.6 - (sim.nations[e.id]?.society?.healthAccess ?? 50) / 80))
      let r = rng() * w.reduce((a, b) => a + b, 0)
      const at = live[w.findIndex((x) => (r -= x) <= 0)] ?? live[0]
      const mild = KINDS.slice(2, 4)
      const grave = rng() < 0.17
      const k = grave ? KINDS[Math.floor(rng() * 2)] : mild[Math.floor(rng() * mild.length)]
      if (at) startEpidemic(state, at.id, turn, { name: k.name, r0: k.r0 * (0.92 + rng() * 0.2), ifr: k.ifr * (0.6 + rng() * 0.9) })
    }
    return
  }
  const hit: { e: WorldEntity; n: NationSim; x: NationEpidemic }[] = []
  let infected = 0
  for (const e of Object.values(state.entities)) {
    const n = sim.nations[e.id]
    const x = n?.epidemic
    if (!x || x.id !== ep.id || e.population.total <= 0) continue
    hit.push({ e, n, x })
    if (e.id !== state.playerEntityId || state.igpt.autopilot || !x.chosen) decide(e, n, x, ep, turn, e.id === state.playerEntityId && !state.igpt.autopilot)
    step(e, n, x, ep, state, turn)
    infected += x.infected * e.population.total
  }
  ep.infected = Math.round(infected)
  // Travel: every country with cases can pass it to partners and neighbours.
  for (const { e, x } of hit) {
    if (x.infected < 2e-5) continue
    const n = sim.nations[e.id]
    const out = x.bordersClosed ? 0.12 : 1
    const targets = [...n.trade.exportPartners.slice(0, 5), ...n.trade.importPartners.slice(0, 5)]
    if (rng() < 0.3) {
      const near = e.relations[Math.floor(rng() * e.relations.length)]?.otherEntityId
      if (near) targets.push(near)
    }
    for (const id of targets) {
      const to = sim.nations[id]
      if (!to || to.epidemic || !state.entities[id] || !isAlive(state.entities[id])) continue
      const p = clamp(x.infected * 40 * (ep.r0 - 1) * 0.35 * out, 0, 0.25) * (to.bonuses.bordersShut ? 0.15 : 1)
      if (rng() < p) infect(state, id, ep, turn, 500)
    }
  }
  const count = Object.values(sim.nations).filter((n) => n.epidemic?.id === ep.id).length
  if (!ep.declaredPandemic && count > 35 && ep.deaths > 20000) {
    ep.declaredPandemic = true
    pushNews(state, turn, `World Health Organization Declares Pandemic`, `The ${ep.name} has reached ${count} countries and killed about ${ep.deaths.toLocaleString()} people. Governments are weighing how much to close and laboratories are racing for a vaccine.`, [ep.originId], { category: 'disaster', importance: 'major', historyCategory: 'disaster', causes: [`The outbreak in ${state.entities[ep.originId]?.name ?? 'its country of origin'}`], consequences: ['Restrictions on travel and business', 'A race for a vaccine'] })
  }
  if (monthEnd) monthly(state, ep, hit, turn)
}

/** What governments do: more restrictions as hospitals fill, fewer as the
 *  public tires. The player's own advisers only set the mild first level. */
function decide(e: WorldEntity, n: NationSim, x: NationEpidemic, ep: Epidemic, turn: number, player: boolean): void {
  if ((turn - x.sinceTurn) % 5 !== 0) return
  const load = (x.infected * 0.03 * 1000) / Math.max(0.2, n.society?.bedsPer1000 ?? 2)
  const caution = (e.economy.gdpPerCapitaUsd > 10000 ? 1.2 : 0.7) * (ep.ifr > 0.05 ? 2 : 1)
  const v = load * caution
  x.measures = player ? (x.infected > 1e-4 ? 1 : 0) : v > 0.35 ? 3 : v > 0.1 ? 2 : x.infected > 5e-5 ? 1 : 0
  if (!player) x.bordersClosed = x.measures >= 2 || (e.government.type !== 'democracy' && x.measures >= 1)
}

function step(e: WorldEntity, n: NationSim, x: NationEpidemic, ep: Epidemic, state: WorldState, turn: number): void {
  const open = Math.max(0, 1 - x.infected - x.recovered - x.vaccinated * 0.85)
  // People take care of themselves when many are dying, whatever the rules.
  const fear = 1 / (1 + x.infected * (25 + ep.ifr * 20000))
  // Doctors learn to trace and isolate cases; that alone ends mild outbreaks.
  const tracing = 1 - Math.min(0.35, (turn - x.sinceTurn) * 0.0035) * (ep.r0 < 1.8 ? 1 : 0.5) - (ep.ifr > 0.05 ? 0.12 : 0)
  const r = ep.r0 * CONTACT[x.measures] * fear * open * tracing
  const fresh = (x.infected * r * DAYS) / ILL_DAYS
  const done = (x.infected * DAYS) / ILL_DAYS
  const beds = (n.society?.bedsPer1000 ?? 2) / 1000
  const overload = clamp((x.infected * 0.03) / Math.max(1e-4, beds * 0.4), 0, 3)
  const rate = (ep.ifr / care(e, n)) * (1 + overload) * (0.5 + clamp(((n.bonuses.oldAge0 ?? 0.2) as number) * 2, 0.1, 1.2))
  const dead = Math.min(done * clamp(rate, 0, 0.7), 0.02)
  x.infected = clamp(x.infected + fresh - done, 0, 1)
  if (x.infected * e.population.total < 60) x.infected = 0
  x.recovered = clamp(x.recovered + done - dead, 0, 1)
  const people = Math.round(dead * e.population.total)
  x.deaths += people
  ep.deaths += people
  e.population.total = Math.max(1, e.population.total - people)
  // Out of the age model too, mostly the old.
  const c = n.society?.cohorts
  if (c && people > 0) for (const [i, w] of [[8, 0.06], [10, 0.1], [12, 0.18], [14, 0.26], [16, 0.4]]) for (const s of [0, AGE_GROUPS]) c[i + s] = Math.max(0, Math.round(c[i + s] - people * w * 0.5))
  if (ep.vaccineTurn != null) {
    const speed = clamp(e.economy.gdpPerCapitaUsd / 25000, 0.12, 1.4) * 0.012
    x.vaccinated = clamp(x.vaccinated + speed * (turn > ep.vaccineTurn ? 1 : 0), 0, 0.85)
  }
  n.bonuses.epidemicGrowth = round(-(x.infected > 0 ? DRAG[x.measures] : 0) - clamp(x.infected * 60, 0, 2.5), 3)
  n.bonuses.epidemicCost = round(clamp(x.infected * 25 + x.measures * 0.45 + (ep.vaccineTurn != null && x.vaccinated < 0.8 ? 0.15 : 0), 0, 4), 3)
  const perMillion = (x.deaths / Math.max(1, e.population.total)) * 1e6
  n.bonuses.epidemicMood = round(-clamp(Math.sqrt(perMillion) * 0.09, 0, 7) - FATIGUE[x.measures] * clamp((turn - x.sinceTurn) / 40, 0.3, 2), 2)
  composeBonuses(n)
  void state
}

function monthly(state: WorldState, ep: Epidemic, hit: { e: WorldEntity; n: NationSim; x: NationEpidemic }[], turn: number): void {
  if (ep.vaccineTurn == null) {
    // Laboratories with money: rich countries' research, more when it is grave.
    const labs = Object.values(state.entities).reduce((a, e) => a + (state.sim!.nations[e.id]?.tech.budgetPctGdp ?? 0) * e.economy.gdpUsd * 0.01, 0) / 3e12
    ep.vaccine = round(Math.min(1, ep.vaccine + (ep.declaredPandemic ? 0.07 : 0.018) * clamp(labs, 0.5, 1.6)), 3)
    if (ep.vaccine >= 1) {
      ep.vaccineTurn = turn
      pushNews(state, turn, `Vaccine Against the ${ep.name[0].toUpperCase()}${ep.name.slice(1)} Approved`, `Regulators have approved the first vaccine. Rich countries will be protected within months; poorer ones may wait a year or more.`, [ep.originId], { category: 'technology', importance: 'major', historyCategory: 'technology', causes: ['A worldwide research effort'], consequences: ['Restrictions can be lifted as people are vaccinated'] })
    }
  }
  if (hit.some(({ x }) => x.infected > 0)) return
  ep.endTurn = turn
  ep.infected = 0
  const worst = [...hit].sort((a, b) => b.x.deaths - a.x.deaths)[0]
  for (const { n } of hit) {
    n.epidemic = null
    n.bonuses.epidemicGrowth = n.bonuses.epidemicCost = n.bonuses.epidemicMood = n.bonuses.bordersShut = 0
    composeBonuses(n)
  }
  pushNews(state, turn, `${ep.name[0].toUpperCase()}${ep.name.slice(1)} Declared Over`, `The epidemic that began in ${state.entities[ep.originId]?.name ?? 'an unknown place'} is over. It reached ${hit.length} ${hit.length === 1 ? 'country' : 'countries'} and killed about ${ep.deaths.toLocaleString()} people${hit.length > 1 && worst ? `, most of them in ${worst.e.name}` : ''}.`, [ep.originId], { category: 'disaster', importance: ep.declaredPandemic ? 'major' : 'medium', historyCategory: 'disaster', causes: [ep.vaccineTurn != null ? 'Vaccination' : 'Containment and immunity'], consequences: ['Restrictions end'] })
}

const mine = (s: WorldState, id: string): NationEpidemic => s.sim!.nations[id].epidemic ?? refuse(activeEpidemic(s) ? `The ${activeEpidemic(s)!.name} has not reached your country. You can close the borders to keep it out.` : 'There is no epidemic in the country.')

registerOrders(
  {
    kind: 'epidemic_measures', category: 'government', importance: 'major', prompt: 'epidemic_measures (quantity 0 = lift all restrictions, 1 = advice and testing, 2 = closures, 3 = lockdown)',
    parse: (t) => {
      if (/\b(?:lift|end|remove|drop|ease)\b.*\b(?:lockdown|restrictions|closures|quarantine|distancing)\b/i.test(t) && !/\b(?:trade|export|import|immigration)\b/i.test(t)) return { quantity: 0 }
      if (/\b(?:lock\s?down|impose\s+(?:a\s+)?quarantine|stay[- ]at[- ]home)\b/i.test(t)) return { quantity: 3 }
      if (/\bclose\s+(?:the\s+)?(?:schools|restaurants|shops|public\s+places)\b|\bsocial\s+distancing\b/i.test(t)) return { quantity: 2 }
      return /\b(?:mass\s+testing|test\s+and\s+trace|wear\s+masks|mask\s+mandate|health\s+advice)\b/i.test(t) ? { quantity: 1 } : null
    },
    label: (p) => `Epidemic rules: ${MEASURES[clamp(p.quantity ?? 0, 0, 3)].toLowerCase()}`,
    headline: (p, _w, A) => ((p.quantity ?? 0) === 3 ? `${A} Goes Into Lockdown` : (p.quantity ?? 0) === 0 ? `${A} Lifts Epidemic Restrictions` : `${A} Announces ${MEASURES[p.quantity ?? 1]}`),
    mood: (p) => [1, 0.5, -0.5, -2][clamp(p.quantity ?? 0, 0, 3)],
    apply: (d, id, p) => {
      const x = mine(d, id)
      const q = clamp(Math.round(p.quantity ?? 0), 0, 3)
      if (x.measures === q && x.chosen) refuse(`The rule is already: ${MEASURES[q].toLowerCase()}.`)
      x.measures = q
      x.chosen = true
      return `New rule: ${MEASURES[q].toLowerCase()}. ${q === 0 ? 'Life and business return to normal, and the disease spreads freely among those not protected.' : `Contacts between people fall by about ${Math.round((1 - CONTACT[q]) * 100)}%, at a cost of about ${DRAG[q]} points of growth a year while it lasts.`}`
    },
  },
  {
    kind: 'epidemic_borders', category: 'government', prompt: 'epidemic_borders|close or epidemic_borders|open (travel ban because of an epidemic)',
    parse: (t) => (/\b(?:travel\s+ban|ban\s+(?:all\s+)?travel|close\s+(?:the\s+)?(?:borders|airports)\s+(?:to|because|against|for)\b.*\b(?:travel|virus|disease|epidemic|pandemic|outbreak|visitors))/i.test(t) ? { detail: /\b(?:lift|end|remove)\b/i.test(t) ? 'open' : 'close' } : /\b(?:reopen|open)\s+(?:the\s+)?(?:borders|airports)\s+(?:to|for)\s+travel/i.test(t) ? { detail: 'open' } : null),
    label: (p) => (p.detail === 'open' ? 'Reopen the borders to travel' : 'Close the borders to travellers'),
    headline: (p, _w, A) => (p.detail === 'open' ? `${A} Reopens Its Borders to Travel` : `${A} Bans Travel to Keep Out Disease`),
    apply: (d, id, p) => {
      const n = d.sim!.nations[id]
      if (!activeEpidemic(d) && p.detail !== 'open') refuse('There is no epidemic abroad to keep out. (To limit migration, order "restrict immigration".)')
      const shut = p.detail !== 'open'
      if (!!n.bonuses.bordersShut === shut) refuse(shut ? 'The borders are already closed to travellers.' : 'The borders are already open to travel.')
      n.bonuses.bordersShut = shut ? 1 : 0
      if (n.epidemic) n.epidemic.bordersClosed = shut
      n.bonuses.tourismShut = shut ? 1 : 0
      return shut ? 'Travel stops except for goods and citizens returning home. It slows the disease\'s arrival and departure, and closes the tourism industry for as long as it lasts.' : 'Travellers may enter again.'
    },
  },
  {
    kind: 'epidemic_vaccine', category: 'economy', prompt: 'epidemic_vaccine (quantity = USD for vaccine research)',
    parse: (t) => (/\bvaccin/i.test(t) && /\b(?:fund|develop|research|invest|spend|speed|buy)\b/i.test(t) ? { quantity: moneyIn(t) } : null),
    label: (p) => `Fund a vaccine${p.quantity ? ` with ${usdText(p.quantity)}` : ''}`,
    headline: (_p, _w, A) => `${A} Funds Race for a Vaccine`,
    mood: () => 1,
    apply: (d, id, p) => {
      const ep = activeEpidemic(d) ?? refuse('There is no epidemic to develop a vaccine against.')
      const e = d.entities[id]
      const usd = p.quantity ?? e.economy.gdpUsd * 0.0005
      if (usd > e.economy.treasuryUsd) refuse(`The treasury holds only ${usdText(e.economy.treasuryUsd)}.`)
      e.economy.treasuryUsd -= usd
      if (ep.vaccineTurn != null) {
        const x = mine(d, id)
        const more = clamp(usd / 20 / e.population.total, 0.005, 0.4)
        x.vaccinated = clamp(x.vaccinated + more, 0, 0.85)
        return `${usdText(usd)} buys vaccines for another ${Math.round(more * 100)}% of the population. ${Math.round(x.vaccinated * 100)}% are now protected.`
      }
      const gain = clamp((usd / 1e10) * 0.12, 0.002, 0.35)
      ep.vaccine = round(Math.min(1, ep.vaccine + gain), 3)
      return `${usdText(usd)} goes to laboratories. Work on a vaccine is about ${Math.round(ep.vaccine * 100)}% complete.`
    },
  },
)
