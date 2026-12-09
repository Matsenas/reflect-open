import { useCallback, useRef, useState } from 'react'
import {
  PointerSensor,
  pointerWithin,
  useSensor,
  useSensors,
  type Active,
  type CollisionDetection,
  type DragEndEvent,
  type AutoScrollOptions,
  type DragMoveEvent,
  type Modifier,
  type DragOverEvent,
  type DragStartEvent,
  type Over,
  type SensorDescriptor,
  type SensorOptions,
} from '@dnd-kit/core'
import { dropTargetSchema, parseDragId, type DragSource } from './lib/planner-dnd.ts'
import type { PlannerTask } from './lib/planner-task.ts'
import type { TaskSchedule } from './lib/task-schedule.ts'
import { rangeAtOffset } from './lib/week-layout.ts'

/**
 * Where a drag ends: a slot on the calendar, or a group in the task list.
 */
export type PlannerDrop =
  | { readonly kind: 'schedule'; readonly schedule: TaskSchedule }
  | { readonly kind: 'group'; readonly groupId: string; readonly index: number }

/**
 * Where in a list a dragged todo would land: before the `index`th row.
 */
export interface ListDropPreview {
  readonly groupId: string
  readonly index: number
}

export interface PlannerDrag {
  readonly sensors: SensorDescriptor<SensorOptions>[]
  readonly autoScroll: AutoScrollOptions
  readonly collisionDetection: CollisionDetection
  /**
   * The task being dragged, for the drag overlay.
   */
  readonly active: PlannerTask | null
  /**
   * Where the drag started, and the width of a day column then: the drag
   * overlay is a calendar card of that width.
   */
  readonly activeSource: DragSource | null
  readonly cardWidth: number
  /**
   * The overlay's modifiers: a row from the list is held by its top-left
   * corner, so the card and the slot it would take line up.
   */
  readonly overlayModifiers: Modifier[]
  /**
   * The slot the dragged task would take if dropped now.
   */
  readonly preview: TaskSchedule | null
  /**
   * The place in a list the dragged todo would take if dropped now.
   */
  readonly listPreview: ListDropPreview | null
  /**
   * Day columns report their element so a drop can be measured against it.
   */
  readonly registerColumn: (date: string, element: HTMLElement | null) => void
  readonly onDragStart: (event: DragStartEvent) => void
  readonly onDragMove: (event: DragMoveEvent) => void
  readonly onDragOver: (event: DragOverEvent) => void
  readonly onDragEnd: (event: DragEndEvent) => void
  readonly onDragCancel: () => void
}

// The sticky all-day lane sits on top of the scrolling grid, so the pointer
// can be inside both; the grid is the fallback, never the winner.
const preferSmallTargets: CollisionDetection = (args) => {
  const collisions = pointerWithin(args)
  const specific = collisions.filter((collision) => !String(collision.id).startsWith('grid:'))
  return specific.length > 0 ? specific : collisions
}

function isSameSchedule(left: TaskSchedule | null, right: TaskSchedule | null): boolean {
  if (left === null || right === null) {
    return left === right
  }
  return (
    left.date === right.date &&
    left.time?.start === right.time?.start &&
    left.time?.end === right.time?.end
  )
}

/**
 * Scroll the calendar only when the pointer is right at its edge, and gently.
 * dnd-kit's default edge zone is a fifth of the scroller, more than a day
 * column, so a slow drag across the calendar or in from the list next to it
 * sent the weeks flying. Sideways, the zone now sits under the hours gutter
 * on the left and a sliver on the right.
 */
const AUTO_SCROLL: AutoScrollOptions = {
  threshold: { x: 0.04, y: 0.1 },
  acceleration: 3,
}

/** Where the pointer holds a card dragged in from the list. */
const LIST_GRIP = { x: 14, y: 10 }

/**
 * Hold a card dragged in from the list by its top-left corner, whatever
 * part of the wider row the pointer pressed.
 */
const holdByCorner: Modifier = ({ activatorEvent, activeNodeRect, transform }) => {
  if (!(activatorEvent instanceof PointerEvent) || activeNodeRect === null) {
    return transform
  }
  return {
    ...transform,
    x: transform.x + activatorEvent.clientX - activeNodeRect.left - LIST_GRIP.x,
    y: transform.y + activatorEvent.clientY - activeNodeRect.top - LIST_GRIP.y,
  }
}

const LIST_MODIFIERS: Modifier[] = [holdByCorner]
const NO_MODIFIERS: Modifier[] = []

interface DragPosition {
  readonly active: Active
  readonly delta: { readonly x: number; readonly y: number }
  readonly activatorEvent: Event
}

/**
 * The top of the dragged card on screen: under the pointer for a row from
 * the list (see {@link holdByCorner}), else the moved block's own top.
 */
function cardTop(source: DragSource, position: DragPosition): number | null {
  const { activatorEvent, delta } = position
  if (source === 'list' && activatorEvent instanceof PointerEvent) {
    return activatorEvent.clientY + delta.y - LIST_GRIP.y
  }
  return position.active.rect.current.translated?.top ?? null
}

/**
 * How many of the list's top-level rows, other than the dragged one, sit
 * above `pointerY`: the index a drop there takes.
 */
function listIndexAt(groupId: string, pointerY: number, draggedKey: string): number {
  const section = document.querySelector(`[data-planner-group="${CSS.escape(groupId)}"]`)
  let index = 0
  for (const row of section?.querySelectorAll<HTMLElement>('[data-planner-list-row]') ?? []) {
    if (row.dataset['plannerListRow'] === draggedKey) {
      continue
    }
    const box = row.getBoundingClientRect()
    if (pointerY > box.top + box.height / 2) {
      index += 1
    }
  }
  return index
}

function isSameListPreview(left: ListDropPreview | null, right: ListDropPreview | null): boolean {
  return left === right || (left?.groupId === right?.groupId && left?.index === right?.index)
}

/**
 * The planner's drag-and-drop: resolves the dragged task, turns the pointer's
 * place over a day column into a snapped time block or over a list into a
 * row index, and reports the drop.
 */
export function usePlannerDrag(
  findTask: (taskKey: string) => PlannerTask | undefined,
  onDrop: (item: PlannerTask, source: DragSource, drop: PlannerDrop) => void,
): PlannerDrag {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }))
  const columnsRef = useRef(new Map<string, HTMLElement>())
  const [active, setActive] = useState<PlannerTask | null>(null)
  const [activeSource, setActiveSource] = useState<DragSource | null>(null)
  const [cardWidth, setCardWidth] = useState(0)
  const [preview, setPreview] = useState<TaskSchedule | null>(null)
  const [listPreview, setListPreview] = useState<ListDropPreview | null>(null)

  const registerColumn = useCallback((date: string, element: HTMLElement | null) => {
    if (element === null) {
      columnsRef.current.delete(date)
    } else {
      columnsRef.current.set(date, element)
    }
  }, [])

  const resolveDrop = useCallback(
    (
      item: PlannerTask,
      source: DragSource,
      position: DragPosition,
      over: Over | null,
    ): PlannerDrop | null => {
      const dragged = position.active
      const target = dropTargetSchema.safeParse(over?.data.current)
      if (!target.success) {
        return null
      }
      if (target.data.kind === 'group') {
        const box = dragged.rect.current.translated
        const pointerY = box === null ? 0 : box.top + box.height / 2
        return {
          kind: 'group',
          groupId: target.data.groupId,
          index: listIndexAt(target.data.groupId, pointerY, item.key),
        }
      }
      const { date } = target.data
      if (target.data.kind === 'allDay') {
        return { kind: 'schedule', schedule: { date, time: null } }
      }
      const column = columnsRef.current.get(date)
      const top = cardTop(source, position)
      if (column === undefined || top === null) {
        return null
      }
      const offset = top - column.getBoundingClientRect().top
      const time = rangeAtOffset(offset, item.duration)
      return { kind: 'schedule', schedule: { date, time } }
    },
    [],
  )

  const reset = useCallback(() => {
    setActive(null)
    setActiveSource(null)
    setPreview(null)
    setListPreview(null)
  }, [])

  const updatePreview = (event: DragMoveEvent | DragOverEvent): void => {
    const drop =
      active === null || activeSource === null
        ? null
        : resolveDrop(active, activeSource, event, event.over)
    const next = drop?.kind === 'schedule' ? drop.schedule : null
    setPreview((current) => (isSameSchedule(current, next) ? current : next))
    const nextList = drop?.kind === 'group' ? { groupId: drop.groupId, index: drop.index } : null
    setListPreview((current) => (isSameListPreview(current, nextList) ? current : nextList))
  }

  return {
    sensors,
    autoScroll: AUTO_SCROLL,
    collisionDetection: preferSmallTargets,
    active,
    activeSource,
    cardWidth,
    overlayModifiers: activeSource === 'list' ? LIST_MODIFIERS : NO_MODIFIERS,
    preview,
    listPreview,
    registerColumn,
    onDragStart: (event) => {
      const parsed = parseDragId(event.active.id)
      setActive(parsed === null ? null : (findTask(parsed.taskKey) ?? null))
      setActiveSource(parsed?.source ?? null)
      const column = columnsRef.current.values().next().value
      setCardWidth(column === undefined ? 0 : column.getBoundingClientRect().width - 4)
    },
    onDragMove: updatePreview,
    // `over` changes after the move that caused it, so follow both events.
    onDragOver: updatePreview,
    onDragEnd: (event) => {
      const parsed = parseDragId(event.active.id)
      const drop =
        active === null || parsed === null
          ? null
          : resolveDrop(active, parsed.source, event, event.over)
      if (active !== null && parsed !== null && drop !== null) {
        onDrop(active, parsed.source, drop)
      }
      reset()
    },
    onDragCancel: reset,
  }
}
