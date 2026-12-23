/** The simulation advances in fixed 3-day ticks (`WorldState.turn` counts
 *  ticks), and every tick is one "event round" -- the world gets at least one
 *  event every 3 in-game days. A player turn spans one or more ticks (see
 *  TURN_LENGTH_OPTIONS).
 *
 *  Each campaign runs for exactly CALENDAR_SPAN_YEARS from January 1 of its
 *  own start year (`WorldState.calendarStartYear`), which is fixed when the
 *  campaign is created -- new campaigns take the current rolling window (see
 *  rollingCalendar.ts); campaigns saved before the rolling calendar existed
 *  started in 2026. Every date shown anywhere is derived from the turn and
 *  that start year, through the functions below. */
export const TICK_DAYS = 3
const DAY_MS = 24 * 60 * 60 * 1000

export const CALENDAR_SPAN_YEARS = 100
/** Start year of campaigns created before the rolling calendar. */
export const LEGACY_START_YEAR = 2026

/** The start year of the campaign currently being played (or simulated). Set
 *  whenever a campaign is created or loaded -- on the main thread by the game
 *  store, in the worker by NEW_GAME / LOAD_STATE -- so date formatting needs
 *  no extra arguments. Pass `startYear` explicitly to format another
 *  campaign's dates (e.g. saved games in the menu). */
let activeStartYear = LEGACY_START_YEAR

export function assertValidStartYear(startYear: number): void {
  if (!Number.isInteger(startYear) || startYear < 1900 || startYear > 9000) throw new Error(`Invalid calendar start year: ${startYear}`)
}

export function setActiveCalendarStartYear(startYear: number): void {
  assertValidStartYear(startYear)
  activeStartYear = startYear
}

export function getActiveCalendarStartYear(): number {
  return activeStartYear
}

export interface CampaignCalendar {
  startYear: number
  endYear: number
  startDate: Date
  endDate: Date
  /** The tick on which the campaign ends (the first tick on/after the end date). */
  finalTick: number
}

const calendarCache = new Map<number, CampaignCalendar>()

export function campaignCalendar(startYear: number = activeStartYear): CampaignCalendar {
  let c = calendarCache.get(startYear)
  if (!c) {
    assertValidStartYear(startYear)
    const endYear = startYear + CALENDAR_SPAN_YEARS
    const startDate = new Date(Date.UTC(startYear, 0, 1))
    const endDate = new Date(Date.UTC(endYear, 0, 1))
    const days = Math.round((endDate.getTime() - startDate.getTime()) / DAY_MS)
    c = { startYear, endYear, startDate, endDate, finalTick: Math.ceil(days / TICK_DAYS) }
    if (c.endYear !== c.startYear + CALENDAR_SPAN_YEARS) throw new Error('Calendar must span exactly 100 years')
    calendarCache.set(startYear, c)
  }
  return c
}

/** The tick on which the active (or given) campaign ends. */
export function finalTick(startYear?: number): number {
  return campaignCalendar(startYear).finalTick
}

export const TICKS_PER_YEAR = 365.25 / TICK_DAYS
/** Per-tick drift rates were originally tuned for weekly turns; multiply by
 *  this to keep the same pace per in-game day. */
export const WEEK_FRACTION = TICK_DAYS / 7

export function yearsToTicks(years: number): number {
  return Math.round(years * TICKS_PER_YEAR)
}

export interface TurnLengthOption {
  days: number
  label: string
}

export const TURN_LENGTH_OPTIONS: TurnLengthOption[] = [
  { days: 3, label: '3 days' },
  { days: 30, label: '30 days' },
  { days: 60, label: '60 days' },
  { days: 90, label: '90 days' },
  { days: 180, label: '6 months' },
]
export const DEFAULT_TURN_LENGTH_DAYS = 30

export function daysToTicks(days: number): number {
  return Math.max(1, Math.round(days / TICK_DAYS))
}

export function turnToDate(turn: number, startYear?: number): Date {
  const c = campaignCalendar(startYear)
  if (turn >= c.finalTick) return c.endDate
  return new Date(c.startDate.getTime() + turn * TICK_DAYS * DAY_MS)
}

const LONG: Intl.DateTimeFormatOptions = { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' }
const SHORT: Intl.DateTimeFormatOptions = { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' }

export function formatDate(date: Date): string {
  return date.toLocaleDateString('en-US', LONG)
}

export function formatGameDate(turn: number, startYear?: number): string {
  return turnToDate(turn, startYear).toLocaleDateString('en-US', LONG)
}

export function formatShortGameDate(turn: number, startYear?: number): string {
  return turnToDate(turn, startYear).toLocaleDateString('en-US', SHORT)
}

/** Year of the campaign, 1..100 (101 once it has ended). */
export function campaignYear(turn: number, startYear?: number): number {
  return turnToDate(turn, startYear).getUTCFullYear() - campaignCalendar(startYear).startYear + 1
}

export function isGameOver(turn: number, startYear?: number): boolean {
  return turn >= finalTick(startYear)
}

/** 0..1 progress through the century. */
export function gameProgress(turn: number, startYear?: number): number {
  return Math.min(1, turn / finalTick(startYear))
}
