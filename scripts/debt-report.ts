/**
 * Why public debt and growth move: splits the change in debt into the budget,
 * interest, growth and one-off costs, and growth into its named parts.
 * Usage: npx tsx scripts/debt-report.ts [years=5] [COUNTRY ...]
 */
import { createNewGame } from '../src/simulation/newGame'
import { advanceTurns } from '../src/simulation/engine/turnEngine'
import { budgetBalancePct, potentialGrowthPct } from '../src/simulation/modules/economy'
import { policyCostPctOfGdp } from '../src/simulation/modules/policies'

const years = Number(process.argv[2] ?? 5)
const ids = process.argv.slice(3).length ? process.argv.slice(3) : ['USA', 'DEU', 'DNK', 'ITA', 'JPN', 'FRA', 'KOR', 'IND']
let seed = 2027
const rng = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32)
let s = createNewGame(ids[0], 2027)
s.igpt.autopilot = true
const block = Math.max(1, Math.round(years / 5))
type Acc = Record<string, number>
const acc = new Map<string, Acc>()
const x = (v: number, d = 1, w = 6) => (Number.isFinite(v) ? v.toFixed(d) : '-').padStart(w)
for (const id of ids) acc.set(id, { d0: s.entities[id].economy.debtToGdpPct })
const months = Math.round(years * 12.175)
for (let m = 1; m <= months; m++) {
  const before = new Map(ids.map((id) => { const e = s.entities[id].economy; return [id, { net: (e.debtToGdpPct / 100) * e.gdpUsd - e.treasuryUsd, gdp: e.gdpUsd, debt: e.debtToGdpPct }] }))
  s = advanceTurns(s, 10, rng)
  for (const id of ids) {
    const e = s.entities[id], n = s.sim!.nations[id], a = acc.get(id)!, b = before.get(id)!
    const add = (k: string, v: number) => { a[k] = (a[k] ?? 0) + v }
    const ec = e.economy, bal = budgetBalancePct(e)
    const yr = 10 / 121.75
    const net = (ec.debtToGdpPct / 100) * ec.gdpUsd - ec.treasuryUsd
    add('n', 1)
    add('bal', bal)
    add('interest', (ec.debtToGdpPct * (e.debtInterestPct ?? 2)) / 100)
    add('mil', ec.militarySpendingPctOfGdp)
    add('tax', ec.taxRatePct)
    add('policy', policyCostPctOfGdp(e))
    add('prog', e.programSpendingPctGdp ?? 0)
    add('aging', n.bonuses.agingCost ?? 0)
    add('adj', (n.finance?.adj ?? []).reduce((p, v) => p + v, 0))
    add('oneoff', ((net - b.net) / ec.gdpUsd) * 100 + bal * yr)
    add('growth', ((ec.gdpUsd / b.gdp) - 1) * 100 / yr)
    add('g', ec.growthRatePct)
    add('potential', potentialGrowthPct(e))
    for (const [k, v] of Object.entries(n.bonuses)) if (k.endsWith('Growth')) add('+' + k, v)
  }
  if (m % Math.round(block * 12.175) === 0 || m === months) {
    console.log(`\nyear ${(m / 12.175).toFixed(0)}  debt start>end | average a year, % of GDP: balance = tax/10-1.5 - military - interest - policies - programs(of which aging, budget lines) | one-off costs in the block`)
    for (const id of ids) {
      const a = acc.get(id)!, q = (k: string) => (a[k] ?? 0) / a.n
      console.log(id, x(a.d0, 0, 4) + '>' + x(s.entities[id].economy.debtToGdpPct, 0, 3), 'bal', x(q('bal')), 'tax', x(q('tax'), 0, 3), 'mil', x(q('mil')), 'int', x(q('interest')), 'pol', x(q('policy')), 'prog', x(q('prog')), '(aging', x(q('aging')), 'lines', x(q('adj')) + ')', 'one-off', x(a.oneoff ?? 0), '| GDP growth', x(q('growth')), 'rate', x(q('g')), 'potential', x(q('potential')), Object.keys(a).filter((k) => k[0] === '+').map((k) => [k.slice(1, -6), q(k)] as const).filter(([, v]) => Math.abs(v) >= 0.1).map(([k, v]) => `${k} ${v.toFixed(1)}`).join(', '))
      acc.set(id, { d0: s.entities[id].economy.debtToGdpPct })
    }
  }
}
