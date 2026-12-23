import { produce } from 'immer'
import type { StructuredPlan, WorldState } from '@/domain/schemas'
import { validateAndApplyPlan, type PlanResult } from './validators/actionValidator'
import { newsForAction, reactToAction } from './modules/reactions'

/** Executes one player order end to end, the same way everywhere (the
 *  worker, tests): validate and apply each step, record what it changed,
 *  put the action in the world news, let other governments react, and file
 *  it in the saved action history. Time does not advance here -- that is a
 *  separate END_TURN, so a refused or invalid order never costs a turn. */
export function executePlayerOrder(state: WorldState, plan: StructuredPlan, label?: string): PlanResult {
  const turn = state.turn
  const result = validateAndApplyPlan(state, plan, turn)
  const playerId = state.playerEntityId
  const next = produce(result.state, (draft) => {
    for (const step of result.executed) {
      if (step.actorId !== playerId) continue
      newsForAction(draft, step, turn)
      const reactions = reactToAction(draft, step, turn)
      if (reactions.length) step.reactions = reactions
    }
    // Every submitted decision -- carried out or refused -- goes into the
    // saved action history (capped so a century of play stays small).
    const history = (draft.actionHistory ??= [])
    history.push({
      turn,
      actorId: plan.steps[0]?.actor ?? draft.playerEntityId,
      label: label ?? plan.steps.map((s) => s.action).join(', '),
      actions: plan.steps.filter((_, i) => result.stepResults[i]?.ok).map((s) => s.action),
      targetIds: [...new Set(plan.steps.map((s) => s.target).filter((t): t is string => !!t))],
      ok: result.ok,
      message: result.message,
      steps: result.executed,
    })
    if (history.length > 300) history.splice(0, history.length - 300)
  })
  return { ...result, state: next }
}
