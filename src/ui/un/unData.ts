import type { UnResolution, WorldState } from '@/domain/schemas'
import { councilOf, permanent, votersOf } from '@/simulation/sim/order'

/** Drafts still waiting for their vote, newest first. */
export const unDrafts = (state: WorldState): UnResolution[] => [...(state.sim?.order?.un.resolutions ?? [])].reverse().filter((x) => x.passed === null)
/** Drafts on which the player has a vote and has not decided yet. */
export const unAwaiting = (state: WorldState): UnResolution[] => unDrafts(state).filter((x) => !x.pledges[state.playerEntityId] && votersOf(state, x).includes(state.playerEntityId))
export const unSeat = (state: WorldState, id = state.playerEntityId): string => (permanent(state).includes(id) ? 'Permanent, with veto' : councilOf(state).includes(id) ? 'Elected this year' : 'General Assembly only')
