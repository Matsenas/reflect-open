import { useState, type ReactElement } from 'react'
import { focusWithoutScrolling } from '@/lib/focus-without-scrolling.ts'
import { NewGoogleEventDraft } from '../google-calendar/new-google-event-draft.tsx'
import type { TimeRange } from './lib/task-schedule.ts'
import { formatMinutes, HOUR_HEIGHT, minutesToOffset } from './lib/week-layout.ts'

interface TimedOverlayProps {
  /** The day column's left edge in the calendar. */
  left: number
  width: number
  time: TimeRange
  timeFormat: '12h' | '24h'
  /** Taking a title; otherwise only the outline being drawn. */
  editing: boolean
  onSubmit: (title: string) => void
  onCancel: () => void
}

/**
 * A timed event being drawn on a day, then named.
 */
export function TimedEventOverlay({
  left,
  width,
  time,
  timeFormat,
  editing,
  onSubmit,
  onCancel,
}: TimedOverlayProps): ReactElement {
  return (
    <div
      className="pointer-events-none absolute top-0 z-30 [&>*]:pointer-events-auto"
      style={{ left, width, height: HOUR_HEIGHT * 24 }}
    >
      {editing ? (
        <NewGoogleEventDraft
          time={time}
          timeFormat={timeFormat}
          onSubmit={onSubmit}
          onCancel={onCancel}
        />
      ) : (
        <div
          style={{
            top: minutesToOffset(time.start) + 1,
            height: minutesToOffset(time.end - time.start) - 2,
          }}
          className="absolute inset-x-0.5 rounded-md border border-accent bg-accent/15 px-1.5 py-0.5 text-[11px] leading-4 tabular-nums text-text-muted"
        >
          {formatMinutes(time.start, timeFormat)} – {formatMinutes(time.end, timeFormat)}
        </div>
      )}
    </div>
  )
}

interface AllDayOverlayProps {
  left: number
  width: number
  editing: boolean
  onSubmit: (title: string) => void
  onCancel: () => void
}

/**
 * An all-day event being drawn across days in the all-day lane, then named.
 */
export function AllDayEventOverlay({
  left,
  width,
  editing,
  onSubmit,
  onCancel,
}: AllDayOverlayProps): ReactElement {
  const [title, setTitle] = useState('')
  return (
    <div
      style={{ left: left + 2, width: width - 4 }}
      className="absolute top-0.5 z-30 flex h-5 items-center rounded-md border border-accent bg-surface px-1.5 text-xs shadow-md"
    >
      {editing ? (
        <input
          // Focused without scrolling: the calendar must not move under it.
          ref={focusWithoutScrolling}
          value={title}
          aria-label="New all-day Google Calendar event"
          placeholder="New all-day event"
          onChange={(event) => setTitle(event.target.value)}
          onBlur={onCancel}
          onKeyDown={(event) => {
            event.stopPropagation()
            if (event.key === 'Escape') {
              onCancel()
            } else if (event.key === 'Enter' && title.trim() !== '') {
              onSubmit(title.trim())
            }
          }}
          className="w-full bg-transparent font-medium text-text outline-none placeholder:text-text-muted"
        />
      ) : null}
    </div>
  )
}
