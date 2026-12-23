import { CALENDAR_SPAN_YEARS } from './gameDate'

/** The rolling 100-year campaign window offered for NEW campaigns.
 *
 *  Its start year is the year of the most recent December 1 (UTC) -- on
 *  December 1 each year the window moves forward by one year -- and never
 *  earlier than FIRST_START_YEAR. It is calculated directly from the
 *  real-world date every time, never by adding one to a stored value, so a
 *  device that was offline (even for years) lands on the right window at
 *  once, and it can never advance twice in a year.
 *
 *  The window only decides where new campaigns begin. Existing campaigns keep
 *  their own start year (WorldState.calendarStartYear) and all their dates. */
export const ROLLING_CALENDAR_VERSION = 1
export const FIRST_START_YEAR = 2027

export interface RollingCalendar {
  version: number
  startYear: number
  endYear: number
  /** ISO date (YYYY-MM-DD) of the December 1 this window was derived from. */
  lastProcessedDecember1: string
}

export function validateRollingCalendar(c: RollingCalendar): RollingCalendar {
  if (!Number.isInteger(c.startYear) || c.startYear < FIRST_START_YEAR) throw new Error(`Invalid rolling calendar start year: ${c.startYear}`)
  if (c.endYear !== c.startYear + CALENDAR_SPAN_YEARS) throw new Error(`Rolling calendar must span exactly ${CALENDAR_SPAN_YEARS} years (got ${c.startYear}-${c.endYear})`)
  if (!/^\d{4}-12-01$/.test(c.lastProcessedDecember1)) throw new Error(`Invalid lastProcessedDecember1: ${c.lastProcessedDecember1}`)
  return c
}

/** The window for a given moment (UTC). */
export function computeRollingCalendar(now: Date = new Date()): RollingCalendar {
  const year = now.getUTCFullYear()
  const latestDecember1Year = now.getTime() >= Date.UTC(year, 11, 1) ? year : year - 1
  const startYear = Math.max(FIRST_START_YEAR, latestDecember1Year)
  return validateRollingCalendar({
    version: ROLLING_CALENDAR_VERSION,
    startYear,
    endYear: startYear + CALENDAR_SPAN_YEARS,
    lastProcessedDecember1: `${latestDecember1Year}-12-01`,
  })
}

const STORAGE_KEY = 'ha.rollingCalendar'

function readStored(): RollingCalendar | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as RollingCalendar
    return parsed.version === ROLLING_CALENDAR_VERSION ? validateRollingCalendar(parsed) : null
  } catch {
    return null
  }
}

/** Current window, persisted. The stored copy is a record of what was last
 *  processed (and survives reloads), but the real date always decides: a
 *  stored window from before the latest December 1 is replaced. */
export function syncRollingCalendar(now: Date = new Date()): RollingCalendar {
  const current = computeRollingCalendar(now)
  const stored = readStored()
  if (!stored || stored.startYear !== current.startYear || stored.lastProcessedDecember1 !== current.lastProcessedDecember1) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(current))
    } catch {
      /* storage unavailable: the window is still computed correctly each time */
    }
  }
  return current
}
