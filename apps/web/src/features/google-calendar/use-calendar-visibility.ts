import { useCallback, useMemo } from 'react'
import { z } from 'zod'
import type { Settings } from '@reflect/core'
import { useSelector } from '@/lib/use-store.ts'
import { useSettingsService } from '@/providers/settings-provider.tsx'
import { calendarVisibilityKey, type CalendarVisibility } from './google-calendar-service.ts'

// A fork-only key in the global settings document. Its schema keeps unknown
// keys, so it persists without a change to the upstream-owned schema.
const VISIBILITY_KEY = 'googleCalendarVisibility'

const visibilitySchema = z.record(z.string(), z.boolean()).catch({})

function selectStoredVisibility(settings: Settings): unknown {
  return settings[VISIBILITY_KEY]
}

export interface CalendarVisibilitySetting {
  /** The calendars the user showed or hid; the rest follow Google Calendar. */
  readonly visibility: CalendarVisibility
  readonly setShown: (account: string, calendarId: string, shown: boolean) => void
}

/**
 * Which Google calendars the planner shows, as the user chose them.
 */
export function useCalendarVisibility(): CalendarVisibilitySetting {
  const settingsService = useSettingsService()
  const updateSettingsWith = settingsService.updateWith
  const stored = useSelector(settingsService, selectStoredVisibility)
  const visibility = useMemo(() => visibilitySchema.parse(stored ?? {}), [stored])
  const setShown = useCallback(
    (account: string, calendarId: string, shown: boolean) => {
      updateSettingsWith((current) => ({
        [VISIBILITY_KEY]: {
          ...visibilitySchema.parse(current[VISIBILITY_KEY] ?? {}),
          [calendarVisibilityKey(account, calendarId)]: shown,
        },
      }))
    },
    [updateSettingsWith],
  )
  return { visibility, setShown }
}
