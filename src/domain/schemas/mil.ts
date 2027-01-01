import { z } from 'zod'
import { LonLat } from './ops'

/**
 * Formations, arms programmes and arms agreements (sim/mil). How many
 * soldiers, tanks, aircraft and ships a country has is kept in one place
 * only, its `military` record: a formation holds a share of it, and what it
 * is equipped with is worked out from there.
 */
export const LandBranch = z.enum(['infantry', 'mechanized', 'armoured', 'artillery', 'air_defence', 'engineers', 'special'])
export type LandBranch = z.infer<typeof LandBranch>
export const AirType = z.enum(['fighter', 'multirole', 'bomber', 'transport', 'awacs', 'recon'])
export type AirType = z.infer<typeof AirType>
export const ShipType = z.enum(['carrier', 'destroyer', 'frigate', 'corvette', 'submarine', 'amphibious', 'support'])
export type ShipType = z.infer<typeof ShipType>

export const FormationKind = z.enum(['brigade', 'division', 'corps', 'army', 'air_wing'])
export type FormationKind = z.infer<typeof FormationKind>
export const Formation = z.object({
  id: z.string(),
  ownerId: z.string(),
  name: z.string(),
  kind: FormationKind,
  /** A land branch, or the aircraft of a wing. Headquarters: 'staff'. */
  branch: z.string(),
  commander: z.string(),
  /** Share of the country's soldiers on active duty; for a wing, of its
   *  aircraft. Headquarters have none of their own. */
  share: z.number().min(0).max(1),
  /** The corps or army it belongs to. */
  parentId: z.string().nullable(),
  /** Where it stands, or where it is going. */
  regionId: z.string(),
  homeRegionId: z.string(),
  task: z.enum(['garrison', 'border', 'front', 'exercise', 'abroad']),
  foeId: z.string().nullable(),
  move: z.object({ path: z.array(LonLat), depart: z.number().int(), arrive: z.number().int(), mode: z.enum(['land', 'sea', 'air']) }).nullable(),
  /** 0-100: fuel, ammunition, food and spare parts that reach it. */
  supply: z.number(),
  experience: z.number(),
  sinceTurn: z.number().int(),
  createdTurn: z.number().int(),
  /** When it last set out; null if it never left its garrison. */
  movedTurn: z.number().int().nullable(),
})
export type Formation = z.infer<typeof Formation>

export const ArmsProgramme = z.object({
  id: z.string(),
  ownerId: z.string(),
  /** What is made or bought (sim/mil/industry.ts). */
  item: z.string(),
  way: z.enum(['domestic', 'import', 'joint', 'licence']),
  /** The seller, the licensor or the partner. */
  partnerId: z.string().nullable(),
  quantity: z.number().int(),
  done: z.number().int(),
  /** Work on the next one, 0-1. */
  part: z.number(),
  unitUsd: z.number(),
  paidUsd: z.number(),
  startTurn: z.number().int(),
  /** The first deliveries cannot come before. */
  firstTurn: z.number().int(),
  endTurn: z.number().int().nullable(),
  status: z.enum(['active', 'completed', 'cancelled']),
  /** Why it stands still, if it does. */
  stalled: z.string().nullable(),
})
export type ArmsProgramme = z.infer<typeof ArmsProgramme>

/** A standing agreement on arms exports: cheaper, and first in line. */
export const ArmsPact = z.object({ sellerId: z.string(), buyerId: z.string(), turn: z.number().int() })
export type ArmsPact = z.infer<typeof ArmsPact>

export const MilWorld = z.object({
  formations: z.record(z.string(), z.array(Formation)),
  programmes: z.array(ArmsProgramme),
  pacts: z.array(ArmsPact),
  nextId: z.number().int(),
})
export type MilWorld = z.infer<typeof MilWorld>
