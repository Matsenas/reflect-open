/**
 * Where an all-day item sits in the loaded days: from the `start`th day up
 * to, not including, the `end`th.
 */
export interface DaySpan {
  readonly key: string
  readonly start: number
  readonly end: number
}

export interface AllDayLayout {
  /** The row each item takes, from 0, by key. */
  readonly lanes: ReadonlyMap<string, number>
  /** How many rows the days from `first` up to `end` use. */
  readonly rowsIn: (first: number, end: number) => number
}

/**
 * Stack all-day items in rows so none overlaps another in its row: earlier
 * ones first, and of those the longer, each in the lowest free row. A span
 * of days keeps one row from its first day to its last.
 */
export function layoutAllDay(spans: readonly DaySpan[]): AllDayLayout {
  const sorted = [...spans].sort((left, right) => {
    return (
      left.start - right.start ||
      right.end - right.start - (left.end - left.start) ||
      left.key.localeCompare(right.key)
    )
  })
  const rowEnds: number[] = []
  const lanes = new Map<string, number>()
  for (const span of sorted) {
    let lane = rowEnds.findIndex((end) => end <= span.start)
    if (lane === -1) {
      lane = rowEnds.length
    }
    rowEnds[lane] = span.end
    lanes.set(span.key, lane)
  }
  return {
    lanes,
    rowsIn: (first, end) => {
      let rows = 0
      for (const span of spans) {
        if (span.start < end && span.end > first) {
          rows = Math.max(rows, (lanes.get(span.key) ?? 0) + 1)
        }
      }
      return rows
    },
  }
}

/**
 * The day index of `date` counted from `firstDate`, both `YYYY-MM-DD`.
 */
export function daysBetween(firstDate: string, date: string): number {
  return Math.round(
    (Date.parse(`${date}T00:00:00Z`) - Date.parse(`${firstDate}T00:00:00Z`)) / 86_400_000,
  )
}

/**
 * The local calendar date of an epoch-milliseconds time, as `YYYY-MM-DD`.
 */
export function localIsoDate(time: number): string {
  const date = new Date(time)
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}
