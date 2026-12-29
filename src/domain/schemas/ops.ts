import { z } from 'zod'

/**
 * Military operations (sim/ops): every deployment, zone and mission in the
 * world, kept in one list. What another system already keeps (wars, fleets,
 * occupied regions) is only referred to here (refId, regionIds), so nothing
 * is counted twice.
 */
export const OpKind = z.enum([
  // Follow a war, a fleet or an occupation kept elsewhere.
  'invasion', 'offensive', 'civil_war', 'fleet', 'occupation',
  // Ground.
  'border', 'staging', 'reinforcement', 'coalition',
  // Air.
  'air_campaign', 'air_patrol', 'recon', 'no_fly', 'air_deploy', 'air_defence',
  // Sea.
  'exclusion', 'sub_patrol',
  // International.
  'peacekeeping', 'observers', 'monitoring', 'withdrawal_watch', 'dmz', 'un_admin', 'corridor', 'advisory', 'training', 'joint',
  // Going home.
  'withdrawal',
])
export type OpKind = z.infer<typeof OpKind>
export const OpStatus = z.enum(['moving', 'active', 'suspended', 'returning', 'completed', 'failed'])
export type OpStatus = z.infer<typeof OpStatus>
export const LonLat = z.tuple([z.number(), z.number()])
export type LonLat = z.infer<typeof LonLat>

export const Operation = z.object({
  id: z.string(),
  kind: OpKind,
  /** A name of its own ("UNMISS", "KFOR"); otherwise it is described. */
  name: z.string().nullable(),
  /** The country in command. */
  ownerId: z.string(),
  /** The organization it belongs to (UN, NATO, EU, AU...). */
  org: z.string().nullable(),
  /** Other countries taking part. */
  partnerIds: z.array(z.string()),
  /** The country it takes place in, or is sent to. */
  hostId: z.string().nullable(),
  /** The country it is directed against. */
  foeId: z.string().nullable(),
  regionIds: z.array(z.string()),
  seaId: z.string().nullable(),
  /** The centre of its area. */
  at: LonLat,
  radiusKm: z.number(),
  personnel: z.number().int().min(0),
  aircraft: z.number().int().min(0),
  /** What it is for, and why it was started. */
  objective: z.string(),
  reason: z.string(),
  startTurn: z.number().int(),
  /** For missions older than the campaign. */
  since: z.string().optional(),
  /** The end of the mandate or the planned end. */
  untilTurn: z.number().int().nullable(),
  endTurn: z.number().int().nullable(),
  status: OpStatus,
  /** The way it travels: where from, by which points, and when. */
  move: z.object({ path: z.array(LonLat), depart: z.number().int(), arrive: z.number().int(), mode: z.enum(['land', 'sea', 'air']) }).nullable(),
  /** The war, fleet, UN resolution or event it follows. */
  refId: z.string().nullable(),
  /** Occupation: 0 troops only, 1 an administration, 2 with checkpoints. */
  stage: z.number().int().optional(),
  log: z.array(z.object({ turn: z.number().int(), text: z.string() })),
  outcome: z.string().nullable(),
})
export type Operation = z.infer<typeof Operation>

/** Something short that happened at a place and is seen on the map for a while. */
export const OpIncident = z.object({
  id: z.string(),
  kind: z.enum(['airstrike', 'airspace_violation', 'clash', 'naval_battle']),
  turn: z.number().int(),
  untilTurn: z.number().int(),
  regionId: z.string().nullable(),
  at: LonLat,
  byId: z.string(),
  onId: z.string().nullable(),
  text: z.string(),
  opId: z.string().nullable(),
})
export type OpIncident = z.infer<typeof OpIncident>

export const Operations = z.object({
  list: z.array(Operation),
  /** Finished operations, newest last. */
  archive: z.array(Operation),
  incidents: z.array(OpIncident),
  nextId: z.number().int(),
  /** What the world had when the campaign began (sim/ops/visibility.ts):
   *  shown on the map only once it stirs. Absent in older saves. */
  start: z.object({ turn: z.number().int(), ids: z.array(z.string()) }).optional(),
})
export type Operations = z.infer<typeof Operations>
