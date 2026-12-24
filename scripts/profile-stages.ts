/** Times each turn-engine stage over N turns: npx tsx scripts/profile-stages.ts [turns] */
import { createNewGame } from '../src/simulation/newGame'
import { STAGES, advanceTurn } from '../src/simulation/engine/turnEngine'

const turns = Number(process.argv[2] ?? 60)
const timing = new Map<string, number>()
for (const st of STAGES) {
  const run = st.run
  st.run = (...args: Parameters<typeof run>) => {
    const t0 = performance.now()
    run(...args)
    timing.set(st.id, (timing.get(st.id) ?? 0) + performance.now() - t0)
  }
}
let s = createNewGame('USA')
let seed = 3
const rng = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32)
const t0 = performance.now()
for (let i = 0; i < turns; i++) s = advanceTurn(s, rng)
const total = performance.now() - t0
console.log(`${turns} turns: ${total.toFixed(0)} ms`)
for (const [k, v] of [...timing].sort((a, b) => b[1] - a[1])) console.log(`${k.padEnd(14)} ${v.toFixed(0).padStart(7)} ms`)
console.log(`outside stages ${(total - [...timing.values()].reduce((a, b) => a + b, 0)).toFixed(0)} ms`)
