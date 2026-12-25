import type { Bill, NationSim, PoliticalParty, StructuredAction, WorldEntity, WorldState } from '@/domain/schemas'
import { TAX_TYPES } from '@/domain/schemas'
import { pushNews } from '../modules/news'
import { civicOf, refuse, registerOrders } from './civicOrders'
import { budgetLinePct } from './finance'
import { clamp, hash01, nextSimId, round } from './ids'
import { pointsAtRate, taxPoints } from './taxes'

/**
 * Parliament. In a democracy with party seats, a big decision of the player
 * becomes a bill: parliament votes about a month later and can say no. Small
 * changes stay instant, and so does everything under a state of emergency or
 * without an elected parliament. Each party's seats split according to
 * whether it governs, whether the bill suits its ideology, how popular the
 * government is, and the deals struck before the vote.
 */
export const VOTE_DELAY = 10
const MAX_DEALS = 2
const KEEP_BILLS = 10

export function hasParliament(e: WorldEntity, n: NationSim): boolean {
  return e.government.type === 'democracy' && !e.emergency && Object.values(n.politics.seats).some((v) => v > 0)
}

/** Which way a decision leans, or null when it is too small to need a law. */
export function billLean(state: WorldState, a: StructuredAction): number | null {
  const e = state.entities[a.actor]
  const n = state.sim?.nations[a.actor]
  if (!e || !n?.finance || !n.society) return null
  const p = a.percent ?? 0
  switch (a.action) {
    case 'set_tax_rate': {
      const d = p - e.economy.taxRatePct
      return Math.abs(d) > 2.05 ? Math.sign(d) * 0.6 : null
    }
    case 'set_tax_type': {
      const t = TAX_TYPES.find((x) => x === a.note)
      if (!t || a.percent == null) return null
      const d = pointsAtRate(n, t, p) - taxPoints(e, n, t)
      return Math.abs(d) > 1 ? Math.sign(d) * (t === 'consumption' ? -0.3 : t === 'payroll' ? 0.2 : 0.8) : null
    }
    case 'set_budget_line': {
      if (!a.note || a.percent == null) return null
      const d = p - budgetLinePct(e, n, a.note as Parameters<typeof budgetLinePct>[2])
      return Math.abs(d) > 1.05 ? Math.sign(d) * 0.6 : null
    }
    case 'nationalize':
    case 'nationalize_company':
      return 1
    case 'privatize':
      return -1
    case 'set_retirement_age': {
      const d = (a.quantity ?? n.society.retirementAge) - n.society.retirementAge
      return Math.abs(d) > 1 ? -Math.sign(d) * 0.6 : null
    }
    case 'set_bank_independence':
      return a.note === 'restore' ? -0.3 : 0.4
    case 'civic_order': {
      const c = civicOf(a)
      return c?.order.lean?.(c.p, state, a.actor) ?? null
    }
    default:
      return null
  }
}

/** Share of a party's members voting for (0-1). */
function partyFor(e: WorldEntity, n: NationSim, party: PoliticalParty, lean: number, deals: number, seed: string): number {
  const gov = n.politics.coalition.includes(party.id) || party.id === e.government.rulingPartyId
  const likes = lean * ((party.ideology.economicLeft - 50) / 50) * (gov ? 0.2 : 0.4)
  const mood = (n.politics.approval - 42) * 0.004
  const v = (gov ? 0.9 : 0.24) + likes + mood + deals * (gov ? 0.04 : 0.13) + (hash01(`${seed}|${party.id}`) - 0.5) * 0.12
  return clamp(v, 0.02, 0.99)
}

/** The vote as it would go now: seats for, % of all seats, by party. */
export function countVotes(e: WorldEntity, n: NationSim, lean: number, deals: number, seed: string): { votes: Record<string, number>; forPct: number } {
  const votes: Record<string, number> = {}
  let yes = 0
  let all = 0
  for (const [id, seats] of Object.entries(n.politics.seats)) {
    if (seats <= 0) continue
    const party = e.parties.find((p) => p.id === id)
    const v = party ? seats * partyFor(e, n, party, lean, deals, seed) : seats * 0.4
    votes[id] = round(v, 1)
    yes += v
    all += seats
  }
  return { votes, forPct: round((yes / Math.max(1, all)) * 100, 1) }
}

export const pendingBill = (n: NationSim | undefined): Bill | undefined => n?.bills?.find((b) => b.status === 'pending')

function fileBill(n: NationSim, b: Bill): void {
  n.bills ??= []
  n.bills.push(b)
  if (n.bills.length > KEEP_BILLS) n.bills.splice(0, n.bills.length - KEEP_BILLS)
}

/** Files the player's decision as a bill; returns what to tell them. */
export function introduceBill(state: WorldState, a: StructuredAction, title: string, lean: number, turn: number): string {
  const e = state.entities[a.actor]
  const n = state.sim!.nations[a.actor]
  const id = nextSimId(state, 'BILL')
  fileBill(n, { id, title, action: a, lean, introducedTurn: turn, voteTurn: turn + VOTE_DELAY, status: 'pending', deals: 0, votes: {}, forPct: null, outcome: null })
  const { forPct } = countVotes(e, n, lean, 0, id)
  return `This needs a law. The bill "${title}" is before parliament, which votes in about a month; nothing changes until then. As things stand ${Math.round(forPct)}% of the seats would vote for it${forPct > 50 ? ', enough to pass.' : ', which is not enough.'} You can "negotiate with the opposition", "withdraw the bill" or "pass it by decree".`
}

/** Carries out a passed bill; given by the engine, which can reach the
 *  validators. Returns the message, or null if it was no longer possible. */
export type Enact = (state: WorldState, a: StructuredAction, turn: number) => { ok: boolean; message: string }

export function advanceLaws(state: WorldState, turn: number, enact: Enact): void {
  const id = state.playerEntityId
  for (;;) {
    // Looked up afresh each time: enacting a law replaces parts of the state.
    const n = state.sim?.nations[id]
    const bill = n?.bills?.find((b) => b.status === 'pending' && b.voteTurn <= turn)
    if (!n || !bill) return
    vote(state, id, bill.id, turn, enact)
  }
}

/** How the public would vote on a bill: on the government, mostly, and on
 *  whether it costs them something. */
export function publicVote(n: NationSim, b: Bill): number {
  const hurts = (b.action.action === 'set_tax_rate' && b.lean > 0) || (b.action.action === 'set_retirement_age' && b.lean < 0) || (b.action.action === 'set_budget_line' && b.lean < 0)
  const pleases = (b.action.action === 'set_tax_rate' && b.lean < 0) || (b.action.action === 'set_retirement_age' && b.lean > 0) || (b.action.action === 'set_budget_line' && b.lean > 0)
  return round(clamp(50 + (n.politics.approval - 42) * 0.5 + (hurts ? -13 : pleases ? 12 : 2) + (hash01(`${b.id}|people`) - 0.5) * 12, 3, 97), 1)
}

function vote(state: WorldState, id: string, billId: string, turn: number, enact: Enact): void {
  const e = state.entities[id]
  const n = state.sim!.nations[id]
  const bill = n.bills!.find((b) => b.id === billId)!
  const c = bill.popular ? { votes: {}, forPct: publicVote(n, bill) } : countVotes(e, n, bill.lean, bill.deals, bill.id)
  const who = bill.popular ? 'Voters' : 'Parliament'
  const share = bill.popular ? 'of votes' : 'of the seats'
  bill.votes = c.votes
  bill.forPct = c.forPct
  const passed = c.forPct > 50
  bill.status = passed ? 'passed' : 'rejected'
  if (!passed) {
    bill.outcome = 'Voted down'
    n.politics.decisionMood -= 2
    pushNews(state, turn, `${e.name}'s ${bill.popular ? 'Voters Reject' : 'Parliament Rejects'} Bill: ${bill.title}`, `${who} ${bill.popular ? 'have' : 'has'} voted down the government's bill "${bill.title}", with ${c.forPct}% ${share} in favour. ${bill.popular ? '' : blockers(e, c.votes, n)}`, [id], { category: 'politics', importance: 'major', historyCategory: 'government', causes: [`Only ${c.forPct}% ${share} in favour`, `Government approval at ${Math.round(n.politics.approval)}%`], consequences: ['The change does not happen', 'The government looks weaker'] })
    return
  }
  const action = JSON.parse(JSON.stringify(bill.action)) as StructuredAction
  const title = bill.title
  const r = enact(state, action, turn)
  const after = state.sim!.nations[id].bills!.find((b) => b.id === billId)!
  after.outcome = r.ok ? r.message : `Passed, but it could not be carried out: ${r.message}`
  pushNews(state, turn, `${e.name}'s ${bill.popular ? 'Voters Approve' : 'Parliament Passes'} Bill: ${title}`, `${who} ${bill.popular ? 'have' : 'has'} passed the bill "${title}", with ${c.forPct}% ${share} in favour. ${after.outcome}`, [id], { category: 'politics', importance: 'major', historyCategory: 'government', causes: [`${c.forPct}% of seats in favour`], consequences: [r.ok ? 'The law takes effect' : 'The law has no effect'] })
}

function blockers(e: WorldEntity, votes: Record<string, number>, n: NationSim): string {
  const worst = Object.entries(votes).map(([id, v]) => ({ id, no: (n.politics.seats[id] ?? 0) - v })).sort((a, b) => b.no - a.no)[0]
  const name = e.parties.find((p) => p.id === worst?.id)?.name
  return name ? `Most of the votes against came from ${name}.` : ''
}

/** An AI government asks its own parliament. True = it may go ahead. */
export function parliamentAgrees(state: WorldState, e: WorldEntity, n: NationSim, title: string, lean: number, turn: number, tell: boolean): boolean {
  if (!hasParliament(e, n)) return true
  const seed = `${e.id}|${turn}|${title}`
  const c = countVotes(e, n, lean, 0, seed)
  const ok = c.forPct > 50
  if (!ok) {
    n.politics.decisionMood -= 1
    if (tell) pushNews(state, turn, `${e.name}'s Parliament Rejects ${title}`, `Parliament has voted down the government's plan for ${title.toLowerCase()}, with only ${c.forPct}% of the seats in favour. ${blockers(e, c.votes, n)}`, [e.id], { category: 'politics', importance: 'medium', historyCategory: 'government', causes: [`Only ${c.forPct}% of seats in favour`], consequences: ['The plan is dropped for now'] })
  }
  return ok
}

const needBill = (state: WorldState, id: string): Bill => pendingBill(state.sim!.nations[id]) ?? refuse('No bill is before parliament. Big decisions (taxes, large budget changes, nationalizations) become bills when you order them.')

registerOrders(
  {
    kind: 'bill', category: 'government', prompt: '',
    parse: () => null,
    label: (p) => `Send a bill to parliament: ${p.detail}`,
    headline: (p, _w, A) => `${A}'s Government Sends Bill to Parliament: ${p.detail}`,
    apply: () => refuse('Order the change itself; it becomes a bill if it needs one.'),
  },
  {
    kind: 'bill_deal', category: 'government', prompt: 'bill_deal (win votes for the bill before parliament)',
    parse: (t) => (/\b(?:negotiate|talk|bargain|deal|compromise)\b.*\b(?:opposition|parliament|parties|lawmakers|legislators|congress)\b|\b(?:lobby|persuade|whip)\s+(?:the\s+)?(?:parliament|congress|opposition|lawmakers|legislators|mps)\b/i.test(t) && !/\bcoup\b/i.test(t) ? {} : null),
    label: () => 'Negotiate with other parties to win votes for the bill',
    apply: (d, id) => {
      const b = needBill(d, id)
      if (b.deals >= MAX_DEALS) refuse('The other parties have already had all the concessions they will accept on this bill.')
      const e = d.entities[id]
      const n = d.sim!.nations[id]
      const before = countVotes(e, n, b.lean, b.deals, b.id).forPct
      b.deals += 1
      const cost = e.economy.gdpUsd * 0.0005
      e.economy.treasuryUsd -= cost
      n.politics.decisionMood -= 0.7
      const after = countVotes(e, n, b.lean, b.deals, b.id).forPct
      return `Talks with the other parties bring concessions worth ${Math.round(cost / 1e6).toLocaleString()} million dollars in local projects. Expected support for "${b.title}" goes from ${Math.round(before)}% to ${Math.round(after)}% of the seats${after > 50 ? ', a majority' : ', still short of a majority'}. Your own voters grumble about the deal.`
    },
  },
  {
    kind: 'bill_referendum', category: 'government', importance: 'major', prompt: 'bill_referendum (let the voters decide the bill before parliament)',
    parse: (t) => (/\breferendum\b/i.test(t) && /\b(?:bill|law)\b/i.test(t) ? {} : null),
    label: () => 'Put the bill to a referendum',
    headline: (_p, _w, A) => `${A} to Hold Referendum on Government Bill`,
    apply: (d, id, _p, turn) => {
      const b = needBill(d, id)
      if (b.popular) refuse('A referendum on this bill is already planned.')
      b.popular = true
      b.voteTurn = turn + 20
      const cost = d.entities[id].economy.gdpUsd * 0.0001
      d.entities[id].economy.treasuryUsd -= cost
      return `The voters, not parliament, will decide on "${b.title}" in two months. Polls expect about ${Math.round(publicVote(d.sim!.nations[id], b))}% in favour.`
    },
  },
  {
    kind: 'bill_withdraw', category: 'government', prompt: 'bill_withdraw (drop the bill before parliament)',
    parse: (t) => (/\b(?:withdraw|drop|abandon|scrap|pull)\b.*\b(?:bill|proposed\s+law)\b/i.test(t) ? {} : null),
    label: () => 'Withdraw the bill before parliament',
    apply: (d, id) => {
      const b = needBill(d, id)
      b.status = 'withdrawn'
      b.outcome = 'Withdrawn by the government'
      return `The government withdraws the bill "${b.title}". Nothing changes.`
    },
  },
  {
    kind: 'bill_decree', category: 'government', importance: 'major', prompt: 'bill_decree (enact the bill before parliament by decree)',
    parse: (t) => (/\bdecree\b/i.test(t) && /\b(?:pass|enact|bill|law|rule|bypass|push|issue|it)\b/i.test(t) ? {} : null),
    label: () => 'Enact the bill by decree, without parliament',
    headline: (_p, _w, A) => `${A}'s Government Bypasses Parliament by Decree`,
    mood: () => -6,
    apply: (d, id, _p, turn) => {
      const b = needBill(d, id)
      const e = d.entities[id]
      const n = d.sim!.nations[id]
      // Voted on at the next tick, with the outcome already settled.
      b.voteTurn = turn
      b.status = 'decreed'
      e.government.stability = clamp(e.government.stability - 5, 0, 100)
      e.population.unrest = clamp(e.population.unrest + 5, 0, 100)
      n.politics.corruption = clamp(n.politics.corruption + 1, 0, 100)
      return `The government enacts "${b.title}" by decree, without a vote. The opposition calls it an attack on parliament: stability falls and protests are likely.`
    },
  },
)

/** The bill just decreed, so the validator can carry it out at once. */
export const decreedBill = (n: NationSim | undefined): Bill | undefined => n?.bills?.find((b) => b.status === 'decreed' && b.outcome === null)
