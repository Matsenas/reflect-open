import { describe, expect, it } from 'vitest'
import { daysBetween, layoutAllDay, localIsoDate } from './all-day-layout.ts'

describe('layoutAllDay', () => {
  it('keeps a multi-day span in one row and stacks what overlaps it', () => {
    const layout = layoutAllDay([
      { key: 'trip', start: 1, end: 12 },
      { key: 'mon', start: 0, end: 1 },
      { key: 'wed', start: 3, end: 4 },
      { key: 'later', start: 13, end: 14 },
    ])
    expect(layout.lanes.get('mon')).toBe(0)
    expect(layout.lanes.get('trip')).toBe(0)
    expect(layout.lanes.get('wed')).toBe(1)
    expect(layout.lanes.get('later')).toBe(0)
  })

  it('counts the rows the days in view use, not the busiest loaded day', () => {
    const layout = layoutAllDay([
      { key: 'a', start: 0, end: 1 },
      { key: 'b', start: 0, end: 1 },
      { key: 'c', start: 0, end: 1 },
      { key: 'd', start: 8, end: 9 },
    ])
    expect(layout.rowsIn(0, 7)).toBe(3)
    expect(layout.rowsIn(7, 14)).toBe(1)
    expect(layout.rowsIn(14, 21)).toBe(0)
  })
})

describe('day helpers', () => {
  it('counts days between dates and reads a local date', () => {
    expect(daysBetween('2026-12-07', '2026-12-21')).toBe(14)
    expect(localIsoDate(new Date(2026, 11, 9, 23, 30).getTime())).toBe('2026-12-09')
  })
})
