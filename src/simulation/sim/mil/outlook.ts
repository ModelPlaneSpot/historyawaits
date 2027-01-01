import type { WorldEntity, WorldState } from '@/domain/schemas'
import terrainData from '@/data/generated/terrain.json'
import { doctrineFor } from '@/igpt/doctrines'
import { forcesOf, militaryStrength } from '../../modules/military'
import { landDispute } from '../geopolitics'
import { clamp } from '../ids'
import { opinionOf } from '../negotiation'
import { rivalryOf } from '../order/blocs'
import { capitalPoint, km, neighboursOf } from '../ops/geo'
import { areAllied } from '../relations'
import { estimate } from '../intel'
import { stocksOf, type Stocks } from './logistics'

const TERRAIN = terrainData as unknown as Record<string, number>
/** What a war would look like to a general staff: nine questions, each
 *  answered from -1 (against us) to 1 (for us). Strength matters most, but
 *  ground, distance, supply, money and friends can outweigh it. */
export interface OutlookFactor { key: string; name: string; value: number; text: string; weight: number }
export interface Outlook { score: number; word: string; factors: OutlookFactor[]; worst: string[] }
const ratio = (a: number, b: number): number => clamp(Math.log2(Math.max(1, a) / Math.max(1, b)) / 2, -1, 1)
const x = (v: number): string => (v >= 1 ? `${v >= 10 ? Math.round(v) : v.toFixed(1)} times` : `${Math.round(v * 100)}% of`)

/** Strength that would come to a country's help if `against` attacked it. */
function friends(s: WorldState, id: string, against: string): { power: number; names: string[] } {
  let power = 0
  const names: string[] = []
  for (const o of Object.values(s.entities)) {
    if (o.id === id || o.id === against || !o.territoryRegionIds.length || areAllied(s, o.id, against)) continue
    const k = areAllied(s, o.id, id) ? 0.5 : doctrineFor(o).protects?.includes(id) ? 0.35 : 0
    if (!k) continue
    power += militaryStrength(o) * k
    names.push(o.name)
  }
  return { power, names }
}
/** `viewer`: who is asking. Figures about other countries are then only what
 *  its intelligence service believes, never the exact ones. */
export function warOutlook(s: WorldState, a: string, b: string, viewer: string | null = null): Outlook {
  const see = (id: string, key: string, v: number): number => (viewer ? estimate(s, viewer, id, key, v).value : v)
  const A = s.entities[a]
  const B = s.entities[b]
  const sa = see(a, 'strength', militaryStrength(A))
  const sb = see(b, 'strength', militaryStrength(B))
  const men = (e: WorldEntity) => see(e.id, 'active', e.military.personnelActive) + see(e.id, 'reserve', e.military.personnelReserve) * 0.5
  const quality = (e: WorldEntity) => (see(e.id, 'tech', e.military.techLevel) + see(e.id, 'training', forcesOf(e).training)) / 2
  const stocks = (id: string): Stocks => Object.fromEntries(Object.entries(stocksOf(s, id)).map(([k, v]) => [k, clamp(see(id, k, v), 0, 100)])) as unknown as Stocks
  const la = stocks(a)
  const lb = stocks(b)
  const border = neighboursOf(s, a).includes(b)
  const d = km(capitalPoint(s, a), capitalPoint(s, b))
  const sea = A.military.equipment.ships >= 15 || A.military.equipment.aircraft >= 200
  const ground = TERRAIN[b] ?? 1
  const debt = (e: WorldEntity) => e.economy.debtToGdpPct
  const help = friends(s, b, a)
  const ours = friends(s, a, b)
  const doc = doctrineFor(A)
  const claim = (doc.claims ?? []).includes(b)
  const dispute = landDispute(s, a, b)
  const heat = rivalryOf(s, a, b)?.heat ?? 0
  const f: OutlookFactor[] = [
    { key: 'strength', name: 'Relative strength', weight: 3, value: ratio(sa, sb * 1.5), text: `Our forces have ${x(sa / Math.max(1, sb))} the fighting power of theirs, and the defender has the advantage.` },
    { key: 'manpower', name: 'Manpower', weight: 1, value: ratio(men(A), men(B)), text: `With reserves we have ${x(men(A) / Math.max(1, men(B)))} their soldiers.` },
    { key: 'quality', name: 'Equipment quality', weight: 1.2, value: clamp((quality(A) - quality(B)) / 35, -1, 1), text: quality(A) >= quality(B) ? 'Our troops are at least as well equipped and trained.' : 'They are better equipped and trained.' },
    { key: 'logistics', name: 'Logistics', weight: 1.5, value: border ? clamp(0.6 - d / 4000 + (la.transport - 60) / 120, -1, 1) : sea ? clamp(-0.2 - d / 12000 + (la.transport - 60) / 120, -1, 0.3) : -1, text: border ? `The front would be up to ${Math.round(d / 10) * 10} km from our capital.` : sea ? 'There is no land border: everything would have to go by sea or air.' : 'There is no land border, and we have neither the ships nor the aircraft to get there.' },
    { key: 'terrain', name: 'Terrain', weight: 1, value: clamp(0.5 - (ground - 1) * 2.5, -1, 1), text: ground >= 1.25 ? 'Mountains favour the defender.' : ground > 1.05 ? 'Rough ground slows an attack.' : 'The ground is open.' },
    { key: 'supply', name: 'Supply capacity', weight: 1.2, value: clamp((Math.min(la.ammunition, la.fuel, la.spares) - 50) / 40 - Math.max(0, lb.ammunition - 70) / 100, -1, 1), text: `Our ammunition stands at ${Math.round(la.ammunition)}, fuel at ${Math.round(la.fuel)} and spare parts at ${Math.round(la.spares)} of 100.` },
    { key: 'economy', name: 'Economic sustainability', weight: 1.2, value: clamp(ratio(A.economy.gdpUsd, B.economy.gdpUsd) * 0.6 + (80 - debt(A)) / 160 + (A.economy.treasuryUsd > 0 ? 0.1 : -0.5), -1, 1), text: A.economy.treasuryUsd <= 0 ? 'The treasury is empty.' : `Our economy is ${x(A.economy.gdpUsd / Math.max(1, B.economy.gdpUsd))} theirs; our debt is ${Math.round(debt(A))}% of GDP.` },
    { key: 'support', name: 'International support', weight: 1.8, value: clamp(-help.power / Math.max(1, sa) + Math.min(0.4, (ours.power / Math.max(1, sb)) * 0.15) + 0.1, -1, 1), text: help.names.length ? `${help.names.slice(0, 3).join(', ')}${help.names.length > 3 ? ` and ${help.names.length - 3} more` : ''} could come to their help.` : 'Nobody is bound to help them.' },
    { key: 'politics', name: 'Political objectives', weight: 1, value: clamp((claim ? 0.9 : dispute.serious ? 0.5 : 0) + heat / 150 - 0.3 - Math.max(0, opinionOf(s, a, b)) / 60, -1, 1), text: claim ? `We claim land held by ${B.name}.` : dispute.serious ? dispute.text : heat > 40 ? 'The two are rivals, but there is no land to win.' : 'There is no aim worth a war.' },
  ]
  const sum = f.reduce((t, y) => t + y.weight, 0)
  const score = f.reduce((t, y) => t + y.value * y.weight, 0) / sum
  return { score, word: score > 0.4 ? 'Favourable' : score > 0.12 ? 'Rather favourable' : score > -0.12 ? 'Uncertain' : score > -0.4 ? 'Unfavourable' : 'Very unfavourable', factors: f, worst: f.filter((y) => y.value < -0.25).sort((p, q) => p.value * p.weight - q.value * q.weight).map((y) => y.text) }
}
