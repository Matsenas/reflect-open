import {
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
  type ReactElement,
} from 'react'
import { useDraggable, useDroppable } from '@dnd-kit/core'
import { addDaysToIsoDate } from '@reflect/utils'
import { cn } from '@/lib/utils.ts'
import { asksBeforeChange, EventChangeConfirm } from '../google-calendar/event-change-confirm.tsx'
import type { EditScope } from '../google-calendar/lib/google-event-edit.ts'
import type { GoogleCalendarEvent } from '../google-calendar/lib/google-events.ts'
import { allDayTimes, useGoogleEventActions } from '../google-calendar/use-google-event-actions.ts'
import { daysBetween, layoutAllDay, localIsoDate, type DaySpan } from './lib/all-day-layout.ts'
import { dragId, type DropTarget } from './lib/planner-dnd.ts'
import type { PlannerTask } from './lib/planner-task.ts'
import { barColorStyle, PLANNER_CARD_CLASS_NAME } from './planner-card-style.ts'
import { usePlanner } from './planner-context.ts'
import { TaskEventContent } from './planner-task-content.tsx'

/** One row of the lane: a 20px item and the 2px gap under it. */
const ROW_HEIGHT = 22
const LANE_PADDING = 2
const MIN_LANE_HEIGHT = 32

interface AllDayLaneProps {
  /** The loaded days, in order. */
  days: readonly string[]
  dayWidth: number
  /** The first day in view: the lane is as tall as that week needs. */
  firstVisibleDay: string
  /** The days' tasks that have a date and no time. */
  tasksByDate: ReadonlyMap<string, readonly PlannerTask[]>
  googleEvents: readonly GoogleCalendarEvent[]
  /** The colour tasks are drawn in: the default calendar's. */
  taskColor: string
  /** The day a dragged task would land on as an all-day item. */
  previewDate: string | null
  /** The Google event behind each task that has one, by task key. */
  taskEvents: ReadonlyMap<string, GoogleCalendarEvent>
  onOpen: (item: PlannerTask, openInNewWindow: boolean) => void
}

type LaneItem =
  | { readonly kind: 'event'; readonly span: DaySpan; readonly event: GoogleCalendarEvent }
  | { readonly kind: 'task'; readonly span: DaySpan; readonly item: PlannerTask }

function DayDrop({
  date,
  index,
  width,
  isPreview,
}: {
  date: string
  index: number
  width: number
  isPreview: boolean
}): ReactElement {
  const data: DropTarget = { kind: 'allDay', date }
  const { setNodeRef } = useDroppable({ id: `allDay:${date}`, data })
  return (
    <div
      ref={setNodeRef}
      style={{ left: index * width, width }}
      className={cn('absolute inset-y-0 border-l border-border', isPreview && 'bg-accent/10')}
    />
  )
}

function placeStyle(span: DaySpan, lane: number, dayWidth: number): CSSProperties {
  return {
    left: span.start * dayWidth + 2,
    width: (span.end - span.start) * dayWidth - 4,
    top: LANE_PADDING + lane * ROW_HEIGHT,
  }
}

interface TaskChipProps {
  item: PlannerTask
  event: GoogleCalendarEvent | undefined
  style: CSSProperties
  onOpen: (item: PlannerTask, openInNewWindow: boolean) => void
}

function TaskChip({ item, event, style, onOpen }: TaskChipProps): ReactElement {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: dragId('calendar', item.key),
    disabled: item.task.checked,
  })
  const { selectedKey, select, actions } = usePlanner()
  return (
    <div
      ref={setNodeRef}
      {...attributes}
      {...listeners}
      data-planner-selectable
      data-selected={selectedKey === item.key ? 'true' : undefined}
      onClick={(click) => {
        select({
          key: item.key,
          remove: () => actions.remove(item),
          ...(event === undefined ? {} : { event, anchor: click.currentTarget, task: item }),
        })
      }}
      onDoubleClick={(click) => onOpen(item, click.metaKey || click.ctrlKey)}
      onKeyDown={(key) => {
        if (key.key === 'Enter' && key.target === key.currentTarget) {
          onOpen(item, key.metaKey || key.ctrlKey)
        }
        listeners?.onKeyDown?.(key)
      }}
      title={item.task.noteTitle}
      style={style}
      className={cn(
        PLANNER_CARD_CLASS_NAME,
        'absolute h-5 touch-none overflow-hidden pr-1.5 pl-3 text-xs leading-5 outline-none select-none focus-visible:ring-2 focus-visible:ring-ring/50',
        item.task.checked ? 'cursor-default' : 'cursor-grab',
        isDragging && 'opacity-40',
      )}
    >
      <TaskEventContent item={item} />
    </div>
  )
}

interface EventBarProps {
  event: GoogleCalendarEvent
  span: DaySpan
  lane: number
  days: readonly string[]
  dayWidth: number
}

/**
 * A Google all-day event across its days. Its title stays at the left edge
 * of the calendar while the start of the bar is scrolled out of view, and an
 * editable bar stretches from either end.
 */
function EventBar({ event, span, lane, days, dayWidth }: EventBarProps): ReactElement {
  const { selectedKey, select } = usePlanner()
  const actions = useGoogleEventActions()
  const [resizing, setResizing] = useState<{ edge: 'start' | 'end'; span: DaySpan } | null>(null)
  const [pending, setPending] = useState<{ start: string; end: string } | null>(null)
  // The click that ends a resize does not open the event.
  const resizedRef = useRef(false)
  const key = `google:${event.id}`
  const resizable = actions.canWrite && event.editable
  const shown = resizing?.span ?? span

  const dayAt = (pointer: PointerEvent<HTMLDivElement>): number => {
    const lane = pointer.currentTarget.closest('[data-all-day-lane]')
    const left = lane?.getBoundingClientRect().left ?? 0
    return Math.min(Math.max(Math.floor((pointer.clientX - left) / dayWidth), 0), days.length - 1)
  }
  const commit = (start: string, end: string, scope: EditScope, notify: boolean): void => {
    actions.reschedule(event, allDayTimes(start, end), scope, notify)
  }
  const finish = (): void => {
    // Cleared after the click that follows the release, wherever it lands.
    window.setTimeout(() => {
      resizedRef.current = false
    }, 0)
    const result = resizing
    setResizing(null)
    if (result === null || (result.span.start === span.start && result.span.end === span.end)) {
      return
    }
    // A side scrolled out of the loaded days keeps its own date.
    const first = days[0] ?? localIsoDate(event.startsAt)
    const start =
      result.edge === 'start'
        ? addDaysToIsoDate(first, result.span.start)
        : localIsoDate(event.startsAt)
    const end =
      result.edge === 'end' ? addDaysToIsoDate(first, result.span.end) : localIsoDate(event.endsAt)
    if (asksBeforeChange(event)) {
      // The question stands alone, without an event's details beside it.
      select(null)
      setPending({ start, end })
    } else {
      commit(start, end, 'this', false)
    }
  }
  const handle = (edge: 'start' | 'end'): ReactElement => (
    <div
      aria-hidden
      onClick={(click) => click.stopPropagation()}
      onPointerDown={(down) => {
        down.stopPropagation()
        down.currentTarget.setPointerCapture(down.pointerId)
        resizedRef.current = true
        setResizing({ edge, span })
      }}
      onPointerMove={(move) => {
        if (resizing === null) {
          return
        }
        const day = dayAt(move)
        setResizing({
          edge,
          span:
            edge === 'start'
              ? { ...span, start: Math.min(day, span.end - 1) }
              : { ...span, end: Math.max(day + 1, span.start + 1) },
        })
      }}
      onPointerUp={finish}
      onPointerCancel={() => setResizing(null)}
      className={cn(
        'absolute inset-y-0 z-10 w-1.5 cursor-ew-resize',
        edge === 'start' ? 'left-0' : 'right-0',
      )}
    />
  )
  return (
    <>
      <div
        data-planner-selectable
        data-selected={selectedKey === key ? 'true' : undefined}
        onClick={(click) => {
          if (resizedRef.current) {
            resizedRef.current = false
            return
          }
          select({
            key,
            remove: resizable ? () => actions.remove(event) : undefined,
            event,
            anchor: click.currentTarget,
          })
        }}
        title={event.title}
        style={{ ...placeStyle(shown, lane, dayWidth), ...barColorStyle(event.color) }}
        className={cn(
          PLANNER_CARD_CLASS_NAME,
          // `overflow-clip`, not `hidden`: the title's sticky position needs
          // the calendar, not the bar, to be what scrolls.
          'absolute h-5 cursor-default overflow-clip pr-1.5 pl-3 text-xs leading-5 font-medium select-none',
          resizing !== null && 'z-20 shadow-md',
        )}
      >
        <span
          className={cn(
            'sticky left-[96px] inline-block max-w-full truncate align-top',
            event.done && 'line-through opacity-60',
          )}
        >
          {event.title}
        </span>
        {resizable ? handle('start') : null}
        {resizable ? handle('end') : null}
      </div>
      {pending === null ? null : (
        <EventChangeConfirm
          event={event}
          onCancel={() => setPending(null)}
          onConfirm={(scope, notify) => {
            commit(pending.start, pending.end, scope, notify)
            setPending(null)
          }}
        />
      )}
    </>
  )
}

/**
 * The all-day lane over the calendar: each item takes a row across its days,
 * so an event of several days is one bar, and the lane is as tall as the
 * busiest week in view. Dropping a task on a day gives it just that date.
 */
export function AllDayLane({
  days,
  dayWidth,
  firstVisibleDay,
  tasksByDate,
  googleEvents,
  taskColor,
  previewDate,
  taskEvents,
  onOpen,
}: AllDayLaneProps): ReactElement {
  const items = useMemo(() => {
    const first = days[0]
    if (first === undefined) {
      return []
    }
    const laneItems: LaneItem[] = []
    for (const event of googleEvents) {
      if (!event.allDay) {
        continue
      }
      const start = daysBetween(first, localIsoDate(event.startsAt))
      const end = Math.max(daysBetween(first, localIsoDate(event.endsAt)), start + 1)
      if (end > 0 && start < days.length) {
        const span = {
          key: `google:${event.id}`,
          start: Math.max(start, 0),
          end: Math.min(end, days.length),
        }
        laneItems.push({ kind: 'event', span, event })
      }
    }
    for (const [index, date] of days.entries()) {
      for (const item of tasksByDate.get(date) ?? []) {
        laneItems.push({
          kind: 'task',
          span: { key: item.key, start: index, end: index + 1 },
          item,
        })
      }
    }
    return laneItems
  }, [days, googleEvents, tasksByDate])
  const layout = useMemo(() => layoutAllDay(items.map((entry) => entry.span)), [items])
  const first = days[0] === undefined ? 0 : daysBetween(days[0], firstVisibleDay)
  const rows = layout.rowsIn(first, first + 7)
  const height = Math.max(rows * ROW_HEIGHT + LANE_PADDING * 2, MIN_LANE_HEIGHT)
  return (
    <div
      data-all-day-lane
      style={{ height, width: days.length * dayWidth }}
      className="relative transition-[height] duration-150"
    >
      {days.map((date, index) => (
        <DayDrop
          key={date}
          date={date}
          index={index}
          width={dayWidth}
          isPreview={previewDate === date}
        />
      ))}
      {items.map((entry) => {
        const lane = layout.lanes.get(entry.span.key) ?? 0
        return entry.kind === 'event' ? (
          <EventBar
            key={entry.span.key}
            event={entry.event}
            span={entry.span}
            lane={lane}
            days={days}
            dayWidth={dayWidth}
          />
        ) : (
          <TaskChip
            key={entry.span.key}
            item={entry.item}
            event={taskEvents.get(entry.item.key)}
            style={{ ...placeStyle(entry.span, lane, dayWidth), ...barColorStyle(taskColor) }}
            onOpen={onOpen}
          />
        )
      })}
    </div>
  )
}
