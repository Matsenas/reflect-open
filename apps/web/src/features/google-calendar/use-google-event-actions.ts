import { useMemo } from 'react'
import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import { errorMessage } from '@reflect/core'
import { toast } from '@/components/ui/toast.tsx'
import type { GoogleCalendarService } from './google-calendar-service.ts'
import {
  draftFromDetails,
  planSave,
  type EditScope,
  type EventDraft,
  type EventOperation,
} from './lib/google-event-edit.ts'
import { addDaysToIsoDate } from '@reflect/utils'
import { timeOnDay, type GoogleCalendarEvent, type TimeSpan } from './lib/google-events.ts'
import {
  GOOGLE_EVENTS_QUERY_KEY,
  useGoogleCalendarService,
  useGoogleCalendarState,
} from './use-google-calendar.ts'

export interface GoogleEventActions {
  /**
   * Whether the connected sign-in may create and move events.
   */
  readonly canWrite: boolean
  /**
   * Move a timed event to `span`. The grid shows it there at once; a refusal
   * from Google puts it back and says why.
   */
  readonly move: (event: GoogleCalendarEvent, span: TimeSpan, notify?: boolean) => void
  /**
   * Give an all-day event the days from `startDate` up to, not including,
   * `endDate` (both `YYYY-MM-DD`). Shown at once, like a move.
   */
  readonly setAllDayDates: (
    event: GoogleCalendarEvent,
    startDate: string,
    endDate: string,
    notify: boolean,
  ) => void
  /**
   * Give the event new times, and for a repeating one the occurrences
   * `scope` names (`this` for one that does not repeat). An all-day
   * `endDate` is its last day.
   */
  readonly reschedule: (
    event: GoogleCalendarEvent,
    times: EventTimes,
    scope: EditScope,
    notify: boolean,
  ) => void
  /**
   * Create a timed event on the primary calendar.
   */
  readonly create: (title: string, span: TimeSpan, allDay?: boolean) => void
  /**
   * Delete an event. The grid drops it at once; a refusal from Google puts it
   * back and says why.
   */
  readonly remove: (event: GoogleCalendarEvent) => void
  /**
   * Run planned Calendar API calls through `account`. `optimistic` edits the shown events at
   * once; Google's answer then replaces them. Resolves whether it worked; a
   * refusal is shown as `failure` with Google's reason.
   */
  readonly apply: (
    account: string,
    operations: readonly EventOperation[],
    failure: string,
    optimistic?: (events: readonly GoogleCalendarEvent[]) => readonly GoogleCalendarEvent[],
  ) => Promise<boolean>
}

/** The details panel's queries, refreshed after every write. */
/** An event's times as the details panel edits them. */
export type EventTimes = Pick<
  EventDraft,
  'allDay' | 'startDate' | 'startMinutes' | 'endDate' | 'endMinutes'
>

function minutesOfDay(epochMs: number): number {
  const date = new Date(epochMs)
  return date.getHours() * 60 + date.getMinutes()
}

function isoDate(epochMs: number): string {
  const date = new Date(epochMs)
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** The times of a timed event at `span`. */
export function spanTimes(span: TimeSpan): EventTimes {
  return {
    allDay: false,
    startDate: isoDate(span.start),
    startMinutes: minutesOfDay(span.start),
    endDate: isoDate(span.end),
    endMinutes: minutesOfDay(span.end),
  }
}

/** The times of an all-day event from `startDate` up to, not including, `endDate`. */
export function allDayTimes(startDate: string, endDate: string): EventTimes {
  return {
    allDay: true,
    startDate,
    startMinutes: 0,
    endDate: addDaysToIsoDate(endDate, -1),
    endMinutes: 0,
  }
}

export const GOOGLE_EVENT_DETAILS_QUERY_KEY = ['google-calendar', 'event-details'] as const

type CachedEvents = readonly GoogleCalendarEvent[] | undefined

function editCachedEvents(
  queryClient: QueryClient,
  edit: (events: readonly GoogleCalendarEvent[]) => readonly GoogleCalendarEvent[],
): void {
  queryClient.setQueriesData<CachedEvents>({ queryKey: GOOGLE_EVENTS_QUERY_KEY }, (events) => {
    return events === undefined ? events : edit(events)
  })
}

async function runWrite(
  queryClient: QueryClient,
  failure: string,
  write: () => Promise<unknown>,
): Promise<boolean> {
  let succeeded = true
  try {
    await write()
  } catch (error: unknown) {
    succeeded = false
    toast.add({ title: failure, description: errorMessage(error), type: 'error' })
  }
  // Google's answer replaces the optimistic copy, or removes it on failure.
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: GOOGLE_EVENTS_QUERY_KEY }),
    queryClient.invalidateQueries({ queryKey: GOOGLE_EVENT_DETAILS_QUERY_KEY }),
  ])
  return succeeded
}

function createActions(
  service: GoogleCalendarService,
  queryClient: QueryClient,
): Omit<GoogleEventActions, 'canWrite'> {
  const actions: Omit<GoogleEventActions, 'canWrite'> = {
    move: (event, span, notify = false) => {
      editCachedEvents(queryClient, (events) => {
        return events.map((cached) => {
          return cached.id === event.id
            ? { ...cached, startsAt: span.start, endsAt: span.end }
            : cached
        })
      })
      void runWrite(queryClient, 'Couldn’t move the event', () => {
        return service.moveEvent(event, span, notify)
      })
    },
    setAllDayDates: (event, startDate, endDate, notify) => {
      const startsAt = new Date(`${startDate}T00:00:00`).getTime()
      const endsAt = new Date(`${endDate}T00:00:00`).getTime()
      editCachedEvents(queryClient, (events) => {
        return events.map((cached) => {
          return cached.id === event.id ? { ...cached, startsAt, endsAt } : cached
        })
      })
      const operation: EventOperation = {
        kind: 'patch',
        calendarId: event.calendarId,
        eventId: event.eventId,
        body: { start: { date: startDate }, end: { date: endDate } },
        sendUpdates: notify ? 'all' : 'none',
        conference: false,
      }
      void runWrite(queryClient, 'Couldn’t change the event’s days', () => {
        return service.applyEventOperations(event.account, [operation])
      })
    },
    reschedule: (event, times, scope, notify) => {
      if (event.seriesId === null) {
        if (times.allDay) {
          actions.setAllDayDates(event, times.startDate, addDaysToIsoDate(times.endDate, 1), notify)
        } else {
          actions.move(
            event,
            {
              start: timeOnDay(times.startDate, times.startMinutes),
              end: timeOnDay(times.endDate, times.endMinutes),
            },
            notify,
          )
        }
        return
      }
      if (scope === 'this') {
        const startsAt = timeOnDay(times.startDate, times.allDay ? 0 : times.startMinutes)
        const endsAt = times.allDay
          ? timeOnDay(addDaysToIsoDate(times.endDate, 1), 0)
          : timeOnDay(times.endDate, times.endMinutes)
        editCachedEvents(queryClient, (events) => {
          return events.map((cached) => {
            return cached.id === event.id ? { ...cached, startsAt, endsAt } : cached
          })
        })
      }
      void runWrite(queryClient, 'Couldn’t move the event', async () => {
        const details = await service.getEventDetails(event)
        const original = draftFromDetails(details)
        const operations = planSave(details, original, { ...original, ...times }, scope, notify)
        await service.applyEventOperations(event.account, operations)
      })
    },
    create: (title, span, allDay = false) => {
      const placeholder: GoogleCalendarEvent = {
        id: `pending:${title}:${span.start}`,
        calendarId: 'primary',
        eventId: '',
        title,
        startsAt: span.start,
        endsAt: span.end,
        allDay,
        color: null,
        // Not movable until Google has given it an id.
        editable: false,
        seriesId: null,
        done: false,
        location: null,
        hasGuests: false,
        taskNote: null,
        account: '',
      }
      editCachedEvents(queryClient, (events) => [...events, placeholder])
      void runWrite(queryClient, 'Couldn’t create the event', () => {
        return service.createEvent({ title, span, allDay })
      })
    },
    remove: (event) => {
      editCachedEvents(queryClient, (events) => events.filter((cached) => cached.id !== event.id))
      void runWrite(queryClient, 'Couldn’t delete the event', () => service.deleteEvent(event))
    },
    apply: (account, operations, failure, optimistic) => {
      if (optimistic !== undefined) {
        editCachedEvents(queryClient, optimistic)
      }
      return runWrite(queryClient, failure, () => {
        return service.applyEventOperations(account, operations)
      })
    },
  }
  return actions
}

/**
 * Create, move and delete events on the connected Google Calendar.
 */
export function useGoogleEventActions(): GoogleEventActions {
  const service = useGoogleCalendarService()
  const queryClient = useQueryClient()
  const { status, canWrite } = useGoogleCalendarState()
  const actions = useMemo(() => createActions(service, queryClient), [queryClient, service])
  return useMemo(
    () => ({ canWrite: status === 'connected' && canWrite, ...actions }),
    [actions, canWrite, status],
  )
}
