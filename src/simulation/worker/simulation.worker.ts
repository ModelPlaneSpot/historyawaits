/// <reference lib="webworker" />
import { produce } from 'immer'
import type { WorldState } from '@/domain/schemas'
import { migrateSave } from '../migrateSave'
import { createNewGame } from '../newGame'
import { advanceTurns } from '../engine/turnEngine'
import { daysToTicks, isGameOver, LEGACY_START_YEAR, setActiveCalendarStartYear } from '../gameDate'
import { toggleFollowStory } from '../modules/story'
import { executePlayerOrder } from '../playerOrders'
import type { WorkerRequest, WorkerResponse } from './protocol'
import { printEdition } from '../sim/newspaper'
import { chatOp, sayTo } from '../playerOrders'

let state: WorldState | null = null

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data
  try {
    switch (msg.type) {
      case 'NEW_GAME': {
        state = createNewGame(msg.playerEntityId, msg.calendarStartYear)
        post({ type: 'STATE', state, requestId: msg.requestId })
        break
      }
      case 'LOAD_STATE': {
        state = migrateSave(msg.state)
        setActiveCalendarStartYear(state.calendarStartYear ?? LEGACY_START_YEAR)
        post({ type: 'STATE', state, requestId: msg.requestId })
        break
      }
      case 'SUBMIT_ACTION': {
        if (!state) throw new Error('No active game')
        const result = executePlayerOrder(state, msg.plan, msg.label)
        state = result.state
        post({ type: 'ACTION_RESULT', ok: result.ok, message: result.message, executed: result.executed, dispatch: result.dispatch, state, requestId: msg.requestId })
        break
      }
      case 'END_TURN': {
        if (!state) throw new Error('No active game')
        if (isGameOver(state.turn)) throw new Error('The game has ended')
        const fromTurn = state.turn
        state = advanceTurns(state, daysToTicks(msg.days))
        state = produce(state, (draft) => {
          draft.turnsPlayed = (draft.turnsPlayed ?? 0) + 1
          printEdition(draft, fromTurn)
        })
        post({ type: 'STATE', state, requestId: msg.requestId })
        break
      }
      case 'TALK': {
        if (!state) throw new Error('No active game')
        state = sayTo(state, msg.countryId, msg.text)
        post({ type: 'STATE', state, requestId: msg.requestId })
        break
      }
      case 'CHAT': {
        if (!state) throw new Error('No active game')
        const r = chatOp(state, msg.chat)
        state = r.state
        post({ type: 'STATE', state, chatId: r.chatId, requestId: msg.requestId })
        break
      }
      case 'SET_IGPT_AUTOPILOT': {
        if (!state) throw new Error('No active game')
        state = produce(state, (draft) => {
          draft.igpt.autopilot = msg.enabled
        })
        post({ type: 'STATE', state, requestId: msg.requestId })
        break
      }
      case 'TOGGLE_FOLLOW_STORY': {
        if (!state) throw new Error('No active game')
        state = produce(state, (draft) => {
          toggleFollowStory(draft, msg.storyId)
        })
        post({ type: 'STATE', state, requestId: msg.requestId })
        break
      }
    }
  } catch (err) {
    post({ type: 'ERROR', message: err instanceof Error ? err.message : String(err), requestId: msg.requestId })
  }
}

function post(response: WorkerResponse) {
  ;(self as unknown as Worker).postMessage(response)
}
