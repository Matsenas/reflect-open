import { describe, expect, it } from 'vitest'
import {
  formatMinutes,
  getWeekDays,
  layoutDayBlocks,
  newEventRangeAtOffset,
  rangeAtOffset,
  resizeToOffset,
} from './week-layout.ts'

describe('newEventRangeAtOffset', () => {
  it('starts an hour-long event on the half hour under the pointer', () => {
    expect(newEventRangeAtOffset(9.4 * 48)).toEqual({ start: 9 * 60, end: 10 * 60 })
    expect(newEventRangeAtOffset(9.6 * 48)).toEqual({ start: 9 * 60 + 30, end: 10 * 60 + 30 })
  })

  it('keeps the event inside the day', () => {
    expect(newEventRangeAtOffset(-5)).toEqual({ start: 0, end: 60 })
    expect(newEventRangeAtOffset(23.9 * 48)).toEqual({ start: 23 * 60, end: 24 * 60 })
  })
})

describe('getWeekDays', () => {
  it('lists seven days across a month boundary', () => {
    expect(getWeekDays('2026-11-30')).toEqual([
      '2026-11-30',
      '2026-12-01',
      '2026-12-02',
      '2026-12-03',
      '2026-12-04',
      '2026-12-05',
      '2026-12-06',
    ])
  })
})

describe('rangeAtOffset', () => {
  it('snaps a drop to the quarter hour', () => {
    expect(rangeAtOffset(48 * 9 + 5, 30)).toEqual({ start: 540, end: 570 })
    expect(rangeAtOffset(48 * 9 + 10, 30)).toEqual({ start: 555, end: 585 })
  })

  it('keeps the block inside the day', () => {
    expect(rangeAtOffset(-200, 60)).toEqual({ start: 0, end: 60 })
    expect(rangeAtOffset(48 * 30, 60)).toEqual({ start: 1380, end: 1440 })
  })
})

describe('resizeToOffset', () => {
  it('moves the end and keeps at least one step', () => {
    expect(resizeToOffset({ start: 540, end: 570 }, 48 * 11)).toEqual({ start: 540, end: 660 })
    expect(resizeToOffset({ start: 540, end: 570 }, 0)).toEqual({ start: 540, end: 555 })
    expect(resizeToOffset({ start: 540, end: 570 }, 48 * 40)).toEqual({ start: 540, end: 1440 })
  })
})

describe('layoutDayBlocks', () => {
  it('gives a lone block the full width', () => {
    const lanes = layoutDayBlocks([{ id: 'a', start: 60, end: 120 }])
    expect(lanes.get('a')).toEqual({ left: 0, width: 1, level: 0, layer: 0 })
  })

  it('keeps the earlier block full width and indents the ones that start inside it', () => {
    const lanes = layoutDayBlocks([
      { id: 'a', start: 60, end: 240 },
      { id: 'b', start: 90, end: 200 },
      { id: 'c', start: 120, end: 150 },
      { id: 'd', start: 300, end: 360 },
    ])
    expect(lanes.get('a')).toEqual({ left: 0, width: 1, level: 0, layer: 0 })
    expect(lanes.get('b')).toEqual({ left: 0.5, width: 0.5, level: 1, layer: 1 })
    expect(lanes.get('c')).toEqual({ left: 0.75, width: 0.25, level: 2, layer: 2 })
    expect(lanes.get('d')).toEqual({ left: 0, width: 1, level: 0, layer: 0 })
  })

  it('spans the full width again over an indented block once the first has ended', () => {
    const lanes = layoutDayBlocks([
      { id: 'first', start: 600, end: 690 },
      { id: 'long', start: 660, end: 1200 },
      { id: 'late', start: 900, end: 960 },
    ])
    expect(lanes.get('long')).toEqual({ left: 0.5, width: 0.5, level: 1, layer: 1 })
    expect(lanes.get('late')).toEqual({ left: 0, width: 1, level: 0, layer: 2 })
  })

  it('splits blocks that start together side by side', () => {
    const lanes = layoutDayBlocks([
      { id: 'a', start: 60, end: 120 },
      { id: 'b', start: 60, end: 120 },
    ])
    expect(lanes.get('a')).toEqual({ left: 0, width: 0.5, level: 0, layer: 0 })
    expect(lanes.get('b')).toEqual({ left: 0.5, width: 0.5, level: 0, layer: 0 })
  })
})

describe('formatMinutes', () => {
  it('formats both clocks', () => {
    expect(formatMinutes(870, '24h')).toBe('14:30')
    expect(formatMinutes(870, '12h')).toBe('2:30pm')
    expect(formatMinutes(0, '12h')).toBe('12am')
    expect(formatMinutes(720, '12h')).toBe('12pm')
  })
})
