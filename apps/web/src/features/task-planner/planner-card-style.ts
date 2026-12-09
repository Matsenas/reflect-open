import type { CSSProperties } from 'react'
import { plannerColorValue, type PlannerColorId } from './lib/task-group.ts'

/**
 * A thin rounded bar in `--group-color` inside an item's leading edge, as
 * calendar apps mark events. The item is positioned and leaves `pl-3` or more
 * for the bar.
 */
export const CARD_BAR_CLASS_NAME =
  "before:pointer-events-none before:absolute before:inset-y-1 before:left-1 before:w-[3px] before:rounded-full before:bg-(--group-color) before:content-['']"

/**
 * The shared look of a task card in a group's colour: a tinted fill over the
 * app surface, the leading bar, and a stronger fill with a ring while
 * selected (`data-selected`). Pair with {@link groupColorStyle}.
 */
export const PLANNER_CARD_CLASS_NAME = `relative rounded-md bg-[color-mix(in_oklab,var(--group-color)_14%,var(--surface))] text-text data-selected:bg-[color-mix(in_oklab,var(--group-color)_30%,var(--surface))] data-selected:ring-1 data-selected:ring-(--group-color) ${CARD_BAR_CLASS_NAME}`

/**
 * The look of a calendar event from another app: a neutral fill, the leading
 * bar in the calendar's colour, and a stronger fill with a ring while
 * selected (`data-selected`). Pair with {@link barColorStyle}.
 */
export const EVENT_CARD_CLASS_NAME = `rounded-md border border-border-strong bg-surface-sunken text-text-secondary data-selected:border-transparent data-selected:bg-surface-hover data-selected:ring-2 data-selected:ring-ring/60 ${CARD_BAR_CLASS_NAME}`

/**
 * The inline style that hands a group's colour to its cards and dots.
 */
export function groupColorStyle(color: PlannerColorId): CSSProperties {
  return { '--group-color': plannerColorValue(color) }
}

/**
 * The inline style that colours an event's bar; a calendar with no colour
 * gets a neutral bar.
 */
export function barColorStyle(color: string | null): CSSProperties {
  return { '--group-color': color ?? 'var(--border-strong)' }
}
