import type { StructuredAction, WorldState } from '@/domain/schemas'
import { BUDGET_LINES, TAX_TYPES } from '@/domain/schemas'
import { TAX_ANGER, pointsAtRate, taxPoints } from '../sim/taxes'
import { civicOf } from '../sim/civicOrders'
import { budgetLinePct } from '../sim/finance'

const clampMood = (v: number) => Math.max(-8, Math.min(5, v))

/**
 * How the public reacts to a government decision, in approval points that
 * fade over a few months (NationPolitics.decisionMood). Only the direction
 * and size of the decision count -- what was actually executed, read
 * against the state before it.
 */
export function decisionMood(before: WorldState, actorId: string, a: StructuredAction): number {
  const e = before.entities[actorId]
  if (!e) return 0
  switch (a.action) {
    case 'set_tax_rate': {
      const d = (a.percent ?? e.economy.taxRatePct) - e.economy.taxRatePct
      return d > 0 ? -Math.min(8, d * 0.8) : Math.min(5, -d * 0.5)
    }
    case 'declare_war':
      // A short rally round the flag, unless the war is against a friend.
      return 3
    case 'propose_peace':
      return 2
    case 'mobilize':
      return -1
    case 'martial_law':
      return -6
    case 'declare_emergency':
      return -2
    case 'revoke_emergency':
      return 2
    case 'reform_program':
      return 1.5
    case 'nationalize':
      return (e.parties.find((p) => p.ruling)?.ideology.economicLeft ?? 0) > 0 ? 1 : -1
    case 'privatize':
      return -1.5
    case 'call_election':
      return 1
    case 'set_tariff':
      return (a.percent ?? 0) > 30 ? -1 : 0
    case 'impose_embargo':
      return -0.5
    case 'dismiss_minister':
      return 0.5
    case 'constitutional_reform':
      return -6
    case 'set_budget_line': {
      const n = before.sim?.nations[actorId]
      const line = BUDGET_LINES.find((l) => l === a.note)
      if (!n?.finance || !line) return 0
      const d = Math.max(-4, Math.min(4, (a.percent ?? 0) - budgetLinePct(e, n, line)))
      // Voters notice cuts more than increases, and care little for aid.
      return line === 'aid' ? -d * 0.5 : d > 0 ? d * 0.8 : d * 1.6
    }
    case 'civic_order': {
      const c = civicOf(a)
      return c?.order.mood ? clampMood(c.order.mood(c.p, before, actorId)) : 0
    }
    case 'set_tax_type': {
      const n = before.sim?.nations[actorId]
      const t = TAX_TYPES.find((x) => x === a.note)
      if (!n?.finance?.taxMix || !t || a.percent == null) return 0
      const d = pointsAtRate(n, t, a.percent) - taxPoints(e, n, t)
      return clampMood(-d * TAX_ANGER[t] * (d > 0 ? 1 : 0.6))
    }
    case 'set_retirement_age':
      return -Math.max(-4, Math.min(8, ((a.quantity ?? 0) - (before.sim?.nations[actorId]?.society?.retirementAge ?? a.quantity ?? 0)) * 2.5))
    case 'nationalize_company':
      return (e.parties.find((p) => p.ruling)?.ideology.economicLeft ?? 0) > 0 ? 0.5 : -0.5
    case 'privatize_company':
      return -0.7
    case 'bail_out_company':
      return -0.5
    default:
      return 0
  }
}
