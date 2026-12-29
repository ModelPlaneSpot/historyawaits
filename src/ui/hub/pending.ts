import type { WorldState } from '@/domain/schemas'
import type { HubTab } from '@/state/gameStore'
import { awaits } from '@/simulation/sim/events'
import { openAid, openProtests, unmourned } from '@/simulation/sim/life'
import { openInvites, openMediations } from '@/simulation/sim/affairs'
import { openUltimatums, talksOpen } from '@/simulation/sim/order'

export interface Pending { tab: HubTab; label: string; n: number }
/** Pages with decisions waiting for the player, the most urgent first. */
export function openDecisions(state: WorldState): Pending[] {
  const me = state.playerEntityId
  const life = state.sim?.life
  const l: Pending[] = [
    { tab: 'order', label: 'Ultimatums', n: openUltimatums(state).filter((x) => x.toId === me).length },
    { tab: 'events', label: 'World events', n: (state.sim?.events ?? []).filter((e) => awaits(e, me)).length },
    { tab: 'politics', label: 'Coalition talks', n: talksOpen(state) ? 1 : 0 },
    { tab: 'forces', label: 'Arms tenders', n: (state.sim?.order?.tenders ?? []).filter((x) => x.buyerId === me && !x.winnerId && !x.why).length },
    { tab: 'diplolife', label: 'Visits, aid and protests', n: (life?.visits ?? []).filter((v) => v.status === 'asked').length + openAid(state).length + openProtests(state).length },
    { tab: 'affairs', label: 'Invitations and mediation', n: openInvites(state).length + openMediations(state).length },
    { tab: 'nationlife', label: 'National mourning', n: unmourned(state, me).length ? 1 : 0 },
  ]
  return l.filter((x) => x.n > 0)
}
