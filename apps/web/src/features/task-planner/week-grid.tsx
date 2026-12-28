import {
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type Ref,
  type RefObject,
} from 'react'
import { addDaysToIsoDate, formatDate } from '@reflect/utils'
import { useCalendarChangeInvalidation } from '@/lib/use-calendar.ts'
import { InlineAlert } from '@/components/inline-alert.tsx'
import { cn } from '@/lib/utils.ts'
import { useSetting } from '@/providers/settings-provider.tsx'
import { useDefaultCalendarColor, useGoogleEvents } from '../google-calendar/use-google-calendar.ts'
import { AllDayLane } from './all-day-lane.tsx'
import { DayColumn } from './day-column.tsx'
import type { PlannerTask } from './lib/planner-task.ts'
import type { TaskSchedule, TimeRange } from './lib/task-schedule.ts'
import { GUTTER_WIDTH, HOUR_HEIGHT, minutesToOffset } from './lib/week-layout.ts'
import { timeOnDay, type GoogleCalendarEvent } from '../google-calendar/lib/google-events.ts'
import { eventTimeOfDay } from './lib/task-event-sync.ts'
import { useNowMinutes } from './use-now-minutes.ts'
import { useTaskEventSync } from './use-task-event-sync.ts'
import { useDragToCreate } from './use-drag-to-create.ts'
import { AllDayEventOverlay, TimedEventOverlay } from './new-event-overlay.tsx'
import { useGoogleEventActions } from '../google-calendar/use-google-event-actions.ts'
import { AXIS_ZONES, zoneTimeLabel } from './lib/axis-zones.ts'
import { ZoneTag } from './zone-tag.tsx'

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
   * Glide a day back or ahead for a drag resting at the calendar's edge;
   * nothing while the days in view are still loading, so the calendar never
   * runs ahead of its events. 0 stops a glide where it is.
   */
  pageFromEdge(direction: -1 | 0 | 1): void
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
  /** Drop the time written in a task whose event now holds it. */
  forgetTime: (item: PlannerTask) => void
  /** Where the grid leaves the event behind each task, for the actions. */
  taskEventsRef: RefObject<ReadonlyMap<string, GoogleCalendarEvent>>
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
  | {
      readonly kind: 'day'
      readonly date: string
      readonly smooth: boolean
      /** Days added before the old first day, to make up for first. */
      readonly shift?: number
    }

/** A week this far from the loaded days is glided to; further ones are jumped to. */
const MAX_GLIDE_WEEKS = 8
/**
 * How long the calendar must rest after the user scrolls it before it
 * settles on the nearest day's edge.
 */
const SETTLE_DELAY_MS = 140
/** How long after the user's last wheel or key the calendar may still move (snapping, momentum). */
const USER_SCROLL_MS = 700
/** How long a smooth scroll of ours may take. */
const OWN_SMOOTH_SCROLL_MS = 1200
/** The keys that scroll a view. */
const SCROLL_KEYS = new Set([
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'PageUp',
  'PageDown',
  'Home',
  'End',
  ' ',
])
/** How far a pressed pointer must move to count as a drag. */
const DRAG_DISTANCE = 4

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
  forgetTime,
  taskEventsRef,
  preview,
  registerColumn,
  onOpen,
  onResize,
}: WeekGridProps): ReactElement {
  const timeFormat = useSetting('timeFormat')
  const calendarEnabled = useSetting('calendarEnabled')
  useCalendarChangeInvalidation(calendarEnabled)
  const [range, setRange] = useState(() => rangeAround(initialWeek))
  const days = useMemo(() => {
    return Array.from({ length: range.weeks * 7 }, (_, index) => {
      return addDaysToIsoDate(range.start, index)
    })
  }, [range])
  const google = useGoogleEvents(days)
  const taskColor = useDefaultCalendarColor()
  const taskEvents = useTaskEventSync(days, itemsByDate, tasksLoaded, forgetTime)
  useEffect(() => {
    taskEventsRef.current = taskEvents
  }, [taskEvents, taskEventsRef])
  // A task's time is its event's: shown at the event's local time.
  const shownItemsByDate = useMemo(() => {
    if (taskEvents.size === 0) {
      return itemsByDate
    }
    return new Map(
      [...itemsByDate].map(([date, items]) => {
        return [
          date,
          items.map((item) => {
            const event = taskEvents.get(item.key)
            if (event === undefined || item.schedule === null || item.schedule.time !== null) {
              return item
            }
            const time = eventTimeOfDay(event)
            return time === null ? item : { ...item, schedule: { ...item.schedule, time } }
          }),
        ]
      }),
    )
  }, [itemsByDate, taskEvents])
  // Reflect's own events for tasks are drawn as the tasks themselves.
  const shownEvents = useMemo(() => {
    return google.events.filter((event) => event.taskNote === null)
  }, [google.events])
  const allDayTasks = useMemo(() => {
    const byDate = new Map<string, readonly PlannerTask[]>()
    for (const [date, items] of shownItemsByDate) {
      byDate.set(
        date,
        items.filter((item) => item.schedule?.time === null),
      )
    }
    return byDate
  }, [shownItemsByDate])
  const nowMinutes = useNowMinutes()
  const scrollerRef = useRef<HTMLDivElement>(null)
  const firstNowRef = useRef(nowMinutes)
  const [dayWidth, setDayWidth] = useState(0)
  const pendingRef = useRef<PendingScroll | null>({ kind: 'day', date: initialWeek, smooth: false })
  const reportedRef = useRef<string | null>(null)
  const dayWidthRef = useRef(0)

  // The calendar only moves when the user scrolls it, or when Reflect means
  // to (a week picked, the days around it loaded). Any other scroll, such as
  // a field focusing or a layout snapping, is undone before it shows.
  const viewRef = useRef<{ left: number; top: number } | null>(null)
  const intentUntilRef = useRef(0)
  const pressRef = useRef<{ x: number; y: number; dragging: boolean } | null>(null)
  const allowScroll = (ms: number): void => {
    intentUntilRef.current = Math.max(intentUntilRef.current, performance.now() + ms)
  }
  useEffect(() => {
    const down = (event: globalThis.PointerEvent): void => {
      const scroller = scrollerRef.current
      // A press on the calendar's own scrollbars scrolls it.
      const onScrollbar =
        scroller !== null &&
        event.target === scroller &&
        (event.offsetX > scroller.clientWidth || event.offsetY > scroller.clientHeight)
      pressRef.current = { x: event.clientX, y: event.clientY, dragging: onScrollbar }
    }
    const move = (event: globalThis.PointerEvent): void => {
      const press = pressRef.current
      if (
        press !== null &&
        !press.dragging &&
        Math.hypot(event.clientX - press.x, event.clientY - press.y) > DRAG_DISTANCE
      ) {
        pressRef.current = { ...press, dragging: true }
      }
    }
    const up = (): void => {
      if (pressRef.current?.dragging === true) {
        allowScroll(USER_SCROLL_MS)
      }
      pressRef.current = null
    }
    window.addEventListener('pointerdown', down, { capture: true })
    window.addEventListener('pointermove', move, { capture: true })
    window.addEventListener('pointerup', up, { capture: true })
    window.addEventListener('pointercancel', up, { capture: true })
    return () => {
      window.removeEventListener('pointerdown', down, { capture: true })
      window.removeEventListener('pointermove', move, { capture: true })
      window.removeEventListener('pointerup', up, { capture: true })
      window.removeEventListener('pointercancel', up, { capture: true })
    }
  }, [])
  const keepView = (scroller: HTMLDivElement): boolean => {
    const view = viewRef.current
    const intended =
      pressRef.current?.dragging === true || performance.now() < intentUntilRef.current
    if (
      !intended &&
      view !== null &&
      (Math.abs(scroller.scrollLeft - view.left) > 1 || Math.abs(scroller.scrollTop - view.top) > 1)
    ) {
      scroller.scrollTo({ left: view.left, top: view.top, behavior: 'instant' })
      return true
    }
    viewRef.current = { left: scroller.scrollLeft, top: scroller.scrollTop }
    return false
  }

  useLayoutEffect(() => {
    allowScroll(100)
    scrollerRef.current?.scrollTo({ top: minutesToOffset(Math.max(firstNowRef.current - 120, 0)) })
  }, [])

  useLayoutEffect(() => {
    const scroller = scrollerRef.current
    if (scroller === null) {
      return
    }
    const measure = (): void => {
      const width = Math.max((scroller.clientWidth - GUTTER_WIDTH) / DAYS_IN_VIEW, 0)
      if (width === dayWidthRef.current) {
        return
      }
      // Wider or narrower days keep the same first day in view.
      const first = reportedRef.current
      if (first !== null && pendingRef.current === null) {
        pendingRef.current = { kind: 'day', date: first, smooth: false }
      }
      dayWidthRef.current = width
      setDayWidth(width)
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
    // Days added before the first keep the view where it was, unseen.
    const shift = pending.kind === 'shift' ? pending.days : (pending.shift ?? 0)
    if (shift !== 0) {
      allowScroll(100)
      scroller.scrollLeft += shift * dayWidth
      viewRef.current = { left: scroller.scrollLeft, top: scroller.scrollTop }
    }
    if (pending.kind === 'day') {
      allowScroll(pending.smooth ? OWN_SMOOTH_SCROLL_MS : 100)
      scroller.scrollTo({
        left: dayIndex(range, pending.date) * dayWidth,
        behavior: pending.smooth ? 'smooth' : 'instant',
      })
    }
  }

  // A week in view or near it is glided to, loading the weeks on the way;
  // only one far off is jumped to.
  const showWeek = (date: string): void => {
    const index = dayIndex(range, date)
    const total = range.weeks * 7
    if (index >= 0 && index + DAYS_IN_VIEW <= total) {
      pendingRef.current = { kind: 'day', date, smooth: true }
      applyPending()
      return
    }
    const before = index < 7 ? Math.ceil((7 - index) / 7) : 0
    const after = index + 14 > total ? Math.ceil((index + 14 - total) / 7) : 0
    if (before + after <= MAX_GLIDE_WEEKS) {
      pendingRef.current = { kind: 'day', date, smooth: true, shift: before * 7 }
      setRange((current) => ({
        start: addDaysToIsoDate(current.start, -7 * before),
        weeks: current.weeks + before + after,
      }))
    } else {
      pendingRef.current = { kind: 'day', date, smooth: false }
      setRange(rangeAround(date))
    }
  }

  const edgeTargetRef = useRef<string | null>(null)
  useImperativeHandle(ref, () => ({
    showWeek: (date) => {
      edgeTargetRef.current = null
      showWeek(date)
    },
    pageFromEdge: (direction) => {
      const scroller = scrollerRef.current
      if (scroller === null || dayWidth === 0) {
        return
      }
      if (direction === 0) {
        edgeTargetRef.current = null
        allowScroll(100)
        scroller.scrollTo({ left: scroller.scrollLeft, behavior: 'instant' })
        return
      }
      if (google.loading || pendingRef.current !== null) {
        return
      }
      // One day on from the day the last step was gliding to, not from
      // wherever the glide has got to.
      const from =
        edgeTargetRef.current ??
        days[Math.min(Math.round(scroller.scrollLeft / dayWidth), days.length - 1)]
      if (from === undefined) {
        return
      }
      const target = addDaysToIsoDate(from, direction)
      edgeTargetRef.current = target
      showWeek(target)
    },
  }))

  // Runs after the days or their width change, so a shift or a jump lands on
  // the laid-out grid.
  useLayoutEffect(applyPending)

  // The calendar settles with a day at its left edge once the user stops
  // scrolling. Reflect does this rather than CSS scroll snapping: WebKit
  // keeps its own idea of the snap point last landed on, misses Reflect's
  // own scrolls, and snaps back to it at the next change of layout.
  const settleTimerRef = useRef<number | null>(null)
  useEffect(() => {
    return () => {
      if (settleTimerRef.current !== null) {
        window.clearTimeout(settleTimerRef.current)
      }
    }
  }, [])
  const settleOnDay = (): void => {
    settleTimerRef.current = null
    const scroller = scrollerRef.current
    if (scroller === null || dayWidth === 0 || pendingRef.current !== null) {
      return
    }
    if (pressRef.current?.dragging === true) {
      // Still held, as when dragging the scrollbar.
      settleTimerRef.current = window.setTimeout(settleOnDay, SETTLE_DELAY_MS)
      return
    }
    const target = Math.round(scroller.scrollLeft / dayWidth) * dayWidth
    if (Math.abs(target - scroller.scrollLeft) > 1) {
      allowScroll(OWN_SMOOTH_SCROLL_MS)
      scroller.scrollTo({ left: target, behavior: 'smooth' })
    }
  }

  const onScroll = (): void => {
    const scroller = scrollerRef.current
    if (scroller === null || dayWidth === 0 || keepView(scroller)) {
      return
    }
    if (settleTimerRef.current !== null) {
      window.clearTimeout(settleTimerRef.current)
    }
    settleTimerRef.current = window.setTimeout(settleOnDay, SETTLE_DELAY_MS)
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

  const googleActions = useGoogleEventActions()
  const create = useDragToCreate(days.length, dayWidth, GUTTER_WIDTH, googleActions.canWrite)
  const newShape = create.drawing ?? create.draft
  const newTimed = newShape?.kind === 'timed' ? newShape : null
  const newAllDay = newShape?.kind === 'allDay' ? newShape : null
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
        onWheel={() => allowScroll(USER_SCROLL_MS)}
        onKeyDown={(event) => {
          if (SCROLL_KEYS.has(event.key)) {
            allowScroll(USER_SCROLL_MS)
          }
        }}
        onTouchMove={() => allowScroll(USER_SCROLL_MS)}
        style={{ scrollPaddingLeft: GUTTER_WIDTH }}
        className="min-h-0 min-w-0 flex-1 overflow-auto"
      >
        <div style={{ width: GUTTER_WIDTH + days.length * dayWidth }}>
          <div className="sticky top-0 z-40 border-b border-border bg-surface">
            <div className="grid" style={columns}>
              <div className="sticky left-0 z-30 flex items-center bg-surface text-2xs text-text-muted">
                {AXIS_ZONES.map((zone) => (
                  <ZoneTag key={zone.code} zone={zone} />
                ))}
              </div>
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
              <div className="sticky left-0 z-30 bg-surface pl-2 pt-1.5 text-left text-2xs text-text-muted">
                All day
              </div>
              {/* Clipped below: rows of days scrolled out of view, which the
                  lane no longer makes room for, must not spill over the hours.
                  `clip`, not `hidden`, keeps titles sticky to the calendar. */}
              <div className="relative overflow-y-clip" style={{ gridColumn: '2 / -1' }}>
                {newAllDay === null ? null : (
                  <AllDayEventOverlay
                    left={newAllDay.first * dayWidth}
                    width={(newAllDay.last - newAllDay.first + 1) * dayWidth}
                    editing={create.draft?.kind === 'allDay'}
                    onCancel={create.clearDraft}
                    onSubmit={(title) => {
                      const first = days[newAllDay.first]
                      const last = days[newAllDay.last]
                      if (first !== undefined && last !== undefined) {
                        googleActions.create(
                          title,
                          {
                            start: timeOnDay(first, 0),
                            end: timeOnDay(addDaysToIsoDate(last, 1), 0),
                          },
                          true,
                        )
                      }
                      create.clearDraft()
                    }}
                  />
                )}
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
          <div className="relative grid" style={columns} {...create.handlers}>
            {newTimed === null ? null : (
              <TimedEventOverlay
                left={GUTTER_WIDTH + newTimed.day * dayWidth}
                width={dayWidth}
                time={newTimed.time}
                timeFormat={timeFormat}
                editing={create.draft?.kind === 'timed'}
                onCancel={create.clearDraft}
                onSubmit={(title) => {
                  const date = days[newTimed.day]
                  if (date !== undefined) {
                    googleActions.create(title, {
                      start: timeOnDay(date, newTimed.time.start),
                      end: timeOnDay(date, newTimed.time.end),
                    })
                  }
                  create.clearDraft()
                }}
              />
            )}
            <div
              aria-hidden
              className="sticky left-0 z-[35] bg-surface"
              style={{ height: HOUR_HEIGHT * 24 }}
            >
              {HOURS.map((hour) => (
                <div
                  key={hour}
                  style={{ top: hour * HOUR_HEIGHT }}
                  className="absolute inset-x-0 flex -translate-y-1/2 text-2xs tabular-nums text-text-muted"
                >
                  {AXIS_ZONES.map((zone) => (
                    <span key={zone.code} className="flex-1 text-center">
                      {zoneTimeLabel(
                        timeOnDay(firstVisibleDay, hour * 60),
                        zone.timeZone,
                        timeFormat,
                      )}
                    </span>
                  ))}
                </div>
              ))}
            </div>
            {days.map((date) => (
              <DayColumn
                key={date}
                date={date}
                nowMinutes={date === today ? nowMinutes : null}
                items={(shownItemsByDate.get(date) ?? NO_ITEMS).filter(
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
