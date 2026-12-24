import { z } from 'zod'
import { SimState } from './sim'
import { WorldEntity } from './entity'
import { Region } from './region'
import { Organization } from './organization'
import { War } from './war'
import { Treaty } from './diplomacy'
import { NewsEvent } from './news'
import { StoryEvent } from './story'
import { IgptState, Sanction } from './igpt'

export const SAVE_FORMAT_VERSION = 1

/** One decision the player submitted (chat, action library or IGPT), kept
 *  so it can be reviewed later and so one-shot actions aren't repeated the
 *  same day. Optional: older saves simply start with an empty history. */
/** One measured change caused by an executed step (before/after read from
 *  the world state on either side of it). */
export const StatChange = z.object({
  entityId: z.string(),
  stat: z.string(),
  label: z.string(),
  group: z.enum(['economy', 'military', 'political', 'diplomatic']),
  unit: z.enum(['usd', 'pct', 'pct_gdp', 'count', 'score']),
  before: z.number(),
  after: z.number(),
})
export type StatChange = z.infer<typeof StatChange>

/** The structured record of one action step: what was asked, by whom, of
 *  whom, whether the simulation carried it out, and what it changed. */
/** Another government's response to an action, already applied to the world. */
export const Reaction = z.object({ entityId: z.string(), text: z.string() })
export type Reaction = z.infer<typeof Reaction>

export const ExecutedAction = z.object({
  id: z.string(),
  action: z.string(),
  category: z.enum(['military', 'diplomacy', 'economy', 'government', 'territory', 'meta']),
  actorId: z.string(),
  targetId: z.string().nullable(),
  params: z.object({
    quantity: z.number().nullable(),
    unit: z.string().nullable(),
    percent: z.number().nullable(),
    treatyType: z.string().nullable(),
    note: z.string().nullable(),
  }),
  status: z.enum(['executed', 'refused', 'invalid', 'unsupported']),
  message: z.string(),
  costUsd: z.number(),
  changes: z.array(StatChange),
  /** Non-numeric outcomes: a war begun, sanctions in force, a treaty signed... */
  facts: z.array(z.string()).optional(),
  reactions: z.array(Reaction).optional(),
})
export type ExecutedAction = z.infer<typeof ExecutedAction>

/** The news-style write-up of an order (see simulation/modules/dispatch.ts). */
export const DispatchRecord = z.object({ headline: z.string(), dateline: z.string(), paragraphs: z.array(z.string()) })

export const ActionRecord = z.object({
  turn: z.number().int().min(0),
  actorId: z.string(),
  label: z.string(),
  actions: z.array(z.string()),
  targetIds: z.array(z.string()),
  ok: z.boolean(),
  message: z.string(),
  /** Per-step records (absent in history written before they existed). */
  steps: z.array(ExecutedAction).optional(),
  dispatch: DispatchRecord.optional(),
})
export type ActionRecord = z.infer<typeof ActionRecord>

export const WorldState = z.object({
  saveVersion: z.literal(SAVE_FORMAT_VERSION),
  turn: z.number().int().min(0),
  playerEntityId: z.string(),
  /** January 1 of this year is turn 0; the campaign runs 100 years from it.
   *  Fixed for the life of the campaign. Absent in saves from before the
   *  rolling calendar, which began in 2026. */
  calendarStartYear: z.number().int().optional(),
  entities: z.record(z.string(), WorldEntity),
  regions: z.record(z.string(), Region),
  organizations: z.record(z.string(), Organization),
  wars: z.record(z.string(), War),
  treaties: z.record(z.string(), Treaty),
  news: z.array(NewsEvent),
  storyEvents: z.record(z.string(), StoryEvent),
  sanctions: z.record(z.string(), Sanction),
  igpt: IgptState,
  actionHistory: z.array(ActionRecord).optional(),
  /** Player turns taken (End Turn, or time passing after an order). */
  turnsPlayed: z.number().int().min(0).optional(),
  /** The living-world layer (markets, history, people, research...). Absent
   *  in saves from before it; ensureSim() builds it from the country data. */
  sim: SimState.optional(),
})
export type WorldState = z.infer<typeof WorldState>
