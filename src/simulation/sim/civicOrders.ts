import type { ExecutedAction, NewsImportance, StructuredAction, WorldEntity, WorldState } from '@/domain/schemas'

/**
 * One place per order for the newer systems. Every such order is the action
 * 'civic_order' with note = "<kind>" or "<kind>|<detail>"; its entry here says
 * how it is recognized in plain language, how it reads, what it does and how
 * the public takes it. The parser, validator, chat report, news and AI prompt
 * all read this registry.
 */
export interface OrderParams {
  detail: string
  percent: number | null
  quantity: number | null
  target: string | null
}
export interface ParseHelp {
  world: WorldState
  me: WorldEntity
  /** The country named in the text, if any. */
  country: (text: string) => string | null
}
export interface CivicOrder {
  kind: string
  category: ExecutedAction['category']
  /** For the AI parser's prompt. */
  prompt: string
  parse: (text: string, help: ParseHelp) => Partial<OrderParams> | null
  label: (p: OrderParams, world: WorldState) => string
  /** News headline, or null when the order is not news. */
  headline?: (p: OrderParams, world: WorldState, country: string) => string | null
  importance?: NewsImportance
  /** Approval points; read against the state before the order. */
  mood?: (p: OrderParams, before: WorldState, id: string) => number
  /** Left (1) or right (-1) lean when a democracy's parliament must vote on
   *  it first; null when it needs no law. */
  lean?: (p: OrderParams, state: WorldState, id: string) => number | null
  /** Changes the draft and returns what happened; throws Refused if it can't. */
  apply: (draft: WorldState, id: string, p: OrderParams, turn: number) => string
}

/** Thrown by apply() when an order is not possible; the message is shown. */
export class Refused extends Error {}
export function refuse(message: string): never {
  throw new Refused(message)
}

const ORDERS = new Map<string, CivicOrder>()
export function registerOrders(...list: CivicOrder[]): void {
  for (const o of list) ORDERS.set(o.kind, o)
}
export const allCivicOrders = (): CivicOrder[] => [...ORDERS.values()]

export function civicOf(a: { note?: string | null; percent?: number | null; quantity?: number | null; target?: string | null }): { order: CivicOrder; p: OrderParams } | null {
  const note = a.note ?? ''
  const cut = note.indexOf('|')
  const order = ORDERS.get(cut < 0 ? note : note.slice(0, cut))
  if (!order) return null
  return { order, p: { detail: cut < 0 ? '' : note.slice(cut + 1), percent: a.percent ?? null, quantity: a.quantity ?? null, target: a.target ?? null } }
}

/** The first registered order that recognizes the text. */
export function parseCivic(text: string, help: ParseHelp): Partial<StructuredAction> | null {
  // A district of a city is a building project (sim/cities.ts), not a civic order.
  if (/^(?:build|construct|develop|create)\b.*\b(?:districts?|quarters?|tech(?:nology)? parks?|science parks?)\b/i.test(text)) return null
  for (const o of ORDERS.values()) {
    const p = o.parse(text, help)
    if (p) return { action: 'civic_order', note: p.detail ? `${o.kind}|${p.detail}` : o.kind, percent: p.percent ?? null, quantity: p.quantity ?? null, target: p.target ?? null }
  }
  return null
}

export const usdText = (v: number): string => (Math.abs(v) >= 1e12 ? `$${(v / 1e12).toFixed(2)} trillion` : Math.abs(v) >= 1e9 ? `$${(v / 1e9).toFixed(1)} billion` : `$${Math.round(v / 1e6)} million`)

/** "$5 billion", "2 percent" or "300 million" in a text. */
export function moneyIn(t: string): number | null {
  const m = t.match(/\$\s*([\d.,]+)\s*(trillion|billion|bn|million|[tbm])?\b/i) ?? t.match(/\b([\d.,]+)\s*(trillion|billion|bn|million)\b/i)
  if (!m) return null
  const u = (m[2] ?? '').toLowerCase()
  return Number(m[1].replace(/,/g, '')) * (u.startsWith('t') ? 1e12 : u.startsWith('b') ? 1e9 : u.startsWith('m') ? 1e6 : 1)
}
export function percentIn(t: string): number | null {
  const m = t.match(/([\d.]+)\s*(?:percent|%)/i)
  return m ? Number(m[1]) : null
}
