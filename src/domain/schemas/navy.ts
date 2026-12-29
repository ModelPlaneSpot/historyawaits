import { z } from 'zod'

/** What a fleet is doing where it is. */
export const FleetMission = z.enum(['home', 'patrol', 'deterrence', 'escort', 'blockade', 'exercise'])
export type FleetMission = z.infer<typeof FleetMission>

export const Fleet = z.object({
  id: z.string(),
  ownerId: z.string(),
  name: z.string(),
  /** Warships under its command. */
  ships: z.number().int().min(0),
  /** Its home waters (a sea id, sim/navy/seas.ts). */
  homeSeaId: z.string(),
  /** Where it is, or where it last was while it sails. */
  seaId: z.string(),
  mission: FleetMission,
  /** The country it presses, protects or blockades. */
  targetId: z.string().nullable(),
  /** On its way: the seas it still passes, the last one its goal, and when
   *  each is reached. */
  route: z.array(z.object({ seaId: z.string(), turn: z.number().int() })),
  /** When it left the last sea. */
  departedTurn: z.number().int().nullable(),
  /** When it reached the sea it is in. */
  sinceTurn: z.number().int(),
  /** A permanent station abroad (a base), not a deployment. */
  based: z.boolean(),
  /** The port it is based at abroad. */
  base: z.string().optional(),
})
export type Fleet = z.infer<typeof Fleet>

export const NavalClash = z.object({ turn: z.number().int(), seaId: z.string(), aId: z.string(), bId: z.string(), lostA: z.number().int(), lostB: z.number().int() })
export type NavalClash = z.infer<typeof NavalClash>

export const Navy = z.object({
  fleets: z.array(Fleet),
  nextId: z.number().int(),
  clashes: z.array(NavalClash),
})
export type Navy = z.infer<typeof Navy>
