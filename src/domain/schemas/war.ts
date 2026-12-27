import { z } from 'zod'

export const WarPhase = z.enum(['crisis', 'mobilisation', 'initial', 'air', 'ground', 'advance', 'supply', 'intervention', 'negotiation', 'peace'])
export type WarPhase = z.infer<typeof WarPhase>

export const War = z.object({
  id: z.string(),
  attackerIds: z.array(z.string()).min(1),
  defenderIds: z.array(z.string()).min(1),
  startTurn: z.number().int().min(0),
  endTurn: z.number().int().nullable(),
  warGoal: z.enum(['conquest', 'annexation', 'liberation', 'regime_change', 'independence']),
  contestedRegionIds: z.array(z.string()),
  warScore: z.number().min(-100).max(100),
  active: z.boolean(),
  /** Escalation scale: 1 diplomatic tension, 2 border incident, 3 skirmish,
   *  4 limited conflict, 5 regional war, 6 full-scale war, 7 international
   *  war. A formally declared war always starts at 4; it climbs as more
   *  countries are drawn in (see considerAllyDrawIn in war.ts). */
  level: z.number().int().min(1).max(7),
  isCivilWar: z.boolean(),
  /** The persistent StoryEvent tracking this war's long-form narrative. */
  storyEventId: z.string().nullable(),
  /** Tick of the last region that changed hands. */
  lastCaptureTurn: z.number().int().optional(),
  /** Where the war stands (modules/warPhases.ts) and how it got there. */
  phase: WarPhase.optional(),
  phaseLog: z.array(z.object({ phase: WarPhase, turn: z.number().int() })).optional(),
  /** Air control, -1 (defenders) to 1 (attackers). */
  air: z.number().optional(),
  /** Foreign help received during the war. */
  aid: z.array(z.object({ turn: z.number().int(), fromId: z.string(), toId: z.string(), usd: z.number(), what: z.string() })).optional(),
  lastInterventionTurn: z.number().int().optional(),
  lastTalksTurn: z.number().int().optional(),
  /** Ended, and a treaty has settled who keeps what. */
  settled: z.boolean().optional(),
  /** A ceasefire holds until this tick: no assaults, no offensives. */
  ceasefireUntil: z.number().int().nullable().optional(),
  /** A side's ongoing offensive: troops committed, until when, and the
   *  regions it is aiming for first. */
  offensive: z
    .object({
      byId: z.string(),
      sinceTurn: z.number().int(),
      untilTurn: z.number().int(),
      commitmentPct: z.number().min(0).max(100),
      objectiveRegionIds: z.array(z.string()),
    })
    .nullable()
    .optional(),
  /** The ground war (modules/front.ts): how far each assault on a region
   *  has got, losses and war weariness per country, and when each region
   *  last changed hands (ground held a long time is dug in). */
  front: z
    .object({
      /** Region id -> the assault on it: by whom, and how far (0-100). */
      progress: z.record(z.string(), z.object({ by: z.string(), pct: z.number() })),
      /** Country id -> losses since the war began. */
      losses: z.record(z.string(), z.object({ personnel: z.number(), tanks: z.number(), artillery: z.number(), aircraft: z.number() })),
      /** Country id -> war weariness, 0-100. */
      weariness: z.record(z.string(), z.number()),
      /** Region id -> tick it last changed hands in this war. */
      takenTurn: z.record(z.string(), z.number().int()),
      /** Country id -> military strength when it entered the war. */
      startStrength: z.record(z.string(), z.number()),
      /** Tick of the player's last ordered assault (one push a day). */
      lastOrderTurn: z.number().int().nullable(),
      /** Tick of the player's last air campaign (one a day). */
      lastAirTurn: z.number().int().nullable().optional(),
      /** The last few weeks of fighting, newest last, for reports. */
      log: z.array(z.object({ turn: z.number().int(), text: z.string() })),
    })
    .optional(),
})
export type War = z.infer<typeof War>
