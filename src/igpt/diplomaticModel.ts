import weights from './diplomaticWeights.json'
import type { WorldIndex } from './context'
import { isSanctioning } from '@/simulation/modules/diplomacy'

export const DIPLOMATIC_MOVES = ['improve_relations', 'sign_trade', 'sanction', 'lift_sanction', 'form_alliance', 'send_aid'] as const
export type DiplomaticMove = typeof DIPLOMATIC_MOVES[number]
export interface DiplomaticContext {
  opinion: number
  allied: boolean
  trading: boolean
  sanctioned: boolean
  neighbor: boolean
  targetNeedsAid: boolean
  protectedTarget: boolean
  treasuryShare: number
  targetEconomyShare: number
}
export interface LinearModel {
  version: number
  weights: number[][]
  bias: number[]
}

export function features(c: DiplomaticContext): number[] {
  return [
    Math.max(-1, Math.min(1, c.opinion / 100)),
    Number(c.allied), Number(c.trading), Number(c.sanctioned),
    Number(c.neighbor), Number(c.targetNeedsAid), Number(c.protectedTarget),
    Math.max(0, Math.min(1, c.treasuryShare / 0.1)),
    Math.max(0, Math.min(1, c.targetEconomyShare)),
  ]
}

export function probabilities(model: LinearModel, x: number[]): number[] {
  const logits = model.weights.map((row, k) => row.reduce((sum, w, i) => sum + w * x[i], model.bias[k]))
  const max = Math.max(...logits)
  const exp = logits.map((v) => Math.exp(v - max))
  const total = exp.reduce((a, b) => a + b, 0)
  return exp.map((v) => v / total)
}

export function diplomaticContext(index: WorldIndex, actor: string, target: string): DiplomaticContext {
  const self = index.state.entities[actor]
  const other = index.state.entities[target]
  return {
    opinion: self.relations.find((r) => r.otherEntityId === target)?.opinion ?? 0,
    allied: index.allies.get(actor)?.has(target) ?? false,
    trading: index.tradePartners.get(actor)?.has(target) ?? false,
    sanctioned: isSanctioning(index.state, actor, target),
    neighbor: index.neighbors.get(actor)?.includes(target) ?? false,
    targetNeedsAid: (index.wars.get(target)?.length ?? 0) > 0,
    protectedTarget: index.doctrines.get(actor)?.protects?.includes(target) ?? false,
    treasuryShare: self.economy.treasuryUsd / Math.max(1, self.economy.gdpUsd),
    targetEconomyShare: other.economy.gdpUsd / Math.max(1, index.worldGdp),
  }
}

export function learnedDiplomaticAdjustment(index: WorldIndex, actor: string, target: string, move: string): number {
  const k = DIPLOMATIC_MOVES.indexOf(move as DiplomaticMove)
  if (k < 0 || !index.state.entities[target]) return 0
  const p = probabilities(weights as LinearModel, features(diplomaticContext(index, actor, target)))[k]
  // The trained preference is a small tie-breaker. Existing eligibility rules
  // still decide which actions are available.
  return (p - 1 / DIPLOMATIC_MOVES.length) * 0.12
}
