import { useCallback, useMemo } from 'react'
import type { Settings } from '@reflect/core'
import { useSelector } from '@/lib/use-store.ts'
import { useSettingsService } from '@/providers/settings-provider.tsx'
import { plannerListOrderSchema } from './lib/list-order.ts'
import {
  plannerGroupDefinitionsSchema,
  removeGroupDefinition,
  upsertGroupDefinition,
  type PlannerColorId,
  type PlannerGroupDefinition,
} from './lib/task-group.ts'

// A fork-only key in the global settings document. Its schema keeps unknown
// keys, so it persists without a change to the upstream-owned schema.
const GROUPS_KEY = 'taskPlannerGroups'
const ORDER_KEY = 'taskPlannerListOrder'

function selectStoredGroups(settings: Settings): unknown {
  return settings[GROUPS_KEY]
}

export interface PlannerGroupDefinitions {
  readonly definitions: readonly PlannerGroupDefinition[]
  /**
   * Store `tag` as a group with `color`, or recolour it.
   */
  readonly setColor: (tag: string, color: PlannerColorId) => void
  /**
   * Forget the stored group. Tasks keep their tag.
   */
  readonly remove: (tag: string) => void
}

/**
 * The stored planner groups (a tag and a colour each) and their updaters.
 */
export function usePlannerGroupDefinitions(): PlannerGroupDefinitions {
  const settingsService = useSettingsService()
  const updateSettingsWith = settingsService.updateWith
  const stored = useSelector(settingsService, selectStoredGroups)
  const definitions = useMemo(() => plannerGroupDefinitionsSchema.parse(stored), [stored])
  const setColor = useCallback(
    (tag: string, color: PlannerColorId) => {
      updateSettingsWith((current) => ({
        [GROUPS_KEY]: upsertGroupDefinition(
          plannerGroupDefinitionsSchema.parse(current[GROUPS_KEY]),
          tag,
          color,
        ),
      }))
    },
    [updateSettingsWith],
  )
  const remove = useCallback(
    (tag: string) => {
      updateSettingsWith((current) => ({
        [GROUPS_KEY]: removeGroupDefinition(
          plannerGroupDefinitionsSchema.parse(current[GROUPS_KEY]),
          tag,
        ),
      }))
    },
    [updateSettingsWith],
  )
  return { definitions, setColor, remove }
}

function selectStoredOrder(settings: Settings): unknown {
  return settings[ORDER_KEY]
}

export interface PlannerListOrder {
  /**
   * The todo signatures in the order the user dragged them into.
   */
  readonly order: readonly string[]
  /**
   * Replace the stored order with the one `update` makes from it.
   */
  readonly updateOrder: (update: (order: readonly string[]) => readonly string[]) => void
}

/**
 * The stored order of the todos in the lists, kept in the settings document
 * beside the groups.
 */
export function usePlannerListOrder(): PlannerListOrder {
  const settingsService = useSettingsService()
  const updateSettingsWith = settingsService.updateWith
  const stored = useSelector(settingsService, selectStoredOrder)
  const order = useMemo(() => plannerListOrderSchema.parse(stored), [stored])
  const updateOrder = useCallback(
    (update: (order: readonly string[]) => readonly string[]) => {
      updateSettingsWith((current) => ({
        [ORDER_KEY]: update(plannerListOrderSchema.parse(current[ORDER_KEY])),
      }))
    },
    [updateSettingsWith],
  )
  return { order, updateOrder }
}

const SIDEBAR_WIDTH_KEY = 'taskPlannerSidebarWidth'

/** The narrowest and widest the todo list may be dragged to, in pixels. */
export const SIDEBAR_MIN_WIDTH = 240
export const SIDEBAR_MAX_WIDTH = 640

/** `width` within the list's limits, and never more than half the window. */
export function clampSidebarWidth(width: number, windowWidth: number): number {
  const max = Math.max(Math.min(SIDEBAR_MAX_WIDTH, windowWidth / 2), SIDEBAR_MIN_WIDTH)
  return Math.round(Math.min(Math.max(width, SIDEBAR_MIN_WIDTH), max))
}

function selectSidebarWidth(settings: Settings): unknown {
  return settings[SIDEBAR_WIDTH_KEY]
}

/**
 * The width the user dragged the todo list to, or null for the default; and
 * its setter, where null goes back to the default.
 */
export function usePlannerSidebarWidth(): readonly [number | null, (width: number | null) => void] {
  const settingsService = useSettingsService()
  const updateSettingsWith = settingsService.updateWith
  const stored = useSelector(settingsService, selectSidebarWidth)
  const width = typeof stored === 'number' && Number.isFinite(stored) ? stored : null
  const setWidth = useCallback(
    (next: number | null) => {
      updateSettingsWith(() => ({ [SIDEBAR_WIDTH_KEY]: next }))
    },
    [updateSettingsWith],
  )
  return [width, setWidth]
}
