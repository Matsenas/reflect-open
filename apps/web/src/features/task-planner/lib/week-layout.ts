import { addDaysToIsoDate } from '@reflect/utils'
import { MINUTES_PER_DAY, type TimeRange } from './task-schedule.ts'

/**
 * Pixels per hour of the time grid.
 */
export const HOUR_HEIGHT = 48

/** The width of the hour axis left of the first day: two zones' labels. */
export const GUTTER_WIDTH = 88
/**
 * The step a dragged or resized block snaps to.
 */
export const SNAP_MINUTES = 15

/**
 * The seven ISO dates of the week starting at `weekStart`.
 */
export function getWeekDays(weekStart: string): string[] {
  return Array.from({ length: 7 }, (_, index) => addDaysToIsoDate(weekStart, index))
}

/**
 * A minute of the day as a vertical offset in the grid.
 */
export function minutesToOffset(minutes: number): number {
  return (minutes / 60) * HOUR_HEIGHT
}

function snap(minutes: number): number {
  return Math.round(minutes / SNAP_MINUTES) * SNAP_MINUTES
}

/**
 * The block a drop at `offset` pixels from the top of a day column creates:
 * snapped, `duration` long, and kept inside the day.
 */
export function rangeAtOffset(offset: number, duration: number): TimeRange {
  const length = Math.min(Math.max(duration, SNAP_MINUTES), MINUTES_PER_DAY)
  const start = Math.min(Math.max(snap((offset / HOUR_HEIGHT) * 60), 0), MINUTES_PER_DAY - length)
  return { start, end: start + length }
}

/**
 * How long a new calendar event is until it is resized.
 */
const NEW_EVENT_MINUTES = 60

/**
 * The slot a new event takes when created at `offset` pixels from the top of
 * a day column: the half hour the pointer is in, kept inside the day.
 */
export function newEventRangeAtOffset(offset: number): TimeRange {
  const minutes = Math.max((offset / HOUR_HEIGHT) * 60, 0)
  const start = Math.min(Math.floor(minutes / 30) * 30, MINUTES_PER_DAY - NEW_EVENT_MINUTES)
  return { start, end: start + NEW_EVENT_MINUTES }
}

/**
 * The block `range` becomes when its bottom edge is dragged to `offset`
 * pixels: the end snaps, and never comes closer than one step to the start.
 */
export function resizeToOffset(range: TimeRange, offset: number): TimeRange {
  const end = Math.min(
    Math.max(snap((offset / HOUR_HEIGHT) * 60), range.start + SNAP_MINUTES),
    MINUTES_PER_DAY,
  )
  return { start: range.start, end }
}

/**
 * A timed item to place in a day column.
 */
export interface DayBlock extends TimeRange {
  readonly id: string
}

/**
 * Where an item sits horizontally, as fractions of its day column's width;
 * its indent `level`; and its `layer`, higher drawn over lower.
 */
export interface BlockLane {
  readonly left: number
  readonly width: number
  readonly level: number
  readonly layer: number
}

/** The whole column, under everything. */
export const FULL_LANE: BlockLane = { left: 0, width: 1, level: 0, layer: 0 }

/** The furthest a block is indented, so a deep overlap stays readable. */
const MAX_INDENT = 0.75

function indentOf(level: number): number {
  return Math.min(1 - 0.5 ** level, MAX_INDENT)
}

/**
 * Lay out overlapping blocks the way calendar apps do. The block that starts
 * first takes the full width. A block that starts while it runs is indented
 * to the right half and drawn over it; one that starts inside both is
 * indented again. A block takes the least indent no running block holds, so
 * one that starts after the full-width block ended spans the whole width
 * again, drawn over everything still running. Blocks that start at the same
 * minute share their space side by side, so two blocks that overlap
 * completely split it 50-50.
 */
export function layoutDayBlocks(blocks: readonly DayBlock[]): Map<string, BlockLane> {
  const sorted = [...blocks].sort((left, right) => {
    return left.start - right.start || right.end - left.end || (left.id < right.id ? -1 : 1)
  })
  const groups: DayBlock[][] = []
  for (const block of sorted) {
    const last = groups.at(-1)
    if (last !== undefined && last[0]?.start === block.start) {
      last.push(block)
    } else {
      groups.push([block])
    }
  }
  const lanes = new Map<string, BlockLane>()
  const placed: { end: number; level: number; layer: number }[] = []
  for (const group of groups) {
    const start = group[0]?.start ?? 0
    const running = placed.filter((block) => block.end > start)
    const taken = new Set(running.map((block) => block.level))
    let level = 0
    while (taken.has(level)) {
      level += 1
    }
    const layer = running.reduce((top, block) => Math.max(top, block.layer + 1), 0)
    const left = indentOf(level)
    const width = (1 - left) / group.length
    for (const [position, block] of group.entries()) {
      lanes.set(block.id, { left: left + position * width, width, level, layer })
      placed.push({ end: block.end, level, layer })
    }
  }
  return lanes
}

/**
 * The inline position of a block in `lane`: a 2px gap to its neighbours,
 * and later blocks stacked over the ones they start inside.
 */
export function laneStyle(lane: BlockLane): {
  left: string
  width: string
  zIndex: number
} {
  return {
    left: `calc(${lane.left * 100}% + 2px)`,
    width: `calc(${lane.width * 100}% - 4px)`,
    zIndex: 10 + lane.layer,
  }
}

/**
 * A minute of the day for display: `14:30` on the 24-hour clock, `2:30pm` or
 * `2pm` on the 12-hour one.
 */
export function formatMinutes(minutes: number, timeFormat: '12h' | '24h'): string {
  const hours = Math.floor(minutes / 60) % 24
  const rest = minutes % 60
  const padded = String(rest).padStart(2, '0')
  if (timeFormat === '24h') {
    return `${String(hours).padStart(2, '0')}:${padded}`
  }
  const hour = hours % 12 === 0 ? 12 : hours % 12
  const suffix = hours < 12 ? 'am' : 'pm'
  return rest === 0 ? `${hour}${suffix}` : `${hour}:${padded}${suffix}`
}

/**
 * The part of an epoch-millisecond interval that falls on the local day
 * `date`, as minutes of that day; null when they do not overlap.
 */
export function rangeOnDay(startsAt: number, endsAt: number, date: string): TimeRange | null {
  const dayStart = new Date(`${date}T00:00:00`).getTime()
  const dayEnd = new Date(`${addDaysToIsoDate(date, 1)}T00:00:00`).getTime()
  if (endsAt <= dayStart || startsAt >= dayEnd) {
    return null
  }
  const start = Math.max(0, Math.round((startsAt - dayStart) / 60_000))
  const end = Math.min(MINUTES_PER_DAY, Math.round((endsAt - dayStart) / 60_000))
  return { start, end: Math.max(end, start + SNAP_MINUTES) }
}
