import { createContext, use } from 'react'
import type { PlannerTask } from './lib/planner-task.ts'
import type { PlannerColorId, PlannerGroup } from './lib/task-group.ts'
import type { GoogleCalendarEvent } from '../google-calendar/lib/google-events.ts'
import type { PlannerActions } from './use-planner-actions.ts'
import type { ListDropPreview } from './use-planner-drag.ts'

/**
 * The calendar item the user clicked: what Backspace deletes.
 */
export interface PlannerSelection {
  /**
   * A task's key, or `google:` and the event's id.
   */
  readonly key: string
  /**
   * Delete the item, or absent when it cannot be deleted from here.
   */
  readonly remove?: (() => void) | undefined
  /**
   * The Google Calendar event selected, whose details open beside `anchor`.
   */
  readonly event?: GoogleCalendarEvent | undefined
  readonly anchor?: Element | undefined
  /**
   * The task behind `event`, when the event is the one Reflect keeps for a
   * planner task: the details panel edits the task through it.
   */
  readonly task?: PlannerTask | undefined
}

/**
 * What every planner card and row needs: the task model, the groups, the
 * writes, and which row is being edited.
 */
export interface PlannerContextValue {
  readonly groups: readonly PlannerGroup[]
  readonly colorOf: (groupId: string) => PlannerColorId
  /**
   * A task's subtodos that the list currently shows, in note order.
   */
  readonly childrenOf: (taskKey: string) => readonly PlannerTask[]
  readonly actions: PlannerActions
  readonly today: string
  /**
   * The row whose editor is open, if any.
   */
  readonly expandedKey: string | null
  readonly setExpandedKey: (taskKey: string | null) => void
  /**
   * The row under the pointer: what the single-key shortcuts act on.
   */
  readonly setHoveredKey: (taskKey: string | null) => void
  /**
   * A one-line summary of a task's date, time, length and repeat, or null.
   */
  readonly describe: (item: PlannerTask) => string | null
  readonly openNote: (item: PlannerTask, openInNewWindow: boolean) => void
  /**
   * The key of the selected calendar item, if any.
   */
  readonly selectedKey: string | null
  readonly select: (selection: PlannerSelection | null) => void
  /**
   * Where in a list the todo being dragged would land, if over one.
   */
  readonly listPreview: ListDropPreview | null
}

export const PlannerContext = createContext<PlannerContextValue | null>(null)

/**
 * The planner's shared state. Use inside `TaskPlannerScreen`.
 */
export function usePlanner(): PlannerContextValue {
  const value = use(PlannerContext)
  if (value === null) {
    throw new Error('usePlanner must be used inside the task planner')
  }
  return value
}
