/** What the formations, arms programmes and readiness of a world look like
 *  after some time. Usage: npx tsx scripts/military-report.ts [country] [years] */
import { createNewGame } from '../src/simulation/newGame'
import { advanceTurn } from '../src/simulation/engine/turnEngine'
import { ARMS, branchTable, capacityOf, formationsOf, holdingOf, kitText, menOf, postureOf, stocksOf, warOutlook } from '../src/simulation/sim/mil'

const id = process.argv[2] ?? 'USA'
const ticks = Math.round(Number(process.argv[3] ?? 2) * 121.75)
let s = createNewGame(id, 2027)
const e = () => s.entities[id]
const count = (l: string[]) => Object.entries(l.reduce<Record<string, number>>((a, x) => ({ ...a, [x]: (a[x] ?? 0) + 1 }), {})).map(([k, v]) => `${k} ${v}`).join(', ')
const total = () => (['tanks', 'aircraft', 'ships', 'artillery'] as const).map((k) => `${k} ${Object.values(s.entities).reduce((a, x) => a + x.military.equipment[k], 0)}`).join(', ')
console.log('world', total())
for (const f of formationsOf(s, id)) console.log(f.name, '|', f.commander, '|', menOf(e(), f), '|', kitText(holdingOf(s, f)), '|', s.regions[f.regionId]?.name)
for (const b of branchTable(e())) console.log(b.name.padEnd(30), b.people ?? b.units, '|', b.equipment, '|', Math.round(b.ready), '|', (b.budgetUsd / 1e9).toFixed(1))
for (const c of ['USA', 'CHN', 'RUS', 'DEU', 'POL', 'IND', 'EGY', 'NGA']) {
  const st = stocksOf(s, c)
  console.log(c, JSON.stringify(st), ['armour_factory', 'aircraft_factory', 'shipyard'].map((w) => { const k = capacityOf(s, c, w as never); return `${w} ${(k.usd / 1e6).toFixed(0)}M/mo workers ${k.workerFactor.toFixed(2)}` }).join(' '))
}
for (const [a, b] of [['CHN', 'TWN'], ['RUS', 'UKR'], ['IND', 'PAK'], ['USA', 'IRN'], ['EGY', 'ETH'], ['VEN', 'GUY'], ['RUS', 'KAZ']]) { const o = warOutlook(s, a, b); console.log(a, b, o.score.toFixed(2), o.word, o.factors.map((f) => `${f.key} ${f.value.toFixed(2)}`).join(' ')) }
console.log('posture', count(Object.keys(s.entities).map((x) => postureOf(s, x))))
const t0 = Date.now()
const news: string[] = []
for (let i = 0; i < ticks; i++) { s = advanceTurn(s); news.push(...s.news.filter((n) => n.turn === s.turn && n.category === 'military').map((n) => `${n.turn} ${n.headline}`)) }
console.log(`${ticks} turns in ${Date.now() - t0} ms`)
console.log('world', total())
console.log('posture', count(Object.keys(s.entities).map((x) => postureOf(s, x))))
const p = s.sim!.mil!.programmes
console.log('programmes', p.length, count(p.map((x) => x.status)), '|', count(p.map((x) => x.way)), '|', count(p.map((x) => x.stalled ?? 'running')), '|', count(p.map((x) => x.item)), '| pacts', s.sim!.mil!.pacts.length)
console.log(p.slice(0, 12).map((x) => `${x.ownerId} ${x.done}/${x.quantity} ${ARMS[x.item].many} ${x.way} ${x.partnerId ?? ''} ${(x.paidUsd / 1e9).toFixed(1)}bn`).join('\n'))
console.log('tasks', count(Object.values(s.sim!.mil!.formations).flat().map((f) => f.task)), '| supplied', Object.values(s.entities).filter((x) => x.military.supplied != null).map((x) => Math.round(x.military.supplied!)).sort((a, b) => a - b).filter((_, i) => i % 12 === 0).join(' '))
console.log('wars', Object.values(s.wars).filter((w) => w.active).map((w) => `${w.attackerIds}-${w.defenderIds}`).join(' '))
console.log('size', JSON.stringify(s.sim!.mil).length, 'of', JSON.stringify(s).length)
console.log([...new Set(news)].slice(-70).join('\n'))
