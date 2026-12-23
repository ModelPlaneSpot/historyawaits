import { z } from 'zod'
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
export const ActionRecord = z.object({
  turn: z.number().int().min(0),
  actorId: z.string(),
  label: z.string(),
  actions: z.array(z.string()),
  targetIds: z.array(z.string()),
  ok: z.boolean(),
  message: z.string(),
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
})
export type WorldState = z.infer<typeof WorldState>
