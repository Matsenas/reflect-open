import { addDaysToIsoDate } from '@reflect/utils'
import type { EventOperation } from '../../google-calendar/lib/google-event-edit.ts'
import {
  DONE_PROPERTY,
  NO_REMINDERS,
  TASK_NOTE_PROPERTY,
  TASK_PROPERTY,
  timeOnDay,
  type GoogleCalendarEvent,
} from '../../google-calendar/lib/google-events.ts'
import { localIsoDate } from './all-day-layout.ts'
import { plainTaskTitle, type PlannerTask } from './planner-task.ts'
import type { TimeRange } from './task-schedule.ts'

/**
 * What a task on the calendar should look like as a Google event. Its
 * time is the event's to keep; one written in the note is a request to move
 * the event there, after which the note drops it.
 */
export interface TaskEventTarget {
  readonly key: string
  readonly title: string
  /** The note the task sits in. */
  readonly note: string
  readonly date: string
  readonly time: TimeRange | null
  readonly done: boolean
}

export function taskEventTarget(item: PlannerTask): TaskEventTarget | null {
  if (item.schedule === null) {
    return null
  }
  const title = plainTaskTitle(item.title)
  return {
    key: item.key,
    title: title === '' ? 'Untitled task' : title,
    note: item.task.notePath,
    date: item.schedule.date,
    time: item.schedule.time,
    done: item.task.checked,
  }
}

export interface TaskEventSync {
  /** The event that stands for each task, by task key. */
  readonly pairs: ReadonlyMap<string, GoogleCalendarEvent>
  /** The calls that bring the events in line with the tasks. */
  readonly operations: readonly EventOperation[]
  /**
   * Tasks with a time still written in their note whose event already holds
   * it: the note can let go of the time.
   */
  readonly settled: readonly string[]
}

export interface TaskEventSyncOptions {
  /** The calendar new events go to. */
  readonly calendarId: string
  /**
   * Whether events left without a task may go: only once every task has
   * loaded, so a half-read graph never empties the calendar.
   */
  readonly allowDeletes: boolean
}

function isOnDay(event: GoogleCalendarEvent, date: string): boolean {
  return localIsoDate(event.startsAt) === date
}

function minutesOfDay(epochMs: number): number {
  const time = new Date(epochMs)
  return time.getHours() * 60 + time.getMinutes()
}

/**
 * The time of day an event gives its task: null for an all-day event, else
 * from its start, for as long as it lasts, within the day.
 */
export function eventTimeOfDay(event: GoogleCalendarEvent): TimeRange | null {
  if (event.allDay) {
    return null
  }
  const start = minutesOfDay(event.startsAt)
  const length = Math.round((event.endsAt - event.startsAt) / 60_000)
  return { start, end: Math.min(start + Math.max(length, 15), 24 * 60) }
}

/**
 * Whether the event sits where the task says. A task with no time written
 * leaves the time to its event, so only the day counts.
 */
function timesMatch(event: GoogleCalendarEvent, target: TaskEventTarget): boolean {
  if (target.time === null) {
    return isOnDay(event, target.date)
  }
  return (
    !event.allDay &&
    event.startsAt === timeOnDay(target.date, target.time.start) &&
    event.endsAt === timeOnDay(target.date, target.time.end)
  )
}

/**
 * The start and end Google needs for an event on `date` at `time`, all-day
 * when `time` is null. `clear` drops the other kind, for an update.
 */
export function taskEventTimes(
  date: string,
  time: TimeRange | null,
  clear: boolean,
): Record<string, unknown> {
  if (time === null) {
    const extra = clear ? { dateTime: null, timeZone: null } : {}
    return {
      start: { date, ...extra },
      end: { date: addDaysToIsoDate(date, 1), ...extra },
    }
  }
  const extra = clear ? { date: null } : {}
  return {
    start: { dateTime: new Date(timeOnDay(date, time.start)).toISOString(), ...extra },
    end: { dateTime: new Date(timeOnDay(date, time.end)).toISOString(), ...extra },
  }
}

/** Where the event should go: the task's time, else its own on the task's day. */
function wantedTimes(event: GoogleCalendarEvent, target: TaskEventTarget): Record<string, unknown> {
  return taskEventTimes(target.date, target.time ?? eventTimeOfDay(event), true)
}

function privateProperties(target: TaskEventTarget): Record<string, string> {
  return {
    [TASK_PROPERTY]: '1',
    [TASK_NOTE_PROPERTY]: target.note,
    [DONE_PROPERTY]: target.done ? 'true' : 'false',
  }
}

/**
 * The changes `event` needs to match `target`, or null when it does.
 */
function patchBody(
  event: GoogleCalendarEvent,
  target: TaskEventTarget,
): Record<string, unknown> | null {
  const body: Record<string, unknown> = {}
  if (event.title !== target.title) {
    body['summary'] = target.title
  }
  if (!timesMatch(event, target)) {
    Object.assign(body, wantedTimes(event, target))
  }
  if (event.done !== target.done || event.taskNote !== target.note) {
    body['extendedProperties'] = { private: privateProperties(target) }
  }
  return Object.keys(body).length === 0 ? null : body
}

/**
 * The ways a task and an event may belong together, most certain first: the
 * same title in the same note on the same day, down to a renamed task that
 * kept its note, day and time.
 */
type Matcher = (event: GoogleCalendarEvent, target: TaskEventTarget) => boolean

const MATCHERS: readonly Matcher[] = [
  (event, target) => {
    return (
      event.title === target.title && event.taskNote === target.note && isOnDay(event, target.date)
    )
  },
  (event, target) => event.title === target.title && isOnDay(event, target.date),
  (event, target) => event.title === target.title && event.taskNote === target.note,
  (event, target) => event.title === target.title,
  (event, target) => event.taskNote === target.note && timesMatch(event, target),
]

/**
 * Pair each task on the calendar with the event Reflect keeps for it, and
 * plan the calls that make the events match: a new event for a task without
 * one, an update for one that changed, and, when allowed, the removal of an
 * event whose task is gone. Nothing is stored to pair them; an event carries
 * its task's note, and the title and day do the rest.
 */
export function planTaskEventSync(
  targets: readonly TaskEventTarget[],
  events: readonly GoogleCalendarEvent[],
  options: TaskEventSyncOptions,
): TaskEventSync {
  const unpairedEvents = new Set(events)
  const pairs = new Map<string, GoogleCalendarEvent>()
  const matched: Array<[TaskEventTarget, GoogleCalendarEvent]> = []
  for (const matches of MATCHERS) {
    for (const target of targets) {
      if (pairs.has(target.key)) {
        continue
      }
      const event = [...unpairedEvents].find((candidate) => matches(candidate, target))
      if (event !== undefined) {
        unpairedEvents.delete(event)
        pairs.set(target.key, event)
        matched.push([target, event])
      }
    }
  }
  const unpairedTargets = targets.filter((target) => !pairs.has(target.key))
  const operations: EventOperation[] = []
  for (const [target, event] of matched) {
    const body = patchBody(event, target)
    if (body !== null) {
      operations.push({
        kind: 'patch',
        calendarId: event.calendarId,
        eventId: event.eventId,
        body,
        sendUpdates: 'none',
        conference: false,
      })
    }
  }
  for (const target of unpairedTargets) {
    operations.push({
      kind: 'insert',
      calendarId: options.calendarId,
      body: {
        summary: target.title,
        ...taskEventTimes(target.date, target.time, false),
        // A day's to-do does not make the user look busy; a timed one does.
        transparency: target.time === null ? 'transparent' : 'opaque',
        reminders: NO_REMINDERS,
        extendedProperties: { private: privateProperties(target) },
      },
      sendUpdates: 'none',
      conference: false,
    })
  }
  if (options.allowDeletes) {
    for (const event of unpairedEvents) {
      operations.push({
        kind: 'delete',
        calendarId: event.calendarId,
        eventId: event.eventId,
        sendUpdates: 'none',
      })
    }
  }
  const settled = matched
    .filter(([target, event]) => target.time !== null && timesMatch(event, target))
    .map(([target]) => target.key)
  return { pairs, operations, settled }
}
