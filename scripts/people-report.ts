/** People and politics after N years: npx tsx scripts/people-report.ts [years] [id...] */
import { createNewGame } from '../src/simulation/newGame'
import { advanceTurns } from '../src/simulation/engine/turnEngine'
import { ageOf, peopleOf } from '../src/simulation/sim/people'
const years = Number(process.argv[2] ?? 0)
const ids = process.argv.slice(3).length ? process.argv.slice(3) : ['USA', 'GBR', 'ISR', 'SAU', 'CHN', 'DEU']
let seed = 5
const rng = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32)
let s = createNewGame('DEU')
console.log('people at start:', Object.keys(s.sim!.people).length, 'save', (JSON.stringify(s).length / 1e6).toFixed(2), 'MB')
if (years) s = advanceTurns(s, Math.round(years * 121.75), rng)
for (const id of ids) {
  const e = s.entities[id]
  const pol = s.sim!.nations[id].politics
  console.log(`\n== ${e.name}: HoS ${e.government.headOfState}${e.government.headOfGovernment ? ' | HoG ' + e.government.headOfGovernment : ''} | approval ${pol.approval} | ruling ${e.government.rulingPartyId} coalition ${pol.coalition.join('+')} | terms ${pol.termsServed}`)
  console.log('   factors', JSON.stringify(pol.factors))
  for (const p of peopleOf(s, id)) console.log(`   ${p.title.padEnd(40)} ${p.name.padEnd(30)} age ${ageOf(p, s.turn)} comp ${p.competence} ${p.real ? 'real' : ''} ${p.status}`)
}
if (years) {
  const dead = Object.values(s.sim!.people).filter((p) => !p.alive && (p.role === 'head_of_state' || p.role === 'head_of_government'))
  console.log('\nleaders who died:', dead.map((p) => `${p.name} (${p.countryId}, ${ageOf(p, p.endTurn ?? s.turn)})`).join('; '))
  const lead = s.sim!.history.filter((h) => h.category === 'leadership' || h.category === 'election').slice(-25)
  console.log('\nrecent leadership/election history:')
  for (const h of lead) console.log('  ', h.turn, h.title)
  console.log('people now:', Object.keys(s.sim!.people).length, 'save', (JSON.stringify(s).length / 1e6).toFixed(2), 'MB')
}
