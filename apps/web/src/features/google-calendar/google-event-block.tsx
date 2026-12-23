import { useRef, useState, type PointerEvent, type ReactElement } from 'react'
import { cn } from '@/lib/utils.ts'
import type { TimeRange } from '../task-planner/lib/task-schedule.ts'
import {
  formatMinutes,
  HOUR_HEIGHT,
  minutesToOffset,
  rangeAtOffset,
  resizeToOffset,
  FULL_LANE,
  laneStyle,
  type BlockLane,
} from '../task-planner/lib/week-layout.ts'
import { barColorStyle, PLANNER_CARD_CLASS_NAME } from '../task-planner/planner-card-style.ts'

interface GoogleEventBlockProps {
  title: string
  /** The event's block on this day, in minutes of the day. */
  time: TimeRange
  lane: BlockLane
  timeFormat: '12h' | '24h'
  /** The calendar's colour as `#rrggbb`, drawn as the leading bar. */
  color: string | null
  /** Whether the block can be dragged to another slot and resized. */
  editable: boolean
  /** The block was dropped on `date` at `time`, or resized to it. */
  onChange: (date: string, time: TimeRange) => void
  /** The block was dropped on `date` in the all-day lane. */
  onAllDay: (date: string) => void
  /** Whether the block is the planner's selected item. */
  selected: boolean
  /** The block was clicked. */
  onSelect: (block: HTMLElement) => void
  /** Whether the user ticked the event done. */
  done: boolean
  /** Where it takes place, shown under the time when there is room. */
  location: string | null
}

interface Press {
  readonly mode: 'move' | 'resize'
  readonly x: number
  readonly y: number
}

interface Gesture {
  readonly date: string
  readonly time: TimeRange
  /** How far the target day column is from this one, in pixels. */
  readonly shiftX: number
  /** Held over the all-day lane: the day it would become all-day on. */
  readonly allDay: boolean
}

const MIN_BLOCK_HEIGHT = 18
/** Pointer travel before a press becomes a move, so a click stays a click. */
const DRAG_THRESHOLD = 4

function columnOf(element: Element): HTMLElement | null {
  const column = element.closest('[data-planner-column]')
  return column instanceof HTMLElement ? column : null
}

/** Whether the pointer is over the all-day lane above the hours. */
function isOverAllDayLane(x: number, y: number): boolean {
  return document.elementsFromPoint(x, y).some((element) => {
    return element.closest('[data-all-day-lane]') !== null
  })
}

/** The day column under `x`, whatever the height. */
function columnAtX(x: number): HTMLElement | null {
  for (const element of document.querySelectorAll<HTMLElement>('[data-planner-column]')) {
    const box = element.getBoundingClientRect()
    if (x >= box.left && x < box.right) {
      return element
    }
  }
  return null
}

function columnAt(x: number, y: number): HTMLElement | null {
  for (const element of document.elementsFromPoint(x, y)) {
    if (element instanceof HTMLElement && element.dataset['plannerColumn'] !== undefined) {
      return element
    }
  }
  return null
}

/**
 * A Google Calendar event on the week grid. Click to select it. When editable, drag the block to
 * another slot or day, or drag its bottom edge to change its length; either
 * one updates the event in Google Calendar.
 */
export function GoogleEventBlock({
  title,
  time,
  lane,
  timeFormat,
  color,
  editable,
  onChange,
  onAllDay,
  selected,
  onSelect,
  done,
  location,
}: GoogleEventBlockProps): ReactElement {
  const pressRef = useRef<Press | null>(null)
  // The click that ends a drag or resize does not open the event.
  const draggedRef = useRef(false)
  const [gesture, setGesture] = useState<Gesture | null>(null)
  const shown = gesture?.time ?? time

  const startPress = (event: PointerEvent<HTMLDivElement>, mode: Press['mode']): void => {
    if (!editable || event.button !== 0) {
      return
    }
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    pressRef.current = { mode, x: event.clientX, y: event.clientY }
  }

  const track = (event: PointerEvent<HTMLDivElement>): void => {
    const press = pressRef.current
    const home = columnOf(event.currentTarget)
    const homeDate = home?.dataset['plannerColumn']
    if (press === null || home === null || homeDate === undefined) {
      return
    }
    if (press.mode === 'resize') {
      const offset = event.clientY - home.getBoundingClientRect().top
      setGesture({
        date: homeDate,
        time: resizeToOffset(time, offset),
        shiftX: 0,
        allDay: false,
      })
      return
    }
    const travel = Math.hypot(event.clientX - press.x, event.clientY - press.y)
    if (gesture === null && travel < DRAG_THRESHOLD) {
      return
    }
    if (isOverAllDayLane(event.clientX, event.clientY)) {
      // Over the all-day lane: it stays at its time, faded, until dropped.
      const day = columnAtX(event.clientX) ?? home
      setGesture({
        date: day.dataset['plannerColumn'] ?? homeDate,
        time,
        shiftX: day.getBoundingClientRect().left - home.getBoundingClientRect().left,
        allDay: true,
      })
      return
    }
    const target = columnAt(event.clientX, event.clientY) ?? home
    const movedMinutes = ((event.clientY - press.y) / HOUR_HEIGHT) * 60
    setGesture({
      date: target.dataset['plannerColumn'] ?? homeDate,
      time: rangeAtOffset(minutesToOffset(time.start + movedMinutes), time.end - time.start),
      shiftX: target.getBoundingClientRect().left - home.getBoundingClientRect().left,
      allDay: false,
    })
  }

  const finish = (commit: boolean): void => {
    const press = pressRef.current
    pressRef.current = null
    setGesture(null)
    if (gesture !== null) {
      // Cleared after the click that follows the release, wherever it lands.
      draggedRef.current = true
      window.setTimeout(() => {
        draggedRef.current = false
      }, 0)
    }
    if (!commit || press === null || gesture === null) {
      return
    }
    if (gesture.allDay) {
      onAllDay(gesture.date)
      return
    }
    const moved =
      gesture.shiftX !== 0 || gesture.time.start !== time.start || gesture.time.end !== time.end
    if (moved) {
      onChange(gesture.date, gesture.time)
    }
  }

  const height = Math.max(minutesToOffset(shown.end - shown.start) - 2, MIN_BLOCK_HEIGHT)
  const moving = gesture !== null
  return (
    <div
      onPointerDown={(event) => startPress(event, 'move')}
      onPointerMove={track}
      onPointerUp={() => finish(true)}
      onPointerCancel={() => finish(false)}
      onClick={(click) => {
        if (draggedRef.current) {
          draggedRef.current = false
          return
        }
        onSelect(click.currentTarget)
      }}
      data-planner-selectable
      data-selected={selected ? 'true' : undefined}
      title={title}
      style={{
        top: minutesToOffset(shown.start) + 1,
        height,
        // A block being moved takes its target column's full width.
        ...laneStyle(moving ? FULL_LANE : lane),
        ...(moving ? { zIndex: 30 } : {}),
        transform: moving ? `translateX(${gesture.shiftX}px)` : undefined,
        ...barColorStyle(color),
      }}
      className={cn(
        PLANNER_CARD_CLASS_NAME,
        'absolute touch-none overflow-hidden py-0.5 pr-1.5 pl-3 text-xs leading-5 select-none',
        editable ? 'cursor-grab' : 'cursor-default',
        lane.layer > 0 && !moving && 'outline-1 outline-surface',
        moving && 'cursor-grabbing shadow-md',
        gesture?.allDay === true && 'opacity-50',
      )}
    >
      <div className={cn('truncate font-medium', done && 'line-through opacity-60')}>{title}</div>
      {height >= 40 ? (
        <div className="truncate text-[11px] leading-4 tabular-nums text-text-muted">
          {gesture?.allDay === true
            ? 'All day'
            : `${formatMinutes(shown.start, timeFormat)} – ${formatMinutes(shown.end, timeFormat)}`}
        </div>
      ) : null}
      {location !== null && height >= 58 ? (
        <div className="truncate text-[11px] leading-4 text-text-muted">{location}</div>
      ) : null}
      {editable ? (
        <div
          aria-hidden
          onPointerDown={(event) => startPress(event, 'resize')}
          className="absolute inset-x-0 bottom-0 h-1.5 cursor-ns-resize"
        />
      ) : null}
    </div>
  )
}
