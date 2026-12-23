import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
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
import { GUTTER_WIDTH, rangeAtOffset } from './lib/week-layout.ts'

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
 * How wide the strips are, just right of the hour labels and at the right
 * edge, where a resting drag glides the calendar a day at a time. Over the
 * hour labels it never moves: a drag passing them is on its way to the list.
 */
const PAGE_EDGE = 36
/** How long a drag must rest in a strip before the calendar starts to move. */
const PAGE_DELAY_MS = 1000
/** How long each further day takes while the drag stays. */
const PAGE_STEP_MS = 700

interface Point {
  readonly x: number
  readonly y: number
}

function calendarScroller(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[data-planner-scroller]')
}

function isInside(element: Element, point: Point): boolean {
  const box = element.getBoundingClientRect()
  return point.x >= box.left && point.x <= box.right && point.y >= box.top && point.y <= box.bottom
}

/**
 * Which way a drag held at `point` asks the calendar to turn: -1 at the left
 * edge, 1 at the right, 0 elsewhere or outside it.
 */
function edgeDirection(point: Point): -1 | 0 | 1 {
  const scroller = calendarScroller()
  if (scroller === null || !isInside(scroller, point)) {
    return 0
  }
  const box = scroller.getBoundingClientRect()
  const daysLeft = box.left + GUTTER_WIDTH
  if (point.x < daysLeft) {
    return 0
  }
  if (point.x <= daysLeft + PAGE_EDGE) {
    return -1
  }
  return point.x >= box.right - PAGE_EDGE ? 1 : 0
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
  /**
   * Glide the calendar a day back or ahead, while a drag rests at its edge;
   * 0 stops it where it is. It may decline, as when days are loading.
   */
  pageCalendar: (direction: -1 | 0 | 1) => void,
): PlannerDrag {
  const pointerSensor = useSensor(PointerSensor, { activationConstraint: { distance: 4 } })
  const sensors = useSensors(pointerSensor)
  const columnsRef = useRef(new Map<string, HTMLElement>())
  const [active, setActive] = useState<PlannerTask | null>(null)
  const [activeSource, setActiveSource] = useState<DragSource | null>(null)
  const [cardWidth, setCardWidth] = useState(0)
  const [preview, setPreview] = useState<TaskSchedule | null>(null)
  const [listPreview, setListPreview] = useState<ListDropPreview | null>(null)
  const pointerRef = useRef<Point | null>(null)
  const pagingRef = useRef<{ direction: -1 | 1; timer: number; moved: boolean } | null>(null)
  const pageRef = useRef(pageCalendar)
  useLayoutEffect(() => {
    pageRef.current = pageCalendar
  })

  const stopPaging = useCallback(() => {
    const paging = pagingRef.current
    if (paging !== null) {
      window.clearTimeout(paging.timer)
      pagingRef.current = null
      if (paging.moved) {
        // Stop at once, not at the end of the day being glided to.
        pageRef.current(0)
      }
    }
  }, [])
  useEffect(() => stopPaging, [stopPaging])

  // dnd-kit scrolls the calendar only up and down, and only while the pointer
  // is over it: a pointer out over the list read as "past the left edge" and
  // sent the weeks flying. Sideways, a drag resting at an edge turns one week
  // at a time instead (see `follow`).
  const autoScroll = useMemo<AutoScrollOptions>(
    () => ({
      threshold: { x: 0, y: 0.1 },
      acceleration: 3,
      canScroll: (element) => {
        const pointer = pointerRef.current
        if (!(element instanceof HTMLElement) || element.dataset['plannerScroller'] === undefined) {
          return true
        }
        return pointer !== null && isInside(element, pointer)
      },
    }),
    [],
  )

  const follow = (event: DragMoveEvent | DragStartEvent): void => {
    const { activatorEvent } = event
    if (!(activatorEvent instanceof PointerEvent)) {
      return
    }
    const delta = 'delta' in event ? event.delta : { x: 0, y: 0 }
    const pointer = { x: activatorEvent.clientX + delta.x, y: activatorEvent.clientY + delta.y }
    pointerRef.current = pointer
    const direction = edgeDirection(pointer)
    if (direction === (pagingRef.current?.direction ?? 0)) {
      return
    }
    stopPaging()
    if (direction !== 0) {
      const step = (): void => {
        const paging = pagingRef.current
        if (paging === null) {
          return
        }
        pageRef.current(direction)
        pagingRef.current = { ...paging, moved: true, timer: window.setTimeout(step, PAGE_STEP_MS) }
      }
      pagingRef.current = { direction, moved: false, timer: window.setTimeout(step, PAGE_DELAY_MS) }
    }
  }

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
    stopPaging()
    pointerRef.current = null
    setActive(null)
    setActiveSource(null)
    setPreview(null)
    setListPreview(null)
  }, [stopPaging])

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
    autoScroll,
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
      follow(event)
      const column = columnsRef.current.values().next().value
      setCardWidth(column === undefined ? 0 : column.getBoundingClientRect().width - 4)
    },
    onDragMove: (event) => {
      follow(event)
      updatePreview(event)
    },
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
