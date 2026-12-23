import { produce } from 'immer'
import type { WorldState } from '@/domain/schemas'
import { advanceEconomy, applySanctionsAndTrade } from '../modules/economy'
import { advanceMilitary } from '../modules/military'
import { advanceDiplomacy } from '../modules/diplomacy'
import { advanceGovernment } from '../modules/government'
import { applyRevokeEmergency } from '../modules/nationalActions'
import { pushNews } from '../modules/news'
import { advanceProjects } from '../modules/projects'
import { advanceWars } from '../modules/war'
import { runIgpt } from '@/igpt/igpt'
import { considerCivilWar } from '../modules/civilWar'
import { generateWorldEvents, forceWorldEvent } from '../modules/worldEvents'
import { finalTick } from '../gameDate'

/** Advance the world by exactly one tick (3 in-game days). Pure function: takes a
 *  state, returns a new state, never mutates its input (callers -- the save
 *  system, undo/redo, the worker message boundary -- all depend on that).
 *
 *  Every turn is a WORLD turn, not just a player turn: after the player's own
 *  command has already been applied (by the validator, before advanceTurn is
 *  called), this function is what makes the rest of the world move on its
 *  own -- every other country's economy, military, government, and
 *  diplomacy advance, AI countries make their own decisions, wars and civil
 *  wars progress and can start or end, and emergent world events fire,
 *  independent of anything the player did this turn. */
export function advanceTurn(state: WorldState, rng: () => number = Math.random): WorldState {
  return produce(state, (draft) => {
    const nextTurn = draft.turn + 1
    const atWarIds = new Set(
      Object.values(draft.wars)
        .filter((w) => w.active)
        .flatMap((w) => [...w.attackerIds, ...w.defenderIds]),
    )

    applySanctionsAndTrade(draft)
    for (const entity of Object.values(draft.entities)) {
      // A country with no territory left (a defeated rebel state, an annexed
      // nation) has nothing to govern; keep it for history, skip simulating.
      if (entity.territoryRegionIds.length === 0 && !entity.isPlayerControlled) continue
      advanceEconomy(entity)
      advanceMilitary(entity, atWarIds.has(entity.id), nextTurn)
      advanceDiplomacy(draft, entity)
      advanceGovernment(draft, entity, nextTurn, rng)
      considerCivilWar(draft, entity, nextTurn, rng)
      advanceProjects(draft, entity, nextTurn)
      if (entity.emergency?.untilTurn != null && entity.emergency.untilTurn <= nextTurn) {
        const kind = entity.emergency.kind
        applyRevokeEmergency(draft, entity)
        pushNews(draft, nextTurn, `${entity.name} Ends ${kind === 'martial_law' ? 'Martial Law' : 'State of Emergency'}`, `The ${kind === 'martial_law' ? 'period of martial law' : 'state of emergency'} declared by the government of ${entity.name} has expired and normal rule has resumed.`, [entity.id], { category: 'politics', importance: 'minor' })
      }
    }

    advanceWars(draft, nextTurn, rng)
    // IGPT: every AI country (and the player's, on autopilot) decides.
    runIgpt(draft, nextTurn, rng)
    generateWorldEvents(draft, nextTurn, rng)

    // Every tick is an event round -- guarantee at least one event.
    if (!draft.news.some((n) => n.turn === nextTurn)) forceWorldEvent(draft, nextTurn, rng)

    draft.turn = nextTurn
  })
}

/** Advances `count` ticks (a multi-day player turn), stopping at the end of
 *  the campaign (100 years after its start; see gameDate.ts). Every AI country acts on every tick, after
 *  the player's commands for the turn have already been applied. */
export function advanceTurns(state: WorldState, count: number, rng: () => number = Math.random): WorldState {
  let next = state
  for (let i = 0; i < count && next.turn < finalTick(); i++) next = advanceTurn(next, rng)
  return next
}
