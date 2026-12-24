import type { StructuredAction, WorldState } from '@/domain/schemas'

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
    default:
      return 0
  }
}
