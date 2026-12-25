import type { Company, CompanyScandal, LobbyRequest, NationSim, WorldEntity, WorldState } from '@/domain/schemas'
import { pushNews } from '../modules/news'
import { isAlive } from '@/igpt/context'
import { composeBonuses, updateProgramsFor } from './budget'
import { refuse, registerOrders, usdText } from './civicOrders'
import { SECTOR_INFO } from './companies'
import { clamp, drift, hash01, nextSimId, round } from './ids'
import { pointsAtRate, setTaxType, taxRateOf } from './taxes'

/**
 * Business and government, monthly. Large companies ask for tax cuts,
 * subsidies, tariffs or looser rules; granting it helps them, costs others
 * and feeds corruption. Companies are caught cheating; the state can punish
 * them or look away. Firms of one industry that sit close together make each
 * other better: an industrial cluster.
 */
const ASKS: Record<LobbyRequest['ask'], string> = { tax: 'a lower corporate tax', subsidy: 'subsidies for its industry', tariff: 'higher tariffs on foreign rivals', rules: 'looser safety and environmental rules' }
export const askText = (r: LobbyRequest): string => ASKS[r.ask]
const WRONGS: [string, number][] = [['paid bribes to win public contracts', 0.9], ['hid losses in its accounts', 0.8], ['sold products it knew were unsafe', 0.9], ['dumped toxic waste illegally', 0.7], ['fixed prices with its rivals', 0.6], ['let hackers steal the data of millions of customers', 0.5], ['underpaid thousands of workers', 0.5]]

export function advanceLobbying(state: WorldState, turn: number, rng: () => number): void {
  const sim = state.sim
  if (!sim?.companies) return
  const by = new Map<string, Company[]>()
  for (const c of Object.values(sim.companies)) if (c.status === 'active') by.set(c.countryId, [...(by.get(c.countryId) ?? []), c])
  for (const [id, firms] of by) {
    const e = state.entities[id]
    const n = sim.nations[id]
    if (!e || !n || !isAlive(e)) continue
    const auto = id !== state.playerEntityId || state.igpt.autopilot
    clusters(state, e, n, firms, turn)
    n.lobby = (n.lobby ?? []).filter((r) => r.untilTurn > turn && sim.companies![r.companyId]?.status === 'active')
    for (const s of n.scandals ?? []) if (s.untilTurn <= turn && sim.companies[s.companyId]) conclude(state, e, n, s, 'courts', turn)
    if (rng() < 0.05 && n.lobby.length < 2 && firms.length) {
      const big = [...firms].sort((a, b) => b.marketCap - a.marketCap).slice(0, 6)
      const c = big[Math.floor(rng() * big.length)]
      const goods = SECTOR_INFO[c.sector].goods.length > 0
      const asks: LobbyRequest['ask'][] = ['tax', 'rules', ...(c.quality < 55 && goods ? (['tariff', 'subsidy'] as const) : goods ? (['subsidy'] as const) : [])]
      const r: LobbyRequest = { id: nextSimId(state, 'LOB'), companyId: c.id, ask: asks[Math.floor(rng() * asks.length)], turn, untilTurn: turn + 40 }
      if (auto) {
        // Governments give in more often where corruption is high.
        if (rng() < n.politics.corruption / 160) grant(state, e, n, r)
      } else {
        n.lobby.push(r)
        pushNews(state, turn, `${c.name} Asks the Government for Favours`, `${c.name}, with ${c.employees.toLocaleString()} employees, wants ${ASKS[r.ask]}. You can "accept the request of ${c.name}" or "reject the request of ${c.name}"; without an answer it lapses in four months.`, [id], { category: 'economy', importance: 'medium', historyCategory: 'government' })
      }
    }
    if (rng() < 0.006 + n.politics.corruption * 0.00012 && firms.length && (n.scandals?.length ?? 0) < 2) expose(state, e, n, firms[Math.floor(rng() * firms.length)], turn, rng, auto)
    composeBonuses(n)
  }
}

export function grant(state: WorldState, e: WorldEntity, n: NationSim, r: LobbyRequest): string {
  const c = state.sim!.companies![r.companyId]
  n.politics.corruption = round(clamp(n.politics.corruption + 0.8, 0, 100))
  if (r.ask === 'tax') {
    const now = taxRateOf(e, n, 'corporate')
    const to = Math.max(2, now - 1.5)
    const lost = pointsAtRate(n, 'corporate', now) - pointsAtRate(n, 'corporate', to)
    setTaxType(e, n, 'corporate', to)
    return `Corporate tax falls from ${now.toFixed(1)}% to ${to.toFixed(1)}%, which costs the budget about ${lost.toFixed(2)}% of GDP a year.`
  }
  if (r.ask === 'subsidy') {
    n.subsidies = { ...(n.subsidies ?? {}), [c.sector]: round((n.subsidies?.[c.sector] ?? 0) + 0.1) }
    updateProgramsFor(state, e, n)
    return `${SECTOR_INFO[c.sector].label} gets 0.1% of GDP a year more in subsidies.`
  }
  if (r.ask === 'tariff') {
    n.trade.tariffPct = round(clamp(n.trade.tariffPct + 1.5, 0, 100), 1)
    c.quality = clamp(c.quality - 0.5, 5, 98)
    return `The general import tariff rises to ${n.trade.tariffPct}%. ${c.name} is shielded from foreign rivals, and shoppers pay more.`
  }
  c.quality = clamp(c.quality + 1.5, 5, 98)
  if (n.climate) n.climate.pm0 = round(n.climate.pm0 * 1.01)
  n.bonuses.scandalRisk = round((n.bonuses.scandalRisk ?? 0) + 0.002, 4)
  return `${c.name} saves money on safety and clean-up. The air gets a little dirtier, and accidents and cheating become likelier.`
}

function expose(state: WorldState, e: WorldEntity, n: NationSim, c: Company, turn: number, rng: () => number, auto: boolean): void {
  const [what, severity] = WRONGS[Math.floor(rng() * WRONGS.length)]
  c.marketCap = Math.round(c.marketCap * (1 - severity * 0.2))
  c.quality = round(clamp(c.quality - severity * 4, 5, 98))
  c.log.push({ turn, text: `Scandal: ${what}` })
  if (c.log.length > 10) c.log.shift()
  const s: CompanyScandal = { id: nextSimId(state, 'CS'), companyId: c.id, what, severity, turn, untilTurn: turn + 30 }
  n.scandals = [...(n.scandals ?? []), s]
  const big = c.revenue > 2e10 || e.isPlayerControlled
  if (big) pushNews(state, turn, `${c.name} Caught in Scandal`, `${c.name} of ${e.name} has ${what}, according to investigators. Its shares are falling.${auto ? '' : ` You can "investigate ${c.name}" or "cover up the scandal at ${c.name}"; otherwise the courts will deal with it.`}`, [e.id], { category: 'economy', importance: e.isPlayerControlled ? 'medium' : 'minor', historyCategory: 'scandal', causes: [`${c.name} ${what}`], consequences: ['Lost trust and market value'] })
  if (auto) conclude(state, e, n, s, rng() < n.politics.corruption / 130 ? 'hush' : 'courts', turn)
}

function conclude(state: WorldState, e: WorldEntity, n: NationSim, s: CompanyScandal, how: 'courts' | 'investigate' | 'hush', turn: number): string {
  const c = state.sim!.companies![s.companyId]
  n.scandals = (n.scandals ?? []).filter((x) => x.id !== s.id)
  if (how === 'hush') {
    n.politics.corruption = round(clamp(n.politics.corruption + 1.5, 0, 100))
    c.marketCap = Math.round(c.marketCap * (1 + s.severity * 0.1))
    return `Prosecutors are told to drop the case against ${c.name}. Its shares recover, and corruption rises.`
  }
  const fine = Math.round(c.revenue * 0.02 * s.severity * (how === 'investigate' ? 2 : 1))
  c.cash = Math.round(c.cash - fine)
  if (c.cash < 0) { c.debt += -c.cash; c.cash = 0 }
  e.economy.treasuryUsd += fine
  c.log.push({ turn, text: `Fined ${usdText(fine)}` })
  if (c.log.length > 10) c.log.shift()
  if (how === 'investigate') n.politics.corruption = round(clamp(n.politics.corruption - 1.2, 0, 100))
  return `${c.name} is fined ${usdText(fine)}, paid to the treasury.${how === 'investigate' ? ' Other firms take note, and corruption falls a little.' : ''}`
}

/** Clusters: the leading firms of an industry around one city. */
function clusters(state: WorldState, e: WorldEntity, n: NationSim, firms: Company[], turn: number): void {
  if (n.clusters && Math.floor(turn / 10) % 6 !== 0) return
  const old = new Map((n.clusters ?? []).map((c) => [c.sector, c]))
  const out: NonNullable<NationSim['clusters']> = []
  for (const sector of new Set(firms.map((c) => c.sector))) {
    const f = firms.filter((c) => c.sector === sector)
    const share = f.reduce((a, c) => a + c.share, 0)
    const zone = n.zones?.find((z) => z.sector === sector)
    const goal = clamp((f.length - 1) * 18 + share * 60 + (f.reduce((a, c) => a + c.quality, 0) / f.length - 55) * 0.9 + (zone ? 20 : 0) + (n.devBank?.sector === sector ? 8 : 0) + (n.subsidies?.[sector] ?? 0) * 25, 0, 100)
    const prev = old.get(sector)
    const strength = round(prev ? drift(prev.strength, goal, 0.12) : goal, 1)
    if (strength < 30) continue
    const regions = e.territoryRegionIds.map((r) => state.regions[r]).filter(Boolean).sort((a, b) => b.gdpShare - a.gdpShare)
    const home = zone?.regionId ?? prev?.regionId ?? regions[Math.floor(hash01(`${e.id}|${sector}`) * Math.min(5, regions.length))]?.id
    if (home) out.push({ sector, regionId: home, strength })
    // Skilled workers and suppliers next door.
    for (const c of f) c.quality = round(clamp(c.quality + strength * 0.004, 5, 98), 2)
  }
  n.clusters = out.sort((a, b) => b.strength - a.strength).slice(0, 6)
  const sum = n.clusters.reduce((a, c) => a + c.strength, 0)
  n.bonuses.cluster0 ??= round(sum, 1)
  n.bonuses.clusterGrowth = round(clamp((sum - n.bonuses.cluster0) * 0.002, -0.3, 0.4), 3)
}

const pick = <T extends { companyId: string }>(s: WorldState, list: T[] | undefined, name: string, none: string): T => {
  if (!list?.length) refuse(none)
  const q = name.toLowerCase()
  return (q ? list!.find((r) => { const c = s.sim!.companies![r.companyId]?.name.toLowerCase() ?? ''; return c.includes(q) || q.includes(c) }) : list![0]) ?? refuse(`"${name}" has nothing before the government.`)
}
registerOrders(
  {
    kind: 'lobby_answer', category: 'economy', prompt: 'lobby_answer|accept <company> or lobby_answer|reject <company> (a company\'s request for favours)',
    parse: (t) => {
      const m = t.match(/\b(accept|grant|approve|reject|refuse|deny|decline)\s+(?:the\s+)?(?:request|demands?|lobby(?:ing|ists)?|favou?rs?)(?:\s+(?:of|from|by)\s+(.+))?$/i)
      return m ? { detail: `${/accept|grant|approve/i.test(m[1]) ? 'accept' : 'reject'} ${m[2] ?? ''}`.trim() } : null
    },
    label: (p) => `${p.detail.startsWith('accept') ? 'Accept' : 'Reject'} the request of ${p.detail.replace(/^\w+\s*/, '') || 'the company'}`,
    headline: (p, _w, A) => (p.detail.startsWith('accept') ? `${A}'s Government Bows to Business Lobby` : null),
    mood: (p) => (p.detail.startsWith('accept') ? -1.8 : 1),
    apply: (d, id, p) => {
      const n = d.sim!.nations[id]
      const r = pick(d, n.lobby, p.detail.replace(/^\w+\s*/, ''), 'No company is asking for anything.')
      const c = d.sim!.companies![r.companyId]
      n.lobby = n.lobby!.filter((x) => x.id !== r.id)
      if (p.detail.startsWith('accept')) return `${c.name} gets ${ASKS[r.ask]}. ${grant(d, d.entities[id], n, r)} Voters suspect a deal behind closed doors.`
      c.quality = clamp(c.quality - 0.5, 5, 98)
      return `${c.name} does not get ${ASKS[r.ask]}. Its managers grumble and invest a little less; voters approve.`
    },
  },
  {
    kind: 'company_scandal', category: 'government', prompt: 'company_scandal|investigate <company> or company_scandal|hush <company>',
    parse: (t, { me, world }) => {
      const named = () => (world.sim?.nations[me.id]?.scandals ?? []).some((s) => { const c = world.sim!.companies?.[s.companyId]; return c && t.toLowerCase().includes(c.name.toLowerCase()) })
      const hush = t.match(/\bcover\s+up\b(?:.*\b(?:at|of|for|by)\s+(.+))?/i) ?? t.match(/\bdrop\s+the\s+case\s+against\s+(.+)/i)
      if (hush) return { detail: `hush ${hush[1] ?? ''}`.trim() }
      const m = t.match(/\b(?:investigate|prosecute|fine|punish)\s+(.+)/i)
      return m && named() ? { detail: `investigate ${m[1]}` } : null
    },
    label: (p) => (p.detail.startsWith('hush') ? `Cover up the scandal${p.detail.length > 5 ? ` at ${p.detail.slice(5)}` : ''}` : `Investigate ${p.detail.replace(/^\w+\s*/, '')}`),
    headline: (p, _w, A) => (p.detail.startsWith('hush') ? null : `${A} Prosecutes ${p.detail.replace(/^\w+\s*/, '')}`),
    mood: (p) => (p.detail.startsWith('hush') ? -1 : 2),
    apply: (d, id, p, turn) => {
      const n = d.sim!.nations[id]
      const s = pick(d, n.scandals, p.detail.replace(/^\w+\s*/, ''), 'No company scandal is waiting for a decision.')
      return conclude(d, d.entities[id], n, s, p.detail.startsWith('hush') ? 'hush' : 'investigate', turn)
    },
  },
)
