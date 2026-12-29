import { syncOps } from './sim/ops'
import { produce } from 'immer'
import type { StructuredPlan, WorldState } from '@/domain/schemas'
import { validateAndApplyPlan, type PlanResult } from './validators/actionValidator'
import { headlineForAction, reactToAction } from './modules/reactions'
import { buildDispatch, dispatchText, type Dispatch } from './modules/dispatch'
import { pushNews } from './modules/news'
import { answerTerms, archiveChat, deleteChat, inviteToChat, openChat, privateChat, propose, readChat, removeFromChat, renameChat, sayInChat, type ActionInput } from './sim/chat'
import { talk } from './sim/talks'
import { withSim } from './validators/simActions'

/** The player says something to another government in the diplomacy window.
 *  Whatever is agreed is carried out at once; time does not pass. */
export function sayTo(state: WorldState, countryId: string, text: string): WorldState {
  return withSim(state, (d) => {
    if (text.trim()) talk(d, countryId, text, d.turn)
    else if (d.sim!.talks?.[countryId]) d.sim!.talks[countryId].unread = false
  })
}

/** Everything the player can do in International Chat (sim/chat). */
export type ChatOp =
  | { op: 'open'; ids: string[]; title?: string }
  | { op: 'say'; chatId: string; text: string }
  /** The first message to a government: its conversation is created with it. */
  | { op: 'write'; countryId: string; text: string }
  | { op: 'propose'; chatId: string; input: ActionInput }
  | { op: 'answer'; chatId: string; proposalId: string; countryId: string; accept: boolean }
  | { op: 'invite'; chatId: string; ids: string[] }
  | { op: 'remove'; chatId: string; id: string }
  | { op: 'rename'; chatId: string; title: string }
  | { op: 'archive'; chatId: string; archived: boolean }
  | { op: 'delete'; chatId: string }
  | { op: 'read'; chatId: string }

/** Carries out one chat operation; `chatId` is the conversation it opened
 *  or worked on. Time does not pass. */
export function chatOp(state: WorldState, o: ChatOp): { state: WorldState; chatId: string | null } {
  let chatId: string | null = 'chatId' in o ? o.chatId : null
  const next = withSim(state, (d) => {
    const turn = d.turn
    switch (o.op) {
      case 'open': chatId = openChat(d, o.ids, turn, { title: o.title })?.id ?? null; break
      case 'write': { const c = privateChat(d, o.countryId, turn); if (c) { chatId = c.id; sayInChat(d, c.id, o.text, turn) } break }
      case 'say': sayInChat(d, o.chatId, o.text, turn); break
      case 'propose': propose(d, o.chatId, o.input, turn); break
      case 'answer': answerTerms(d, o.chatId, o.proposalId, o.countryId, o.accept, turn); break
      case 'invite': inviteToChat(d, o.chatId, o.ids, turn); break
      case 'remove': removeFromChat(d, o.chatId, o.id, turn); break
      case 'rename': renameChat(d, o.chatId, o.title); break
      case 'archive': archiveChat(d, o.chatId, o.archived); break
      case 'delete': deleteChat(d, o.chatId); chatId = null; break
      case 'read': readChat(d, o.chatId); break
    }
  })
  return { state: next, chatId }
}

/** Executes one player order end to end, the same way everywhere (the
 *  worker, tests): validate and apply each step, record what it changed,
 *  put the action in the world news, let other governments react, and file
 *  it in the saved action history. Time does not advance here -- that is a
 *  separate END_TURN, so a refused or invalid order never costs a turn. */
export function executePlayerOrder(state: WorldState, plan: StructuredPlan, label?: string): PlanResult & { dispatch: Dispatch } {
  const turn = state.turn
  const result = validateAndApplyPlan(state, plan, turn)
  const playerId = state.playerEntityId
  let dispatch: Dispatch | null = null
  const next = produce(result.state, (draft) => {
    const newsBefore = draft.news.length
    const mine = result.executed.filter((step) => step.actorId === playerId)
    for (const step of mine) {
      const reactions = reactToAction(draft, step, turn)
      if (reactions.length) step.reactions = reactions
    }
    // One article per order, written from what actually happened, placed
    // ahead of the reactions it provoked.
    const head = mine.map((step) => headlineForAction(draft, step)).find(Boolean) ?? null
    // An operation has already told its own story: one article, not two.
    const own = draft.news.findIndex((n, i) => i >= state.news.length && n.opId && n.turn === turn)
    const story = own >= 0 && head && mine.every((x) => /^(?:end_)?operation|^peacekeepers/.test(x.params.note ?? '')) ? draft.news[own] : null
    if (head && story) head.headline = story.headline
    dispatch = buildDispatch(draft, result.executed, head?.headline ?? null, turn)
    const main = mine.find((step) => step.status === 'executed')
    if (head && main) {
      pushNews(draft, turn, dispatch.headline, dispatchText(dispatch), [main.actorId, ...(main.targetId && draft.entities[main.targetId] ? [main.targetId] : [])], {
        category: head.category,
        importance: head.importance,
        locationEntityId: main.targetId && draft.entities[main.targetId] && main.action !== 'start_project' ? main.targetId : main.actorId,
      })
      const article = draft.news.pop()!
      if (story) { article.opId = story.opId; draft.news.splice(own, 1, article) } else draft.news.splice(newsBefore, 0, article)
    }
    // Wars, annexations and peace are already in the news (from the war and
    // territory modules): give that article the full dispatch as its body.
    else if (main && ['declare_war', 'annex', 'propose_peace', 'join_organization', 'leave_organization', 'found_organization', 'organize_conference', 'crisis_response'].includes(main.action)) {
      for (let i = newsBefore - 1; i >= 0 && draft.news[i].turn === turn; i--) {
        const n = draft.news[i]
        if (n.entityIds.includes(main.actorId)) {
          n.body = dispatchText(dispatch)
          break
        }
      }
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
      dispatch: dispatch ?? undefined,
    })
    if (history.length > 300) history.splice(0, history.length - 300)
    // Wars, occupations and fleets this order changed are on the map at once.
    if (mine.some((x) => x.status === 'executed') && draft.sim) syncOps(draft, turn)
  })
  return { ...result, state: next, dispatch: dispatch! }
}
