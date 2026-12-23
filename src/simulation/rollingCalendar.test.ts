import { afterEach, describe, expect, it } from 'vitest'
import { computeRollingCalendar, validateRollingCalendar, FIRST_START_YEAR } from './rollingCalendar'
import { campaignCalendar, campaignYear, finalTick, formatGameDate, isGameOver, LEGACY_START_YEAR, setActiveCalendarStartYear } from './gameDate'
import { createNewGame } from './newGame'
import { migrateSave } from './migrateSave'

const at = (iso: string) => new Date(iso)

afterEach(() => setActiveCalendarStartYear(LEGACY_START_YEAR))

describe('rolling 100-year calendar', () => {
  it('matches the specified table', () => {
    const table: [string, number, number][] = [
      ['2027-12-01T00:00:00Z', 2027, 2127],
      ['2028-12-01T00:00:00Z', 2028, 2128],
      ['2029-12-01T00:00:00Z', 2029, 2129],
      ['2030-12-01T00:00:00Z', 2030, 2130],
      ['2035-12-01T00:00:00Z', 2035, 2135],
      ['2050-12-01T00:00:00Z', 2050, 2150],
      ['2100-12-01T00:00:00Z', 2100, 2200],
    ]
    for (const [date, start, end] of table) {
      const c = computeRollingCalendar(at(date))
      expect([c.startYear, c.endYear], date).toEqual([start, end])
    }
  })

  it('starts at 2027-2127 (never earlier), including today in December 2026', () => {
    expect(FIRST_START_YEAR).toBe(2027)
    expect(computeRollingCalendar(at('2026-12-23T12:00:00Z')).startYear).toBe(2027)
    expect(computeRollingCalendar(at('2025-06-01T00:00:00Z')).startYear).toBe(2027)
  })

  it('advances exactly at December 1, 00:00 UTC -- not a moment before', () => {
    expect(computeRollingCalendar(at('2028-11-30T23:59:59.999Z')).startYear).toBe(2027)
    expect(computeRollingCalendar(at('2028-12-01T00:00:00Z')).startYear).toBe(2028)
    // Local-time edge: 11pm on Nov 30 in New York is already Dec 1 in UTC.
    expect(computeRollingCalendar(at('2028-11-30T23:00:00-05:00')).startYear).toBe(2028)
  })

  it('stays put for the rest of the year (advances once per year)', () => {
    for (const d of ['2028-12-02', '2029-01-01', '2029-06-15', '2029-11-30']) expect(computeRollingCalendar(at(`${d}T12:00:00Z`)).startYear).toBe(2028)
  })

  it('catches up directly after time offline, without skipping or repeating years', () => {
    // Last opened in 2028, next opened in 2033: lands on 2032 (the latest Dec 1), not 2029.
    expect(computeRollingCalendar(at('2033-03-10T08:00:00Z'))).toEqual({ version: 1, startYear: 2032, endYear: 2132, lastProcessedDecember1: '2032-12-01' })
  })

  it('always spans exactly 100 years, and rejects anything else', () => {
    for (let y = 2027; y <= 2300; y += 7) {
      const c = computeRollingCalendar(at(`${y}-12-15T00:00:00Z`))
      expect(c.endYear - c.startYear).toBe(100)
    }
    expect(() => validateRollingCalendar({ version: 1, startYear: 2030, endYear: 2129, lastProcessedDecember1: '2030-12-01' })).toThrow(/exactly 100/)
  })
})

describe('campaign calendars', () => {
  it('a campaign started in the 2027 window runs January 1, 2027 to January 1, 2127', () => {
    const state = createNewGame('USA', 2027)
    expect(state.calendarStartYear).toBe(2027)
    expect(formatGameDate(0)).toBe('January 1, 2027')
    expect(formatGameDate(finalTick())).toBe('January 1, 2127')
    expect(isGameOver(finalTick() - 1)).toBe(false)
    expect(campaignYear(0)).toBe(1)
    expect(campaignCalendar(2027).endYear).toBe(2127)
    expect(state.storyEvents && Object.values(state.storyEvents).some((s) => s.title.includes('ENTERS 2027'))).toBe(true)
  })

  it('existing campaigns keep their own dates', () => {
    const old = createNewGame('ISR', 2027)
    // A save from before the rolling calendar has no start year...
    const legacy = { ...old, calendarStartYear: undefined }
    const migrated = migrateSave(legacy)
    // ...and is treated as the 2026 campaign it always was.
    expect(migrated.calendarStartYear).toBe(2026)
    expect(formatGameDate(10, migrated.calendarStartYear)).toBe('January 31, 2026')
    // A 2027 campaign is not moved by later windows.
    expect(migrateSave(old).calendarStartYear).toBe(2027)
    expect(formatGameDate(10, 2027)).toBe('January 31, 2027')
  })
})
