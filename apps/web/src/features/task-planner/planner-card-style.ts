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
 * The fill of a card in `--group-color`, bright enough to read the colour at a
 * glance as calendar apps draw events.
 */
const CARD_FILL_CLASS_NAME =
  'bg-[color-mix(in_oklab,var(--group-color)_28%,var(--surface))] dark:bg-[color-mix(in_oklab,var(--group-color)_42%,var(--surface))]'

/**
 * A selected card (`data-selected="true"`) turns to a light fill of its colour
 * with dark text, and its bar deepens. The text tokens are overridden so the
 * title and the muted details inside follow.
 */
const CARD_SELECTED_CLASS_NAME =
  'data-selected:bg-[color-mix(in_oklab,var(--group-color)_48%,white)] data-selected:[--text:#17171c] data-selected:[--text-muted:rgb(23_23_28/0.68)] data-selected:[--text-secondary:rgb(23_23_28/0.8)] data-selected:shadow-md data-selected:before:bg-[color-mix(in_oklab,var(--group-color)_75%,black)]'

/**
 * The shared look of a card on the calendar, a task in its group's colour or
 * a Google event in its calendar's: the coloured fill, the leading bar, muted
 * details (the time) as bright as secondary text so they read on the fill, and
 * the light fill while selected. Pair with {@link groupColorStyle} or
 * {@link barColorStyle}.
 */
export const PLANNER_CARD_CLASS_NAME = `relative rounded-md text-text [--text-muted:var(--text-secondary)] ${CARD_FILL_CLASS_NAME} ${CARD_SELECTED_CLASS_NAME} ${CARD_BAR_CLASS_NAME}`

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
  return { '--group-color': color ?? 'var(--text-muted)' }
}
