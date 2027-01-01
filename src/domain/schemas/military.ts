import { z } from 'zod'

export const Equipment = z.object({
  tanks: z.number().int().min(0),
  aircraft: z.number().int().min(0),
  ships: z.number().int().min(0),
  artillery: z.number().int().min(0),
})
export type Equipment = z.infer<typeof Equipment>

/** The parts of an army the headline figures leave out, and its quality. */
export const Forces = z.object({
  ifv: z.number(),
  apc: z.number(),
  rocketArtillery: z.number(),
  airDefence: z.number(),
  helicopters: z.number(),
  warheads: z.number(),
  /** Stock of ammunition, 0-100% of what a full campaign needs. */
  munitions: z.number(),
  /** 0-100 each. */
  training: z.number(),
  logistics: z.number(),
  command: z.number(),
})
export type Forces = z.infer<typeof Forces>

/** How a country plans to fight (sim/order/forces.ts). */
export const MilitaryDoctrine = z.enum(['balanced', 'defensive', 'expeditionary', 'air', 'naval', 'mass', 'deterrence', 'mobile', 'mechanized', 'territorial'])
export type MilitaryDoctrine = z.infer<typeof MilitaryDoctrine>
/** 0-100 each: how much of the force could fight tomorrow, and why. */
export const Readiness = z.object({ equipment: z.number(), maintenance: z.number(), staffing: z.number(), fuel: z.number(), spares: z.number(), overall: z.number() })
export type Readiness = z.infer<typeof Readiness>

export const Military = z.object({
  personnelActive: z.number().int().min(0),
  personnelReserve: z.number().int().min(0),
  equipment: Equipment,
  techLevel: z.number().min(0).max(100),
  morale: z.number().min(0).max(100),
  mobilizationLevel: z.number().min(0).max(100),
  forces: Forces.optional(),
  doctrine: MilitaryDoctrine.optional(),
  /** What the totals consist of (sim/mil/branches.ts): weights, not counts. */
  mix: z.object({ land: z.record(z.string(), z.number()), air: z.record(z.string(), z.number()), sea: z.record(z.string(), z.number()) }).optional(),
  /** Peacetime routine: fewer exercises, fewer troops on duty, less money. */
  calm: z.boolean().optional(),
  /** 0-100: how well the troops in the field are supplied (sim/mil/logistics.ts). */
  supplied: z.number().optional(),
  ready: Readiness.optional(),
  /** Maintenance funding, 1 = usual. */
  upkeep: z.number().optional(),
  /** Nuclear alert: 0 normal, 1 raised, 2 high. */
  alert: z.number().optional(),
})
export type Military = z.infer<typeof Military>
