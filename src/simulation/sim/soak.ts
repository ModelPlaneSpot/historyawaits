import type { WorldState } from '@/domain/schemas'
import { nationalAccounts } from './finance'
import { isAlive } from '@/igpt/context'

/**
 * Plausibility checks over a long autonomous run (spec part 20), shared by
 * scripts/soak-test.ts and the century test. Returns human-readable summary
 * lines and a list of problems (empty when the world behaved).
 */
export function soakReport(start: WorldState, end: WorldState): { lines: string[]; problems: string[] } {
  const lines: string[] = []
  const problems: string[] = []
  const alive = Object.values(end.entities).filter(isAlive)

  // --- numbers
  for (const e of Object.values(end.entities)) {
    const groups = { economy: e.economy, military: e.military, population: e.population } as Record<string, Record<string, unknown>>
    for (const [g, obj] of Object.entries(groups)) {
      for (const [k, v] of Object.entries(obj)) {
        if (typeof v === 'number' && !Number.isFinite(v)) problems.push(`${e.id} ${g}.${k} is ${v}`)
      }
    }
  }

  // --- economies
  let collapsed = 0
  let debtRunaway = 0
  for (const e of alive) {
    const before = start.entities[e.id]
    if (!before) continue
    const ratio = e.economy.gdpUsd / Math.max(1, before.economy.gdpUsd)
    const atWarLong = Object.values(end.wars).some((w) => (w.attackerIds.includes(e.id) || w.defenderIds.includes(e.id)) && (w.endTurn ?? end.turn) - w.startTurn > 100)
    if (ratio < 0.5 && !atWarLong && before.territoryRegionIds.length === e.territoryRegionIds.length) collapsed++
    if (e.economy.debtToGdpPct > 250) debtRunaway++
  }
  if (collapsed > 3) problems.push(`${collapsed} economies lost more than half their GDP without a war or territorial loss`)
  if (debtRunaway > 3) problems.push(`${debtRunaway} countries above 250% debt-to-GDP`)
  const worldGdp = (s: WorldState) => Object.values(s.entities).reduce((a, e) => a + e.economy.gdpUsd, 0)
  const years = Math.max(1, (end.turn - start.turn) / 121.75)
  const cagr = (Math.pow(worldGdp(end) / worldGdp(start), 1 / years) - 1) * 100
  lines.push(`world GDP: $${(worldGdp(start) / 1e12).toFixed(1)}T -> $${(worldGdp(end) / 1e12).toFixed(1)}T (${cagr.toFixed(2)}%/yr nominal)`)
  if (cagr < -1 || cagr > 9) problems.push(`world GDP growth ${cagr.toFixed(2)}%/yr is implausible`)
  const worldPop = (s: WorldState) => Object.values(s.entities).reduce((a, e) => a + e.population.total, 0)
  lines.push(`world population: ${(worldPop(start) / 1e9).toFixed(2)}B -> ${(worldPop(end) / 1e9).toFixed(2)}B`)
  const popRatio = worldPop(end) / worldPop(start)
  if (popRatio < Math.pow(0.99, years) || popRatio > Math.pow(1.02, years)) problems.push(`world population changed by ${((popRatio - 1) * 100).toFixed(1)}% in ${years.toFixed(0)} years`)

  // --- relations must agree from both sides on war
  let contradictions = 0
  for (const e of alive) {
    for (const r of e.relations) {
      const other = end.entities[r.otherEntityId]
      if (!other) continue
      const back = other.relations.find((x) => x.otherEntityId === e.id)
      if (r.status === 'war' && back && back.status !== 'war') contradictions++
    }
  }
  if (contradictions) problems.push(`${contradictions} one-sided war relations`)
  const allied = new Set<string>()
  for (const t of Object.values(end.treaties)) if (t.active && t.type === 'defense_pact') for (const a of t.memberIds) for (const b of t.memberIds) if (a < b) allied.add(`${a}|${b}`)
  let alliedAtWar = 0
  for (const w of Object.values(end.wars)) {
    if (!w.active) continue
    for (const a of w.attackerIds) for (const d of w.defenderIds) if (allied.has(a < d ? `${a}|${d}` : `${d}|${a}`)) alliedAtWar++
  }
  if (alliedAtWar) problems.push(`${alliedAtWar} pairs at war while in the same defense pact`)

  // --- history and news
  const sim = end.sim
  if (sim) {
    // The same event reported twice in a turn shares one record.
    const newsIds = new Set(sim.history.flatMap((h) => [h.newsId, `${h.turn} ${h.title}`]))
    const recent = end.news.filter((n) => n.turn > end.turn - 30)
    const unsaved = recent.filter((n) => !newsIds.has(n.id) && !newsIds.has(`${n.turn} ${n.headline}`)).length
    if (unsaved > 0) problems.push(`${unsaved} recent news items have no history record`)
    lines.push(`history: ${sim.history.length} records, ${sim.snapshots.length} snapshots`)

    // People: one living holder of each head-of-state/government post.
    const seats = new Map<string, number>()
    for (const p of Object.values(sim.people)) {
      if (!p.alive || p.status !== 'active') continue
      if (p.role === 'head_of_state' || p.role === 'head_of_government' || p.role === 'minister') {
        const key = `${p.countryId}|${p.role}|${p.portfolio ?? ''}`
        seats.set(key, (seats.get(key) ?? 0) + 1)
      }
    }
    const dupes = [...seats.entries()].filter(([, c]) => c > 1)
    if (dupes.length) problems.push(`${dupes.length} offices held by more than one person (e.g. ${dupes[0][0]})`)

    // Newspaper: no article repeated word for word within an edition window.
    const seen = new Map<string, number>()
    for (const ed of sim.editions) for (const a of ed.articles) seen.set(a.headline + a.lede, (seen.get(a.headline + a.lede) ?? 0) + 1)
    const repeats = [...seen.values()].filter((c) => c > 1).length
    if (repeats > 0) problems.push(`${repeats} newspaper articles repeated verbatim`)
    if (sim.editions.length) lines.push(`newspaper: ${sim.editions.length} editions kept, ${sim.editions.at(-1)!.articles.length} articles in the latest`)

    // Construction never runs forever.
    let stuck = 0
    for (const e of alive) for (const p of e.projects ?? []) if (p.status === 'in_progress' && end.turn - p.startTurn > 121.75 * 12) stuck++
    if (stuck) problems.push(`${stuck} construction projects running for over 12 years`)

    // Finance, society and companies must reconcile.
    let netMigration = 0
    let emigrants = 0
    let badAccounts = 0
    let badCohorts = 0
    let deepSlump = 0
    for (const e of alive) {
      const n = sim.nations[e.id]
      if (!n?.finance || !n.society || e.population.total <= 0) continue
      const acc = nationalAccounts(e, n)
      if (Math.abs(acc.consumption + acc.investment + acc.government + acc.exports - acc.imports - acc.gdp) > acc.gdp * 1e-6) badAccounts++
      netMigration += (n.demo.migrationRate / 1000) * e.population.total
      emigrants += n.society.emigrants
      if (e.population.total > 1e6 && Math.abs(n.society.cohorts.reduce((x, y) => x + y, 0) / e.population.total - 1) > 0.05) badCohorts++
      if (n.finance.realGrowthPct < -8) deepSlump++
      for (const [k, v] of [...Object.entries(n.finance), ...Object.entries(n.society), ...Object.entries(n.bonuses)]) if (typeof v === 'number' && !Number.isFinite(v)) problems.push(`${e.id} ${k} is ${v}`)
    }
    if (badAccounts) problems.push(`${badAccounts} countries whose national accounts do not add up`)
    if (badCohorts) problems.push(`${badCohorts} countries whose age groups do not add up to the population`)
    if (deepSlump > 15) problems.push(`${deepSlump} economies shrinking by more than 8% a year`)
    if (emigrants > 0 && Math.abs(netMigration) > emigrants * 0.05) problems.push(`world net migration is ${Math.round(netMigration).toLocaleString()}, not zero`)
    const firms = Object.values(sim.companies ?? {})
    const active = firms.filter((c) => c.status === 'active')
    const wrong = active.filter((c) => Math.abs(c.revenue - c.inputs - c.wages - c.interest - c.tax - c.profit) > 5).length
    if (wrong) problems.push(`${wrong} companies whose accounts do not add up`)
    if (active.length) lines.push(`companies: ${active.length} active, ${firms.filter((c) => c.status === 'bankrupt').length} recently bankrupt, ${active.filter((c) => c.profit < 0).length} losing money`)

    // Markets stay within sane bounds.
    for (const [g, m] of Object.entries(sim.markets)) if (m.price < 0.2 || m.price > 5) problems.push(`${g} price index ${m.price.toFixed(2)} out of range`)
    const crises = Object.values(sim.crises)
    if (crises.length) lines.push(`crises: ${crises.length} total, ${crises.filter((c) => c.status === 'active').length} active, ${crises.filter((c) => c.status === 'war').length} became wars`)
    const confs = Object.values(sim.conferences)
    if (confs.length) lines.push(`conferences: ${confs.length} (${confs.filter((c) => c.status === 'concluded').length} concluded)`)
    const techs = alive.reduce((a, e) => a + (sim.nations[e.id]?.tech.done.length ?? 0), 0)
    lines.push(`technologies researched worldwide: ${techs}`)
  }

  const wars = Object.values(end.wars)
  lines.push(`wars: ${wars.length} total, ${wars.filter((w) => w.active).length} active, ${wars.filter((w) => w.isCivilWar).length} civil`)
  lines.push(`countries alive: ${alive.length} of ${Object.keys(end.entities).length}`)
  return { lines, problems }
}
