import { useLayoutEffect, useRef, type ReactElement } from 'react'
import { useDraggable, useDroppable } from '@dnd-kit/core'
import { useDayEvents } from '@/lib/use-calendar.ts'
import { cn } from '@/lib/utils.ts'
import type { GoogleCalendarEvent } from '../google-calendar/lib/google-events.ts'
import { useGoogleEventActions } from '../google-calendar/use-google-event-actions.ts'
import { dragId, type DropTarget } from './lib/planner-dnd.ts'
import type { PlannerTask } from './lib/planner-task.ts'
import { rangeOnDay } from './lib/week-layout.ts'
import { barColorStyle, PLANNER_CARD_CLASS_NAME } from './planner-card-style.ts'
import { usePlanner } from './planner-context.ts'
import { TaskEventContent } from './planner-task-content.tsx'

interface AllDayChipProps {
  item: PlannerTask
  onOpen: (item: PlannerTask, openInNewWindow: boolean) => void
}

function AllDayChip({ item, onOpen }: AllDayChipProps): ReactElement {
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
      onClick={() => select({ key: item.key, remove: () => actions.remove(item) })}
      onDoubleClick={(event) => onOpen(item, event.metaKey || event.ctrlKey)}
      onKeyDown={(event) => {
        if (event.key === 'Enter' && event.target === event.currentTarget) {
          onOpen(item, event.metaKey || event.ctrlKey)
        }
        listeners?.onKeyDown?.(event)
      }}
      title={item.task.noteTitle}
      className={cn(
        PLANNER_CARD_CLASS_NAME,
        'touch-none pr-1.5 pl-3 text-xs leading-5 outline-none select-none focus-visible:ring-2 focus-visible:ring-ring/50',
        item.task.checked ? 'cursor-default' : 'cursor-grab',
        isDragging && 'opacity-40',
      )}
    >
      <TaskEventContent item={item} />
    </div>
  )
}

interface AllDayCellProps {
  date: string
  /**
   * The day's tasks that have a date but no time.
   */
  items: readonly PlannerTask[]
  /**
   * The shown week's Google Calendar events; the cell picks its own day's.
   */
  googleEvents: readonly GoogleCalendarEvent[]
  /** The colour tasks are drawn in: the default calendar's. */
  taskColor: string
  /**
   * How tall the lane's items are on the busiest day in view; every cell
   * takes that height so the lane fits the week shown.
   */
  contentHeight: number
  /** Reports how tall this day's items are, as they change. */
  onMeasure: (date: string, height: number) => void
  /**
   * Whether the task being dragged would land here.
   */
  isPreview: boolean
  onOpen: (item: PlannerTask, openInNewWindow: boolean) => void
}

/**
 * A day's all-day lane: tasks due that day without a time, and the day's
 * all-day Apple and Google Calendar events. Dropping a task here gives it just the date,
 * which is exactly Reflect's own due date.
 */
export function AllDayCell({
  date,
  items,
  googleEvents,
  taskColor,
  contentHeight,
  onMeasure,
  isPreview,
  onOpen,
}: AllDayCellProps): ReactElement {
  const data: DropTarget = { kind: 'allDay', date }
  const { setNodeRef } = useDroppable({ id: `allDay:${date}`, data })
  const events = useDayEvents(date).filter((event) => event.allDay)
  const { selectedKey, select } = usePlanner()
  const googleActions = useGoogleEventActions()
  const contentRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const content = contentRef.current
    if (content === null) {
      return
    }
    const observer = new ResizeObserver(() => onMeasure(date, content.offsetHeight))
    observer.observe(content)
    return () => observer.disconnect()
  }, [date, onMeasure])
  return (
    <div
      ref={setNodeRef}
      // The padding (2px a side) and the empty lane's 32px floor are added here.
      style={{ height: Math.max(contentHeight + 4, 32) }}
      className={cn(
        'overflow-hidden border-l border-border p-0.5 transition-[height] duration-150',
        isPreview && 'bg-accent/10',
      )}
    >
      <div ref={contentRef} className="flex flex-col gap-0.5">
        {events.map((event) => (
          <div
            key={`${event.id}:${event.startsAt}`}
            className="truncate rounded-md border border-border-strong bg-surface-sunken px-1.5 text-xs leading-5 font-medium text-text-secondary"
          >
            {event.title}
          </div>
        ))}
        {googleEvents
          .filter((event) => {
            return event.allDay && rangeOnDay(event.startsAt, event.endsAt, date) !== null
          })
          .map((event) => (
            <div
              key={event.id}
              data-planner-selectable
              data-selected={selectedKey === `google:${event.id}` ? 'true' : undefined}
              onClick={(click) => {
                select({
                  key: `google:${event.id}`,
                  remove:
                    googleActions.canWrite && event.editable
                      ? () => googleActions.remove(event)
                      : undefined,
                  event,
                  anchor: click.currentTarget,
                })
              }}
              style={barColorStyle(event.color)}
              className={cn(
                PLANNER_CARD_CLASS_NAME,
                'relative cursor-default truncate pr-1.5 pl-3 text-xs leading-5 font-medium',
                event.done && 'line-through opacity-60',
              )}
            >
              {event.title}
            </div>
          ))}
        {items.map((item) => (
          <div key={item.key} style={barColorStyle(taskColor)}>
            <AllDayChip item={item} onOpen={onOpen} />
          </div>
        ))}
      </div>
    </div>
  )
}
