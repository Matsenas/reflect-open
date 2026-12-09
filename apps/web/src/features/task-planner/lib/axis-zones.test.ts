import { describe, expect, it } from 'vitest'
import { zoneTimeLabel } from './axis-zones.ts'

describe('zoneTimeLabel', () => {
  const instant = Date.parse('2026-12-09T15:00:00Z')

  it('reads one instant in US Eastern and Estonian time', () => {
    expect(zoneTimeLabel(instant, 'America/New_York', '24h')).toBe('10:00')
    expect(zoneTimeLabel(instant, 'Europe/Tallinn', '24h')).toBe('17:00')
  })

  it('shortens whole hours on a 12-hour clock', () => {
    expect(zoneTimeLabel(instant, 'America/New_York', '12h')).toBe('10 AM')
    expect(zoneTimeLabel(Date.parse('2026-12-09T15:30:00Z'), 'Europe/Tallinn', '12h')).toBe(
      '5:30 PM',
    )
  })

  it('follows daylight saving time', () => {
    expect(zoneTimeLabel(Date.parse('2026-07-01T15:00:00Z'), 'America/New_York', '24h')).toBe(
      '11:00',
    )
  })
})
