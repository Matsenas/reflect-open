import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { useQueries, useQuery, type UseQueryResult } from '@tanstack/react-query'
import { z } from 'zod'
import {
  createBrowserHttpService,
  dayRange,
  type CoreServices,
  type IpcBridgeService,
} from '@reflect/core'
import { useAppServices, useCoreServices } from '@/services/services-provider.tsx'
import { createTauriHttpService } from '@/services/tauri-http.ts'
import {
  createGoogleCalendarService,
  type GoogleAccountCalendars,
  type GoogleCalendarService,
  type GoogleCalendarState,
  type KeychainPort,
} from './google-calendar-service.ts'
import { GoogleEventCache } from './lib/event-cache.ts'
import type { GoogleCalendarEvent } from './lib/google-events.ts'
import { createTauriOAuthLoopback } from '@/services/tauri-oauth-loopback.ts'
import { useCalendarVisibility } from './use-calendar-visibility.ts'

const voidSchema = z.null()

function createIpcKeychain(ipc: IpcBridgeService): KeychainPort {
  return {
    get: (name) => ipc.call('secret_get', { name }, z.string().nullable()),
    set: async (name, value) => {
      await ipc.call('secret_set', { name, value }, voidSchema)
    },
    delete: async (name) => {
      await ipc.call('secret_delete', { name }, voidSchema)
    },
  }
}

// One service per webview. It is fork-only, so it is built here from the
// core services instead of being added to the upstream-owned service roots.
const services = new WeakMap<CoreServices, GoogleCalendarService>()

/**
 * This webview's {@link GoogleCalendarService}.
 */
export function useGoogleCalendarService(): GoogleCalendarService {
  const core = useCoreServices()
  const { opener } = useAppServices()
  let service = services.get(core)
  if (service === undefined) {
    service = createGoogleCalendarService({
      loopback: createTauriOAuthLoopback(),
      // The Tauri client sends from Rust, so webview CORS does not apply.
      http: core.platform.isNativeShell ? createTauriHttpService() : createBrowserHttpService(),
      clock: core.clock,
      logger: core.logger,
      keychain: createIpcKeychain(core.ipc),
      openUrl: (url) => opener.openUrl(url),
    })
    services.set(core, service)
  }
  return service
}

/**
 * The Google Calendar connection state, read from the keychain on first use.
 */
export function useGoogleCalendarState(): GoogleCalendarState {
  const service = useGoogleCalendarService()
  useEffect(() => {
    void service.load()
  }, [service])
  return useSyncExternalStore(service.subscribe, service.getState, service.getState)
}

/**
 * The cache identity shared by every week's events query.
 */
export const GOOGLE_EVENTS_QUERY_KEY = ['google-calendar', 'events'] as const

const NO_EVENTS: readonly GoogleCalendarEvent[] = []

function browserStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

/**
 * The events loaded before, per week, kept on this machine: a week shows
 * them at once while Google is asked again.
 */
export const googleEventCache = new GoogleEventCache(browserStorage())
const REFRESH_INTERVAL_MS = 5 * 60 * 1000

export interface GoogleEventsResult {
  readonly events: readonly GoogleCalendarEvent[]
  /** Why the events could not be loaded; null when they were, or none were asked for. */
  readonly error: string | null
  /** Whether a week is still loading with nothing to show for it yet. */
  readonly loading: boolean
}

const DISCONNECTED: GoogleEventsResult = { events: NO_EVENTS, error: null, loading: false }

/**
 * One result from the weekly queries: every event once, and the first error.
 */
function mergeWeeks(
  results: ReadonlyArray<{
    data?: readonly GoogleCalendarEvent[] | undefined
    error: Error | null
    isFetching: boolean
  }>,
): GoogleEventsResult {
  const byId = new Map<string, GoogleCalendarEvent>()
  for (const result of results) {
    for (const event of result.data ?? NO_EVENTS) {
      byId.set(event.id, event)
    }
  }
  const error = results.find((result) => result.error !== null)?.error ?? null
  return {
    events: [...byId.values()],
    error: error === null ? null : error.message,
    loading: results.some((result) => result.isFetching && result.data === undefined),
  }
}

/**
 * The Google Calendar events of `days`, fetched a week (seven days) at a time
 * so a planner that adds a week to its range fetches only that week. An event
 * that spans two fetched weeks shows once.
 */
export function useGoogleEvents(days: readonly string[]): GoogleEventsResult {
  const service = useGoogleCalendarService()
  const { status, accounts } = useGoogleCalendarState()
  const { visibility } = useCalendarVisibility()
  const enabled = status === 'connected'
  const accountIds = useMemo(() => accounts.map((account) => account.id).join(' '), [accounts])
  const weeks = useMemo(() => {
    const chunks: Array<{ first: string; last: string }> = []
    for (let index = 0; index < days.length; index += 7) {
      const first = days[index]
      const last = days[Math.min(index + 6, days.length - 1)]
      if (first !== undefined && last !== undefined) {
        chunks.push({ first, last })
      }
    }
    return chunks
  }, [days])
  const visibilityKey = JSON.stringify(visibility)
  const merged = useQueries({
    queries: weeks.map(({ first, last }) => {
      const cacheKey = [accountIds, visibilityKey, first, last].join('|')
      const cached = enabled ? googleEventCache.read(cacheKey) : undefined
      return {
        queryKey: [...GOOGLE_EVENTS_QUERY_KEY, accountIds, visibility, first, last],
        queryFn: async () => {
          const events = await service.listEvents(
            { start: dayRange(first).start, end: dayRange(last).end },
            visibility,
          )
          googleEventCache.write(cacheKey, events, Date.now())
          return events
        },
        // Shown at once, then replaced: it is older than `staleTime`.
        ...(cached === undefined
          ? {}
          : { initialData: [...cached.events], initialDataUpdatedAt: cached.savedAt }),
        enabled,
        staleTime: 60_000,
        refetchInterval: REFRESH_INTERVAL_MS,
        refetchOnWindowFocus: true,
      }
    }),
    combine: mergeWeeks,
  })
  // Gate on `enabled`, not just the cache: the query keeps its last payload
  // after a disconnect, and those meetings must not linger on the grid.
  return enabled ? merged : DISCONNECTED
}

/**
 * Every connected account's calendars, shared by the dialog and the planner.
 */
export function useGoogleCalendarList(): UseQueryResult<GoogleAccountCalendars[]> {
  const service = useGoogleCalendarService()
  const { accounts } = useGoogleCalendarState()
  const accountIds = accounts.map((account) => account.id).join(' ')
  return useQuery({
    queryKey: ['google-calendar', 'calendars', accountIds],
    queryFn: () => service.listCalendars(),
    enabled: accounts.length > 0,
    staleTime: 60_000,
  })
}

/** Google Calendar's own colour for a new calendar, when none is known. */
const FALLBACK_CALENDAR_COLOR = '#039be5'

/**
 * The colour of the default calendar, the first account's own, which tasks
 * on the planner are drawn in.
 */
export function useDefaultCalendarColor(): string {
  const { data } = useGoogleCalendarList()
  const primary = data?.[0]?.calendars.find((calendar) => calendar.primary)
  return primary?.color ?? FALLBACK_CALENDAR_COLOR
}
