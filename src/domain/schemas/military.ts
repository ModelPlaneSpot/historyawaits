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

export const Military = z.object({
  personnelActive: z.number().int().min(0),
  personnelReserve: z.number().int().min(0),
  equipment: Equipment,
  techLevel: z.number().min(0).max(100),
  morale: z.number().min(0).max(100),
  mobilizationLevel: z.number().min(0).max(100),
  forces: Forces.optional(),
})
export type Military = z.infer<typeof Military>
