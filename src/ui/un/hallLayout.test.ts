import { describe, expect, it } from 'vitest'
import { DESK, hallLayout } from './hallLayout'

describe('seating in the hall', () => {
  it.each([190, 201, 215])('%i desks: one each, none overlaps another, all inside the hall', (n) => {
    const l = hallLayout(n)
    expect(l.spots).toHaveLength(n)
    for (const [i, a] of l.spots.entries()) {
      expect(a.x - DESK.w / 2).toBeGreaterThanOrEqual(0)
      expect(a.x + DESK.w / 2).toBeLessThanOrEqual(l.width)
      expect(a.y + DESK.h / 2).toBeLessThanOrEqual(l.height)
      for (const b of l.spots.slice(i + 1)) expect(Math.abs(a.x - b.x) >= DESK.w - 1 || Math.abs(a.y - b.y) >= DESK.h - 1, `${JSON.stringify(a)} ${JSON.stringify(b)}`).toBe(true)
    }
  })
})
