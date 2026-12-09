import { useEffect, useMemo, useRef } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { dayRange, errorMessage } from '@reflect/core'
import { toast } from '@/components/ui/toast.tsx'
import type { GoogleCalendarEvent } from '../google-calendar/lib/google-events.ts'
import {
  GOOGLE_EVENTS_QUERY_KEY,
  useGoogleCalendarService,
  useGoogleCalendarState,
} from '../google-calendar/use-google-calendar.ts'
import type { PlannerTask } from './lib/planner-task.ts'
import { planTaskEventSync, taskEventTarget } from './lib/task-event-sync.ts'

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
  const ready = enabled && tasksLoaded && query.isSuccess && !query.isFetching
  useEffect(() => {
    if (
      !ready ||
      sync === null ||
      sync.operations.length === 0 ||
      list === null ||
      list === undefined
    ) {
      return
    }
    const operations = sync.operations.slice(0, MAX_OPERATIONS)
    const plan = JSON.stringify(operations)
    const failed = failedRef.current
    if (failed !== null && failed.plan === plan && Date.now() - failed.at < RETRY_AFTER_MS) {
      return
    }
    const timer = window.setTimeout(() => {
      if (runningRef.current) {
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
  }, [list, queryClient, ready, service, sync])

  return enabled ? (sync?.pairs ?? NO_PAIRS) : NO_PAIRS
}
