/** Organizations and conferences after N years: npx tsx scripts/diplomacy-report.ts [years] */
import { createNewGame } from '../src/simulation/newGame'
import { advanceTurns } from '../src/simulation/engine/turnEngine'
const years = Number(process.argv[2] ?? 2)
let seed = 21
const rng = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32)
const start = createNewGame('DEU')
const before = Object.fromEntries(Object.values(start.sim!.orgs).map((o) => [o.id, o.memberIds.length]))
const t0 = Date.now()
const s = advanceTurns(start, Math.round(years * 121.75), rng)
console.log(`${years} years in ${((Date.now() - t0) / 1000).toFixed(0)} s`)
for (const o of Object.values(s.sim!.orgs)) console.log(`${o.abbrev.padEnd(12)} ${String(before[o.id] ?? 0).padStart(3)} -> ${String(o.memberIds.length).padStart(3)} members, chair ${o.chairId}, ${o.active ? 'active' : 'inactive'}`)
const g = Object.entries(s.sim!.nations).map(([id, n]) => [id, n.bonuses.orgGrowth ?? 0] as const).sort((a, b) => b[1] - a[1])
console.log('orgGrowth top:', g.slice(0, 6).map(([id, v]) => `${id} ${v}`).join(', '), '| zero:', g.filter(([, v]) => v === 0).length)
for (const c of Object.values(s.sim!.conferences)) console.log(`CONF ${c.title} [${c.kind}] ${c.status}: ${c.participantIds.length} came, ${c.declinedIds.length} declined; ${c.resolutions.map((r) => `${r.effect} ${r.passed ? 'yes' : 'no'}`).join(', ')}`)
const news = s.news.filter((x) => /Joins the|Leaves the|Rejects .* Application|Founded|Convenes|Ends in Agreement|Ends Without|Cuts Oil|Restores Oil|Collapses/.test(x.headline))
console.log('org/conference news kept:', news.length)
for (const x of news.slice(-12)) console.log('  ', x.headline, '|', x.body.slice(0, 220))
console.log('history conference/organization records:', s.sim!.history.filter((h) => h.category === 'conference' || h.category === 'organization').length)
console.log('save KB:', Math.round(JSON.stringify(s).length / 1024), 'orgs+conf KB:', Math.round(JSON.stringify({ o: s.sim!.orgs, c: s.sim!.conferences }).length / 1024))
const wars = Object.values(s.wars)
console.log('wars: active', wars.filter((w) => w.active).length, 'total', wars.length, wars.filter((w) => w.active).map((w) => `${w.attackerIds[0]}-${w.defenderIds[0]} since ${w.startTurn}`).join(', '))
