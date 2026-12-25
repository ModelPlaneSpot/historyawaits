import { describe, expect, it } from 'vitest'
import { createNewGame } from '@/simulation/newGame'
import { buildWorldIndex } from './context'
import { DIPLOMATIC_MOVES, features, probabilities, learnedDiplomaticAdjustment, type LinearModel } from './diplomaticModel'
import weights from './diplomaticWeights.json'

describe('trained diplomatic model', () => {
  it('contains finite learned weights and normalized predictions', () => {
    const model = weights as LinearModel
    expect(model.weights).toHaveLength(DIPLOMATIC_MOVES.length)
    expect(model.weights.every((r) => r.length === 9 && r.every(Number.isFinite))).toBe(true)
    expect(model.weights.some((r) => r.some((w) => w !== 0))).toBe(true)
    const p = probabilities(model, features({
      opinion: 60, allied: false, trading: false, sanctioned: false, neighbor: true,
      targetNeedsAid: false, protectedTarget: false, treasuryShare: 0.05, targetEconomyShare: 0.03,
    }))
    expect(p.reduce((a, b) => a + b, 0)).toBeCloseTo(1)
  })
  it('provides bounded adjustments only for supported decisions', () => {
    const state = createNewGame('USA')
    const index = buildWorldIndex(state, state.turn)
    expect(learnedDiplomaticAdjustment(index, 'USA', 'FRA', 'raise_taxes')).toBe(0)
    const value = learnedDiplomaticAdjustment(index, 'USA', 'FRA', 'sign_trade')
    expect(value).toBeGreaterThanOrEqual(-0.02)
    expect(value).toBeLessThanOrEqual(0.1)
  })
})
