import type { CSSProperties } from 'react'
import { plannerColorValue, type PlannerColorId } from './lib/task-group.ts'

/**
 * The shared look of a task card in a group's colour: a tinted fill over the
 * app surface and a thin rounded bar inside its leading edge, as calendar apps
 * draw events. A card leaves `pl-2.5` or more for the bar. Pair with
 * {@link groupColorStyle}.
 */
export const PLANNER_CARD_CLASS_NAME =
  "relative rounded-md bg-[color-mix(in_oklab,var(--group-color)_14%,var(--surface))] text-text before:absolute before:inset-y-[3px] before:left-[3px] before:w-[3px] before:rounded-full before:bg-(--group-color) before:content-['']"

/**
 * The inline style that hands a group's colour to its cards and dots.
 */
export function groupColorStyle(color: PlannerColorId): CSSProperties {
  return { '--group-color': plannerColorValue(color) }
}
