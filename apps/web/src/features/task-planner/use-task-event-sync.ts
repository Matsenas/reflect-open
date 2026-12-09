import { useCallback, useEffect, useMemo, useRef } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { dayRange, errorMessage } from '@reflect/core'
import { toast } from '@/components/ui/toast.tsx'
import { addDaysToIsoDate } from '@reflect/utils'
import type { TaskEventList } from '../google-calendar/google-calendar-service.ts'
import { timeOnDay, type GoogleCalendarEvent } from '../google-calendar/lib/google-events.ts'
import {
  GOOGLE_EVENTS_QUERY_KEY,
  useGoogleCalendarService,
  useGoogleCalendarState,
} from '../google-calendar/use-google-calendar.ts'
import type { PlannerTask } from './lib/planner-task.ts'
import { planTaskEventSync, taskEventTarget, taskEventTimes } from './lib/task-event-sync.ts'
import type { TimeRange } from './lib/task-schedule.ts'

const TASK_EVENTS_QUERY_KEY = ['google-calendar', 'task-events'] as const
/** How long the tasks must sit still before their events are brought in line. */
const SETTLE_MS = 1500
/** A plan Google refused is not tried again sooner than this. */
const RETRY_AFTER_MS = 5 * 60 * 1000
/** At most this many calls per pass; the next pass takes the rest. */
const MAX_OPERATIONS = 40
const NO_PAIRS: ReadonlyMap<string, GoogleCalendarEvent> = new Map()

/**
 * Keep a Google event in the default calendar for every task on the loaded
 * days, so tasks have details, guests and reminders like any event, and show
 * on phones. The tasks lead: the events follow their title, day, time and
 * done state, and an event whose task is gone is removed once every task
 * has loaded. Returns the event behind each task, by task key.
 */
export function useTaskEventSync(
  days: readonly string[],
  itemsByDate: ReadonlyMap<string, readonly PlannerTask[]>,
  tasksLoaded: boolean,
  forgetTime: (item: PlannerTask) => void,
): ReadonlyMap<string, GoogleCalendarEvent> {
  const service = useGoogleCalendarService()
  const queryClient = useQueryClient()
  const { status, canWrite, accounts } = useGoogleCalendarState()
  const enabled = status === 'connected' && canWrite
  const first = days[0]
  const last = days.at(-1)
  const accountIds = accounts.map((account) => account.id).join(' ')
  const query = useQuery({
    queryKey: [...TASK_EVENTS_QUERY_KEY, accountIds, first, last],
    queryFn: () => {
      return service.listTaskEvents({
        start: dayRange(first ?? '').start,
        end: dayRange(last ?? '').end,
      })
    },
    enabled: enabled && first !== undefined && last !== undefined,
    staleTime: 30_000,
    refetchInterval: 5 * 60_000,
  })

  const itemsByKey = useMemo(() => {
    return new Map([...itemsByDate.values()].flat().map((item) => [item.key, item]))
  }, [itemsByDate])
  const targets = useMemo(() => {
    return days.flatMap((date) => {
      return (itemsByDate.get(date) ?? []).flatMap((item) => taskEventTarget(item) ?? [])
    })
  }, [days, itemsByDate])
  const list = query.data
  const sync = useMemo(() => {
    if (list === undefined || list === null) {
      return null
    }
    return planTaskEventSync(targets, list.events, {
      calendarId: 'primary',
      allowDeletes: tasksLoaded,
    })
  }, [list, targets, tasksLoaded])

  const runningRef = useRef(false)
  const failedRef = useRef<{ plan: string; at: number } | null>(null)
  // Notes already asked to drop their time, so a slow write is not asked twice.
  const forgottenRef = useRef(new Set<string>())
  const ready = enabled && tasksLoaded && query.isSuccess && !query.isFetching
  useEffect(() => {
    if (!ready || sync === null || list === null || list === undefined) {
      return
    }
    const forget = sync.settled.filter((key) => !forgottenRef.current.has(key))
    const operations = sync.operations.slice(0, MAX_OPERATIONS)
    const plan = JSON.stringify(operations)
    const failed = failedRef.current
    const retrying =
      failed !== null && failed.plan === plan && Date.now() - failed.at < RETRY_AFTER_MS
    if (forget.length === 0 && (operations.length === 0 || retrying)) {
      return
    }
    const timer = window.setTimeout(() => {
      for (const key of forget) {
        const item = itemsByKey.get(key)
        if (item !== undefined) {
          forgottenRef.current.add(key)
          forgetTime(item)
        }
      }
      if (operations.length === 0 || retrying || runningRef.current) {
        return
      }
      runningRef.current = true
      void service
        .applyEventOperations(list.account, operations)
        .catch((error: unknown) => {
          failedRef.current = { plan, at: Date.now() }
          toast.add({
            title: 'Couldn’t update the calendar events of your tasks',
            description: errorMessage(error),
            type: 'error',
          })
        })
        .finally(() => {
          runningRef.current = false
          void queryClient.invalidateQueries({ queryKey: TASK_EVENTS_QUERY_KEY })
          void queryClient.invalidateQueries({ queryKey: GOOGLE_EVENTS_QUERY_KEY })
        })
    }, SETTLE_MS)
    return () => window.clearTimeout(timer)
  }, [forgetTime, itemsByKey, list, queryClient, ready, service, sync])

  return enabled ? (sync?.pairs ?? NO_PAIRS) : NO_PAIRS
}

/**
 * Move a task's event to `time` on `date` (all-day when null): shown at
 * once, then written to Google.
 */
export function useRetimeTaskEvent(): (
  event: GoogleCalendarEvent,
  date: string,
  time: TimeRange | null,
) => void {
  const service = useGoogleCalendarService()
  const queryClient = useQueryClient()
  return useCallback(
    (event, date, time) => {
      const startsAt = timeOnDay(date, time?.start ?? 0)
      const endsAt =
        time === null ? timeOnDay(addDaysToIsoDate(date, 1), 0) : timeOnDay(date, time.end)
      queryClient.setQueriesData<TaskEventList | null>(
        { queryKey: TASK_EVENTS_QUERY_KEY },
        (list) => {
          return list === undefined || list === null
            ? list
            : {
                ...list,
                events: list.events.map((cached) => {
                  return cached.eventId === event.eventId
                    ? { ...cached, startsAt, endsAt, allDay: time === null }
                    : cached
                }),
              }
        },
      )
      void service
        .applyEventOperations(event.account, [
          {
            kind: 'patch',
            calendarId: event.calendarId,
            eventId: event.eventId,
            body: taskEventTimes(date, time, true),
            sendUpdates: 'none',
            conference: false,
          },
        ])
        .catch((error: unknown) => {
          toast.add({
            title: 'Couldn’t move the task’s event',
            description: errorMessage(error),
            type: 'error',
          })
        })
        .finally(() => {
          void queryClient.invalidateQueries({ queryKey: TASK_EVENTS_QUERY_KEY })
          void queryClient.invalidateQueries({ queryKey: GOOGLE_EVENTS_QUERY_KEY })
        })
    },
    [queryClient, service],
  )
}
