import {
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type Ref,
} from 'react'
import { addDaysToIsoDate, formatDate } from '@reflect/utils'
import { useCalendarChangeInvalidation } from '@/lib/use-calendar.ts'
import { InlineAlert } from '@/components/inline-alert.tsx'
import { cn } from '@/lib/utils.ts'
import { useCalendarEnabled, useTimeFormat } from '@/providers/settings-provider.tsx'
import { useDefaultCalendarColor, useGoogleEvents } from '../google-calendar/use-google-calendar.ts'
import { AllDayLane } from './all-day-lane.tsx'
import { DayColumn } from './day-column.tsx'
import type { PlannerTask } from './lib/planner-task.ts'
import type { TaskSchedule, TimeRange } from './lib/task-schedule.ts'
import { formatMinutes, HOUR_HEIGHT, minutesToOffset } from './lib/week-layout.ts'
import { useNowMinutes } from './use-now-minutes.ts'
import { useTaskEventSync } from './use-task-event-sync.ts'

/**
 * What the planner can ask of the calendar.
 */
export interface WeekGridHandle {
  /**
   * Scroll the week starting at `date` into view, loading the days around
   * it when it is far from the days loaded.
   */
  showWeek(date: string): void
  /**
   * Turn a week back or ahead for a drag resting at the calendar's edge;
   * nothing while a scroll is under way or the week in view is still
   * loading, so the calendar never runs ahead of its events.
   */
  pageFromEdge(direction: -1 | 1): void
}

interface WeekGridProps {
  ref?: Ref<WeekGridHandle> | undefined
  /**
   * The week in view on open.
   */
  initialWeek: string
  /**
   * Reports the first day in view as the calendar scrolls.
   */
  onFirstVisibleDayChange: (date: string) => void
  /**
   * The first day in view, as last reported: the all-day lane is as tall as
   * the busiest day from it.
   */
  firstVisibleDay: string
  today: string
  /**
   * Scheduled tasks (open and completed) by their date.
   */
  itemsByDate: ReadonlyMap<string, readonly PlannerTask[]>
  /** Whether every note's tasks have been read. */
  tasksLoaded: boolean
  /**
   * Where the task being dragged would land, while it is over the calendar.
   */
  preview: TaskSchedule | null
  registerColumn: (date: string, element: HTMLElement | null) => void
  onOpen: (item: PlannerTask, openInNewWindow: boolean) => void
  onResize: (item: PlannerTask, time: TimeRange) => void
}

/**
 * The days shown: `weeks` whole weeks from `start`.
 */
interface DayRange {
  readonly start: string
  readonly weeks: number
}

/**
 * A scroll the next layout applies: keep the view still after weeks were
 * added before it, or bring a day to the left edge.
 */
type PendingScroll =
  | { readonly kind: 'shift'; readonly days: number }
  | { readonly kind: 'day'; readonly date: string; readonly smooth: boolean }

const GUTTER_WIDTH = 52
/** Weeks kept loaded on each side of the one in view. */
const PRELOAD_WEEKS = 1
/** How close to an end, in days, scrolling adds another week there. */
const EDGE_DAYS = 3
const DAYS_IN_VIEW = 7
const HOURS = Array.from({ length: 23 }, (_, index) => index + 1)
const NO_ITEMS: readonly PlannerTask[] = []

function rangeAround(weekStart: string): DayRange {
  return { start: addDaysToIsoDate(weekStart, -7 * PRELOAD_WEEKS), weeks: 1 + 2 * PRELOAD_WEEKS }
}

function dayIndex(range: DayRange, date: string): number {
  const start = Date.parse(`${range.start}T00:00:00Z`)
  return Math.round((Date.parse(`${date}T00:00:00Z`) - start) / 86_400_000)
}

/**
 * The calendar: seven days fill the view, and it scrolls sideways through the
 * weeks. A week on each side of the one in view is loaded ahead, and nearing
 * either end loads another. Day headers and the all-day lane stay pinned on
 * top and the hours on the left; it opens scrolled to just before now.
 */
export function WeekGrid({
  ref,
  initialWeek,
  onFirstVisibleDayChange,
  firstVisibleDay,
  today,
  itemsByDate,
  tasksLoaded,
  preview,
  registerColumn,
  onOpen,
  onResize,
}: WeekGridProps): ReactElement {
  const timeFormat = useTimeFormat()
  useCalendarChangeInvalidation(useCalendarEnabled())
  const [range, setRange] = useState(() => rangeAround(initialWeek))
  const days = useMemo(() => {
    return Array.from({ length: range.weeks * 7 }, (_, index) => {
      return addDaysToIsoDate(range.start, index)
    })
  }, [range])
  const google = useGoogleEvents(days)
  const taskColor = useDefaultCalendarColor()
  const taskEvents = useTaskEventSync(days, itemsByDate, tasksLoaded)
  // Reflect's own events for tasks are drawn as the tasks themselves.
  const shownEvents = useMemo(() => {
    return google.events.filter((event) => event.taskNote === null)
  }, [google.events])
  const allDayTasks = useMemo(() => {
    const byDate = new Map<string, readonly PlannerTask[]>()
    for (const [date, items] of itemsByDate) {
      byDate.set(
        date,
        items.filter((item) => item.schedule?.time === null),
      )
    }
    return byDate
  }, [itemsByDate])
  const nowMinutes = useNowMinutes()
  const scrollerRef = useRef<HTMLDivElement>(null)
  const firstNowRef = useRef(nowMinutes)
  const [dayWidth, setDayWidth] = useState(0)
  const pendingRef = useRef<PendingScroll | null>({ kind: 'day', date: initialWeek, smooth: false })
  const reportedRef = useRef<string | null>(null)

  useLayoutEffect(() => {
    scrollerRef.current?.scrollTo({ top: minutesToOffset(Math.max(firstNowRef.current - 120, 0)) })
  }, [])

  useLayoutEffect(() => {
    const scroller = scrollerRef.current
    if (scroller === null) {
      return
    }
    const measure = (): void => {
      setDayWidth(Math.max((scroller.clientWidth - GUTTER_WIDTH) / DAYS_IN_VIEW, 0))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(scroller)
    return () => observer.disconnect()
  }, [])

  const applyPending = (): void => {
    const scroller = scrollerRef.current
    const pending = pendingRef.current
    if (scroller === null || pending === null || dayWidth === 0) {
      return
    }
    pendingRef.current = null
    if (pending.kind === 'shift') {
      scroller.scrollLeft += pending.days * dayWidth
    } else {
      scroller.scrollTo({
        left: dayIndex(range, pending.date) * dayWidth,
        behavior: pending.smooth ? 'smooth' : 'instant',
      })
    }
  }

  const showWeek = (date: string): void => {
    const index = dayIndex(range, date)
    if (index >= 0 && index + DAYS_IN_VIEW <= range.weeks * 7) {
      pendingRef.current = { kind: 'day', date, smooth: true }
      applyPending()
    } else {
      pendingRef.current = { kind: 'day', date, smooth: false }
      setRange(rangeAround(date))
    }
  }

  useImperativeHandle(ref, () => ({
    showWeek,
    pageFromEdge: (direction) => {
      if (google.loading || pendingRef.current !== null) {
        return
      }
      showWeek(addDaysToIsoDate(firstVisibleDay, direction * DAYS_IN_VIEW))
    },
  }))

  // Runs after the days or their width change, so a shift or a jump lands on
  // the laid-out grid.
  useLayoutEffect(applyPending)

  const onScroll = (): void => {
    const scroller = scrollerRef.current
    if (scroller === null || dayWidth === 0) {
      return
    }
    const first = days[Math.min(Math.round(scroller.scrollLeft / dayWidth), days.length - 1)]
    if (first !== undefined && first !== reportedRef.current) {
      reportedRef.current = first
      onFirstVisibleDayChange(first)
    }
    if (pendingRef.current !== null) {
      return
    }
    const edge = EDGE_DAYS * dayWidth
    if (scroller.scrollLeft < edge) {
      pendingRef.current = { kind: 'shift', days: 7 }
      setRange((current) => ({
        start: addDaysToIsoDate(current.start, -7),
        weeks: current.weeks + 1,
      }))
    } else if (scroller.scrollLeft + scroller.clientWidth > scroller.scrollWidth - edge) {
      setRange((current) => ({ start: current.start, weeks: current.weeks + 1 }))
    }
  }

  // Report the first day once the opening scroll has placed it.
  useEffect(() => {
    if (dayWidth > 0 && reportedRef.current === null) {
      onScroll()
    }
  })

  const columns = {
    gridTemplateColumns: `${GUTTER_WIDTH}px repeat(${days.length}, ${dayWidth}px)`,
  }
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {google.error === null ? null : (
        <InlineAlert tone="warning" className="m-2">
          Couldn’t load Google Calendar events. {google.error}
        </InlineAlert>
      )}
      <div
        ref={scrollerRef}
        data-planner-scroller
        onScroll={onScroll}
        style={{ scrollPaddingLeft: GUTTER_WIDTH }}
        className="min-h-0 min-w-0 flex-1 snap-x snap-mandatory overflow-auto"
      >
        <div style={{ width: GUTTER_WIDTH + days.length * dayWidth }}>
          <div className="sticky top-0 z-40 border-b border-border bg-surface">
            <div className="grid" style={columns}>
              <div className="sticky left-0 z-10 bg-surface" />
              {days.map((date) => (
                <div
                  key={date}
                  aria-current={date === today ? 'date' : undefined}
                  className="flex items-center justify-center gap-1.5 border-l border-border py-1.5 text-xs text-text-muted"
                >
                  {formatDate(date, 'EEE')}
                  <span
                    className={cn(
                      'flex size-6 items-center justify-center rounded-md font-medium tabular-nums text-text',
                      date === today && 'bg-surface-inverse font-bold text-text-on-inverse',
                    )}
                  >
                    {formatDate(date, 'd')}
                  </span>
                </div>
              ))}
            </div>
            <div className="grid" style={columns}>
              <div className="sticky left-0 z-10 bg-surface pr-1.5 pt-1.5 text-right text-2xs text-text-muted">
                All day
              </div>
              <div style={{ gridColumn: '2 / -1' }}>
                <AllDayLane
                  days={days}
                  dayWidth={dayWidth}
                  firstVisibleDay={firstVisibleDay}
                  tasksByDate={allDayTasks}
                  googleEvents={shownEvents}
                  taskColor={taskColor}
                  previewDate={preview !== null && preview.time === null ? preview.date : null}
                  taskEvents={taskEvents}
                  onOpen={onOpen}
                />
              </div>
            </div>
          </div>
          <div className="grid" style={columns}>
            <div
              aria-hidden
              className="sticky left-0 z-[35] bg-surface"
              style={{ height: HOUR_HEIGHT * 24 }}
            >
              {HOURS.map((hour) => (
                <div
                  key={hour}
                  style={{ top: hour * HOUR_HEIGHT }}
                  className="absolute right-1.5 -translate-y-1/2 text-2xs tabular-nums text-text-muted"
                >
                  {formatMinutes(hour * 60, timeFormat)}
                </div>
              ))}
            </div>
            {days.map((date) => (
              <DayColumn
                key={date}
                date={date}
                nowMinutes={date === today ? nowMinutes : null}
                items={(itemsByDate.get(date) ?? NO_ITEMS).filter(
                  (item) => item.schedule?.time !== null,
                )}
                googleEvents={shownEvents}
                taskEvents={taskEvents}
                taskColor={taskColor}
                preview={preview !== null && preview.date === date ? preview.time : null}
                timeFormat={timeFormat}
                registerColumn={registerColumn}
                onOpen={onOpen}
                onResize={onResize}
              />
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}
