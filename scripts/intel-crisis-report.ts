/** Intelligence and crises after N years: npx tsx scripts/intel-crisis-report.ts [years] [player] */
import { createNewGame } from '../src/simulation/newGame'
import { advanceTurns } from '../src/simulation/engine/turnEngine'
import { CRISIS_LABEL, ladderStage } from '../src/simulation/sim/crises'
const years = Number(process.argv[2] ?? 2)
const player = process.argv[3] ?? 'GBR'
let seed = 21
const rng = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32)
const t0 = Date.now()
const s = advanceTurns(createNewGame(player), Math.round(years * 121.75), rng)
console.log(`${years} years in ${((Date.now() - t0) / 1000).toFixed(0)} s`)
const sim = s.sim!
const p = sim.nations[player].intel
console.log(`${player} agency ${p.agency}, coverage:`, Object.entries(p.coverage).map(([t, c]) => `${t} ${c}`).join(', '))
console.log(`reports kept ${p.reports.length}; accurate ${p.reports.filter((r) => r.accurate).length}`)
for (const r of p.reports.slice(-5)) console.log(`  [${r.confidence}${r.accurate ? '' : ', WRONG'}] ${r.text}`)
const cov = Object.entries(sim.nations).filter(([, n]) => n.intel.agency).length
console.log('countries with agencies', cov, '| ops running', Object.values(sim.nations).reduce((a, n) => a + n.intel.ops.length, 0))
const kinds: Record<string, number> = {}
for (const c of Object.values(sim.crises)) kinds[c.kind] = (kinds[c.kind] ?? 0) + 1
console.log('crises', Object.keys(sim.crises).length, JSON.stringify(kinds))
for (const c of Object.values(sim.crises)) console.log(`  ${c.title} [${CRISIS_LABEL[c.kind]}] ${c.status} esc ${Math.round(c.escalation)} peak ${Math.round(c.peakEscalation)} (${ladderStage(c.peakEscalation)}) ${c.outcome ?? ''} | stances ${Object.values(c.stances).filter((x) => x !== 'neutral').length}`)
const intelNews = s.news.filter((x) => /Accuses|Exposes Foreign Spy|Cyber Attack Hits/.test(x.headline))
console.log('intel news kept', intelNews.length, intelNews.slice(-4).map((x) => x.headline).join(' | '))
const cg = Object.entries(sim.nations).filter(([, n]) => (n.bonuses.crisisGrowth ?? 0) < 0).map(([id, n]) => `${id} ${n.bonuses.crisisGrowth}`)
console.log('crisisGrowth now:', cg.join(', ') || 'none')
const wars = Object.values(s.wars)
console.log('wars: active', wars.filter((w) => w.active).length, 'total', wars.length)
console.log('save KB:', Math.round(JSON.stringify(s).length / 1024), 'intel KB:', Math.round(JSON.stringify(Object.values(sim.nations).map((n) => n.intel)).length / 1024), 'crises KB:', Math.round(JSON.stringify(sim.crises).length / 1024))
