import { z } from 'zod'

export const Portfolio = z.enum(['finance', 'foreign', 'defense', 'interior', 'economy', 'health', 'education', 'energy', 'infrastructure', 'justice', 'science'])
export type Portfolio = z.infer<typeof Portfolio>
