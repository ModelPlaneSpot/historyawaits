import type { ChatOp } from '../playerOrders'
import type { WorldState, StructuredPlan, ExecutedAction } from '@/domain/schemas'

export type WorkerRequest =
  | { type: 'NEW_GAME'; playerEntityId: string; calendarStartYear: number; requestId: string }
  | { type: 'LOAD_STATE'; state: WorldState; requestId: string }
  | { type: 'SUBMIT_ACTION'; plan: StructuredPlan; label?: string; requestId: string }
  /** Advances the world by `days` (rounded to whole 3-day ticks). */
  | { type: 'END_TURN'; days: number; requestId: string }
  | { type: 'TOGGLE_FOLLOW_STORY'; storyId: string; requestId: string }
  /** Something said to another government (empty: the player read its messages). */
  | { type: 'TALK'; countryId: string; text: string; requestId: string }
  /** Something done in International Chat. */
  | { type: 'CHAT'; chat: ChatOp; requestId: string }
  | { type: 'SET_IGPT_AUTOPILOT'; enabled: boolean; requestId: string }

export type WorkerResponse =
  | { type: 'STATE'; state: WorldState; requestId: string; chatId?: string | null }
  | { type: 'ACTION_RESULT'; ok: boolean; message: string; executed: ExecutedAction[]; dispatch: { headline: string; dateline: string; paragraphs: string[] } | null; state: WorldState | null; requestId: string }
  | { type: 'ERROR'; message: string; requestId: string }
