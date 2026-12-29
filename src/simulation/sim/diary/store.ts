import type { Delivery, Diary, DiaryEntry, DiaryKind, WorldState } from '@/domain/schemas'
import { withArticles } from '../../modules/news'
import { noteSale } from '../affairs/store'

/** The records of the diary. Kept free of other systems, so that anything
 *  can write to it without import cycles. */
export const emptyDiary = (): Diary => ({ nextNo: 1, seen: 0, entries: [], ambassadors: {}, deliveries: [], sites: [], recruiting: [], offices: [], defencePct: {}, censuses: {}, counting: null, budgetYear: 0, late: [] })
export const diaryOf = (state: WorldState): Diary => (state.sim!.diary ??= emptyDiary())
export const DIARY_KEEP = 600

export function jot(state: WorldState, kind: DiaryKind, ids: string[], title: string, text: string, turn: number): DiaryEntry {
  const d = diaryOf(state)
  const e: DiaryEntry = { id: `D${d.nextNo}`, kind, turn, ids: [...new Set(ids)], title, text: withArticles(text) }
  d.nextNo += 1
  d.entries.push(e)
  if (d.entries.length > DIARY_KEEP) d.entries.splice(0, d.entries.length - DIARY_KEEP)
  return e
}

/** Bought weapons arrive in batches, the first after about two months. */
export function shipOut(state: WorldState, buyerId: string, sellerId: string, item: Delivery['item'], total: number, usd: number, turn: number): void {
  const d = diaryOf(state)
  d.deliveries.push({ id: `L${d.nextNo}`, buyerId, sellerId, item, total, left: total, batch: Math.max(1, Math.ceil(total / 4)), nextTurn: turn + 20, usd })
  noteSale(state, sellerId, buyerId, item, total, usd, turn)
  d.nextNo += 1
}
