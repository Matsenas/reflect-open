import { useState, type PointerEvent } from 'react'
import type { TimeRange } from './lib/task-schedule.ts'
import { HOUR_HEIGHT } from './lib/week-layout.ts'

const SNAP_MINUTES = 15
/** How far the pointer must travel before a press becomes a drag. */
const DRAG_THRESHOLD = 6

/**
 * An event being made on the calendar: a time on one day, or (across
 * several days) all-day from the `first` to the `last` day, as indexes
 * into the loaded days.
 */
export type NewEventShape =
  | { readonly kind: 'timed'; readonly day: number; readonly time: TimeRange }
  | { readonly kind: 'allDay'; readonly first: number; readonly last: number }

interface Press {
  readonly anchorDay: number
  readonly anchorMinute: number
  readonly startY: number
  readonly day: number
  readonly minute: number
  readonly moved: boolean
}

function shapeOf(press: Press): NewEventShape {
  if (press.day !== press.anchorDay) {
    return {
      kind: 'allDay',
      first: Math.min(press.day, press.anchorDay),
      last: Math.max(press.day, press.anchorDay),
    }
  }
  const low = Math.min(press.anchorMinute, press.minute)
  const high = Math.max(press.anchorMinute, press.minute)
  const start = Math.floor(low / SNAP_MINUTES) * SNAP_MINUTES
  const end = Math.min(
    Math.max(Math.ceil(high / SNAP_MINUTES) * SNAP_MINUTES, start + SNAP_MINUTES),
    24 * 60,
  )
  return {
    kind: 'timed',
    day: press.day,
    time: { start: Math.min(start, end - SNAP_MINUTES), end },
  }
}

export interface DragToCreate {
  /** The event the pointer is drawing, while it draws. */
  readonly drawing: NewEventShape | null
  /** The drawn event waiting for its title. */
  readonly draft: NewEventShape | null
  readonly clearDraft: () => void
  readonly handlers: {
    readonly onPointerDown: (event: PointerEvent<HTMLElement>) => void
    readonly onPointerMove: (event: PointerEvent<HTMLElement>) => void
    readonly onPointerUp: () => void
    readonly onPointerCancel: () => void
  }
}

/**
 * Draw a new event by pressing on an empty part of the calendar and
 * dragging: up or down for its time, across days for an all-day event over
 * them. A press that does not move draws nothing. `gutter` is the width of
 * the hour axis left of the first day.
 */
export function useDragToCreate(
  dayCount: number,
  dayWidth: number,
  gutter: number,
  enabled: boolean,
): DragToCreate {
  const [press, setPress] = useState<Press | null>(null)
  const [draft, setDraft] = useState<NewEventShape | null>(null)

  const pointAt = (event: PointerEvent<HTMLElement>): { day: number; minute: number } => {
    const box = event.currentTarget.getBoundingClientRect()
    const day = Math.floor((event.clientX - box.left - gutter) / Math.max(dayWidth, 1))
    const minute = ((event.clientY - box.top) / HOUR_HEIGHT) * 60
    return {
      day: Math.min(Math.max(day, 0), dayCount - 1),
      minute: Math.min(Math.max(minute, 0), 24 * 60),
    }
  }

  return {
    drawing: press?.moved === true ? shapeOf(press) : null,
    draft,
    clearDraft: () => setDraft(null),
    handlers: {
      onPointerDown: (event) => {
        // Only an empty slot, never a block in it.
        const target = event.target
        if (
          !enabled ||
          event.button !== 0 ||
          !(target instanceof HTMLElement) ||
          target.dataset['plannerColumn'] === undefined
        ) {
          return
        }
        const point = pointAt(event)
        setDraft(null)
        setPress({
          anchorDay: point.day,
          anchorMinute: point.minute,
          startY: event.clientY,
          day: point.day,
          minute: point.minute,
          moved: false,
        })
      },
      onPointerMove: (event) => {
        if (press === null) {
          return
        }
        if (event.buttons === 0) {
          // Let go somewhere the calendar did not hear.
          setPress(null)
          return
        }
        const point = pointAt(event)
        const moved =
          press.moved ||
          point.day !== press.anchorDay ||
          Math.abs(event.clientY - press.startY) > DRAG_THRESHOLD
        if (moved && !press.moved) {
          // Held only once it is a drag, so a double click still reaches the day.
          event.currentTarget.setPointerCapture(event.pointerId)
        }
        setPress({ ...press, day: point.day, minute: point.minute, moved })
      },
      onPointerUp: () => {
        if (press?.moved === true) {
          setDraft(shapeOf(press))
        }
        setPress(null)
      },
      onPointerCancel: () => setPress(null),
    },
  }
}
