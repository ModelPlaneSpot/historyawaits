import { z } from 'zod'

/** The world diary (sim/diary): the smaller things governments, armies,
 *  companies and peoples do, and what is still under way. */
export const DIARY_KIND_IDS = [
  'ministers_meet', 'win_congrats', 'ambassador', 'anniversary', 'disagreement', 'press', 'position', 'condolence', 'phone', 'delegation',
  'delivery', 'inspection', 'defence_budget', 'retirement', 'patrol', 'recruitment', 'defence_minister', 'tech_test',
  'factory', 'airport', 'rail_link', 'headquarters', 'budget', 'delay', 'university', 'tourism',
  'census', 'sport', 'festival', 'embassy_feast',
  // Public affairs (sim/affairs)
  'trust', 'foreign_policy', 'mediation', 'voting', 'alliance_row', 'violation', 'invitation', 'recognition', 'readiness',
  'modernization', 'doctrine', 'arms_export', 'personnel', 'fleet', 'procurement', 'minister_rating', 'cabinet', 'regional_vote',
  'party_pact', 'promise', 'poll', 'inquiry', 'succession', 'debt', 'fdi', 'bankruptcy', 'industry',
  'relocation', 'labour_pact', 'forecast', 'currency', 'flag', 'capitals', 'uni_rank', 'loan', 'census_call',
  'sympathy',
] as const
export const DiaryKind = z.enum(DIARY_KIND_IDS)
export type DiaryKind = z.infer<typeof DiaryKind>

export const DiaryEntry = z.object({ id: z.string(), kind: DiaryKind, turn: z.number().int(), ids: z.array(z.string()), title: z.string(), text: z.string() })
export type DiaryEntry = z.infer<typeof DiaryEntry>

/** Bought weapons on their way to the buyer. */
export const Delivery = z.object({
  id: z.string(), buyerId: z.string(), sellerId: z.string(), item: z.enum(['fighters', 'tanks', 'frigates', 'submarines', 'air_defence']),
  total: z.number().int(), left: z.number().int(), batch: z.number().int(), nextTurn: z.number().int(), usd: z.number(),
})
export type Delivery = z.infer<typeof Delivery>

export const Site = z.object({
  id: z.string(), countryId: z.string(), kind: z.enum(['airport', 'rail_link', 'university']), title: z.string(), place: z.string(),
  turn: z.number().int(), dueTurn: z.number().int(), costUsd: z.number(), size: z.number(), delayed: z.boolean(),
})
export type Site = z.infer<typeof Site>

export const Diary = z.object({
  nextNo: z.number().int(),
  /** Everything up to this turn has been looked at. */
  seen: z.number().int(),
  entries: z.array(DiaryEntry),
  /** "A|B" -> A's ambassador in B. */
  ambassadors: z.record(z.string(), z.object({ name: z.string(), turn: z.number().int() })),
  deliveries: z.array(Delivery),
  sites: z.array(Site),
  recruiting: z.array(z.object({ countryId: z.string(), turn: z.number().int(), untilTurn: z.number().int(), goal: z.number(), got: z.number() })),
  offices: z.array(z.object({ companyId: z.string(), hostId: z.string(), turn: z.number().int(), jobs: z.number() })),
  /** Defence spending (% of GDP) when it was last announced. */
  defencePct: z.record(z.string(), z.number()),
  /** The last count of the people. */
  censuses: z.record(z.string(), z.object({ turn: z.number().int(), people: z.number() })),
  /** The player's census under way. */
  counting: z.number().int().nullable(),
  budgetYear: z.number().int(),
  /** Projects that have already missed a deadline. */
  late: z.array(z.string()),
})
export type Diary = z.infer<typeof Diary>
