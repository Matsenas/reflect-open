import { addDaysToIsoDate } from '@reflect/utils'
import type { EventOperation } from '../../google-calendar/lib/google-event-edit.ts'
import {
  DONE_PROPERTY,
  TASK_NOTE_PROPERTY,
  TASK_PROPERTY,
  timeOnDay,
  type GoogleCalendarEvent,
} from '../../google-calendar/lib/google-events.ts'
import { localIsoDate } from './all-day-layout.ts'
import { plainTaskTitle, type PlannerTask } from './planner-task.ts'
import type { TimeRange } from './task-schedule.ts'

/**
 * What a task on the calendar should look like as a Google event.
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

function startsAt(target: TaskEventTarget): number {
  return timeOnDay(target.date, target.time?.start ?? 0)
}

function isOnDay(event: GoogleCalendarEvent, date: string): boolean {
  return localIsoDate(event.startsAt) === date
}

function timesMatch(event: GoogleCalendarEvent, target: TaskEventTarget): boolean {
  if (target.time === null) {
    return (
      event.allDay &&
      isOnDay(event, target.date) &&
      localIsoDate(event.endsAt) === addDaysToIsoDate(target.date, 1)
    )
  }
  return (
    !event.allDay &&
    event.startsAt === startsAt(target) &&
    event.endsAt === timeOnDay(target.date, target.time.end)
  )
}

function timesBody(target: TaskEventTarget, clear: boolean): Record<string, unknown> {
  if (target.time === null) {
    const extra = clear ? { dateTime: null } : {}
    return {
      start: { date: target.date, ...extra },
      end: { date: addDaysToIsoDate(target.date, 1), ...extra },
    }
  }
  const extra = clear ? { date: null } : {}
  return {
    start: { dateTime: new Date(startsAt(target)).toISOString(), ...extra },
    end: {
      dateTime: new Date(timeOnDay(target.date, target.time.end)).toISOString(),
      ...extra,
    },
  }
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
    Object.assign(body, timesBody(target, true))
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
        ...timesBody(target, false),
        // A day's to-do does not make the user look busy; a timed one does.
        transparency: target.time === null ? 'transparent' : 'opaque',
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
  return { pairs, operations }
}
