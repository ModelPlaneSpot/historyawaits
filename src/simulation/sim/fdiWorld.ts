import type { FdiWorld, WorldState } from '@/domain/schemas'

/**
 * The world's investment ledger. Each month the investment model decides
 * how much every large investor puts into every country; this keeps the
 * running total of what each investor owns in each country (worn down by
 * 3% a year as plants age and are sold), so the game can show who owns
 * what where, whose money is spreading and where the largest investor has
 * changed: a measure of economic influence.
 */
const MONTH = 10 / 121.75
const WEAR = 0.03
/** Holdings below this, with little new money, are dropped to keep saves small. */
const KEEP_USD = 2e8
const KEEP_FLOW = 5e7
const HISTORY = 25

export const key = (investor: string, host: string) => `${investor}|${host}`
export const fdiOf = (state: WorldState): FdiWorld | null => state.sim?.fdi ?? null

/** Called by the investment model once a month with this month's flows
 *  into each host: [investor, USD a year]. */
export function recordFdi(state: WorldState, turn: number, into: Map<string, [string, number][]>): void {
  const sim = state.sim
  if (!sim) return
  const first = !sim.fdi
  const w: FdiWorld = (sim.fdi ??= { links: {}, flows: [], history: {}, leaders: {}, shifts: [], months: 0 })
  const flow = new Map<string, number>()
  for (const [host, list] of into) for (const [src, usd] of list) flow.set(key(src, host), usd)
  if (first) {
    // What foreigners already own is shared out like this month's money.
    for (const [host, list] of into) {
      const stock = sim.nations[host]?.investment?.inStock ?? 0
      const sum = list.reduce((a, x) => a + x[1], 0)
      if (sum > 0) for (const [src, usd] of list) { const v = (stock * usd) / sum; if (v >= KEEP_USD) w.links[key(src, host)] = Math.round(v) }
    }
  } else {
    for (const k of new Set([...Object.keys(w.links), ...flow.keys()])) {
      const v = (w.links[k] ?? 0) * (1 - WEAR * MONTH) + (flow.get(k) ?? 0) * MONTH
      if (v >= KEEP_USD || (flow.get(k) ?? 0) >= KEEP_FLOW) w.links[k] = Math.round(v)
      else delete w.links[k]
    }
  }
  // Countries that are gone keep no holdings.
  for (const k of Object.keys(w.links)) { const [a, b] = k.split('|'); if (!sim.nations[a] || !sim.nations[b]) delete w.links[k] }
  w.flows = [...flow].map(([k, usd]) => { const [a, b] = k.split('|'); return [a, b, Math.round(usd)] as [string, string, number] }).sort((a, b) => b[2] - a[2]).slice(0, 40)
  const abroad = new Map<string, number>()
  const owners = new Map<string, [string, number][]>()
  for (const [k, v] of Object.entries(w.links)) {
    const [a, b] = k.split('|')
    abroad.set(a, (abroad.get(a) ?? 0) + v)
    const l = owners.get(b) ?? []
    l.push([a, v])
    owners.set(b, l)
  }
  for (const [id, v] of abroad) w.history[id] = [...(w.history[id] ?? []), Math.round(v)].slice(-HISTORY)
  for (const id of Object.keys(w.history)) if (!abroad.has(id)) delete w.history[id]
  // The largest investor in each country; a change needs a clear lead.
  for (const [host, l] of owners) {
    const [top, usd] = l.sort((a, b) => b[1] - a[1])[0]
    const was = w.leaders[host]
    if (!was || !first && was !== top && usd > (w.links[key(was, host)] ?? 0) * 1.05) {
      if (was && was !== top) w.shifts = [...w.shifts, { turn, hostId: host, fromId: was, toId: top }].slice(-30)
      w.leaders[host] = top
    }
  }
  w.months += 1
}

export interface Holding { id: string; usd: number; share: number }
/** Who owns the foreign investment in a country, largest first. */
export function ownersOf(state: WorldState, host: string): Holding[] {
  const w = fdiOf(state)
  if (!w) return []
  const l = Object.entries(w.links).filter(([k]) => k.endsWith(`|${host}`)).map(([k, usd]) => ({ id: k.split('|')[0], usd }))
  // Against all that foreigners own here: small holdings not tracked count as others.
  const sum = Math.max(l.reduce((a, x) => a + x.usd, 0), state.sim?.nations[host]?.investment?.inStock ?? 0)
  return l.map((x) => ({ ...x, share: sum ? x.usd / sum : 0 })).sort((a, b) => b.usd - a.usd)
}
/** Where a country's firms own plants and companies, largest first. */
export function holdingsOf(state: WorldState, investor: string): Holding[] {
  const w = fdiOf(state)
  if (!w) return []
  const l = Object.entries(w.links).filter(([k]) => k.startsWith(`${investor}|`)).map(([k, usd]) => ({ id: k.split('|')[1], usd }))
  const sum = l.reduce((a, x) => a + x.usd, 0)
  return l.map((x) => ({ ...x, share: sum ? x.usd / sum : 0 })).sort((a, b) => b.usd - a.usd)
}

export interface Investor { id: string; usd: number; /** Change over the past year (or since the record began), % */ growth: number | null; months: number; leads: number; hosts: number }
/** The world's investors, by what they own abroad. */
export function investorTable(state: WorldState): Investor[] {
  const w = fdiOf(state)
  if (!w) return []
  const leads = new Map<string, number>()
  for (const id of Object.values(w.leaders)) leads.set(id, (leads.get(id) ?? 0) + 1)
  const hosts = new Map<string, number>()
  for (const k of Object.keys(w.links)) { const a = k.split('|')[0]; hosts.set(a, (hosts.get(a) ?? 0) + 1) }
  return Object.entries(w.history).map(([id, h]) => {
    const now = h[h.length - 1] ?? 0
    const then = h.length > 1 ? h[Math.max(0, h.length - 13)] : null
    return { id, usd: now, growth: then ? ((now - then) / then) * 100 : null, months: Math.min(12, h.length - 1), leads: leads.get(id) ?? 0, hosts: hosts.get(id) ?? 0 }
  }).sort((a, b) => b.usd - a.usd)
}

/** Countries where one investor owns a large share of all foreign
 *  investment: where its economic influence is greatest. */
export function dominantInvestors(state: WorldState, limit = 8): { investor: string; host: string; usd: number; share: number }[] {
  const w = fdiOf(state)
  if (!w) return []
  return Object.entries(w.leaders).map(([host, investor]) => { const o = ownersOf(state, host)[0]; return { investor, host, usd: o?.usd ?? 0, share: o?.share ?? 0 } })
    .filter((x) => x.share >= 0.3 && (state.sim?.nations[x.host]?.investment?.inStock ?? 0) >= 5e9).sort((a, b) => b.share - a.share).slice(0, limit)
}
