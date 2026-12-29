import type { Affairs, WorldState } from '@/domain/schemas'

/** The records of public affairs. Kept free of other systems, so that
 *  anything can write to it without import cycles. */
export const emptyAffairs = (): Affairs => ({
  nextNo: 1, seen: 0, trust: {}, policies: {}, mediations: [], rows: [], charges: [], invites: [], recognized: {}, regimes: {}, newRegimes: [], ballots: [],
  alerts: {}, renewals: [], doctrines: {}, doctrineLog: [], sales: [], fleets: [], ministers: {}, cabinet: {}, regional: [], regionParty: {}, pacts: [], pledges: [], polls: {}, inquiries: [], successors: {},
  risk: {}, topInvestor: {}, moves: [], labour: [], forecasts: {}, scored: {}, currencySeen: {}, flags: {}, capitals: {}, universities: [], uniYear: 0, school0: {}, loans: [], censusCalls: {}, sympathy: [],
})
export const affairsOf = (state: WorldState): Affairs => (state.sim!.affairs ??= emptyAffairs())
export function newId(state: WorldState, prefix: string): string {
  const a = affairsOf(state)
  a.nextNo += 1
  return `${prefix}${a.nextNo}`
}
/** Adds to a list and drops the oldest beyond `max`. */
export function put<T>(l: T[], x: T, max = 80): T {
  l.push(x)
  if (l.length > max) l.splice(0, l.length - max)
  return x
}

export function noteSale(state: WorldState, sellerId: string, buyerId: string, item: string, n: number, usd: number, turn: number): void {
  if (state.sim) put(affairsOf(state).sales, { turn, sellerId, buyerId, item, n, usd: Math.round(usd) }, 160)
}
export function noteBallot(state: WorldState, orgId: string, aboutId: string, votes: Record<string, 'yes' | 'no' | 'abstain'>, passed: boolean, turn: number): void {
  if (state.sim) put(affairsOf(state).ballots, { id: newId(state, 'BAL'), turn, orgId, aboutId, votes: { ...votes }, passed }, 60)
}
/** Keeps the list of recognizing governments in step with the count. */
export function noteRecognition(state: WorldState, by: string, subject: string, yes: boolean): boolean {
  const l = state.sim?.affairs?.recognized[subject]
  if (!l) return true
  const i = l.indexOf(by)
  if (yes === i >= 0) return false
  if (yes) l.push(by)
  else l.splice(i, 1)
  return true
}
