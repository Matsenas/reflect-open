import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import { DndContext, DragOverlay } from '@dnd-kit/core'
import { addDaysToIsoDate } from '@reflect/utils'
import { formatShortDate, getUserWeekStart } from '@reflect/core'
import { routeForPath } from '@reflect/app'
import { useNoteLinkNavigation } from '@/hooks/use-note-link-navigation.ts'
import { useToday } from '@/lib/use-today.ts'
import { useDateFormat, useTimeFormat, useWeekStartDay } from '@/providers/settings-provider.tsx'
import { useCoreServices } from '@/services/services-provider.tsx'
import { useStore } from '@/lib/use-store.ts'
import { listOrderSignature, placeInListOrder, sortByListOrder } from './lib/list-order.ts'
import type { DragSource } from './lib/planner-dnd.ts'
import { buildPlannerTasks, comparePlannerTasks, type PlannerTask } from './lib/planner-task.ts'
import { parseQuickAdd } from './lib/quick-add.ts'
import { INBOX_GROUP_ID, resolvePlannerGroups, type PlannerColorId } from './lib/task-group.ts'
import { formatDuration, REPEAT_LABELS } from './lib/task-meta.ts'
import { DEFAULT_DURATION_MINUTES, type TimeRange } from './lib/task-schedule.ts'
import { formatMinutes, minutesToOffset } from './lib/week-layout.ts'
import { barColorStyle, PLANNER_CARD_CLASS_NAME } from './planner-card-style.ts'
import {
  PlannerContext,
  type PlannerContextValue,
  type PlannerSelection,
} from './planner-context.ts'
import { PlannerHeader } from './planner-header.tsx'
import { PlannerSidebar } from './planner-sidebar.tsx'
import { ALL_TAB } from './planner-tabs.tsx'
import { TaskEventContent } from './planner-task-content.tsx'
import { useDefaultCalendarColor } from '../google-calendar/use-google-calendar.ts'
import { usePlannerActions, type TaskEventLink } from './use-planner-actions.ts'
import { useRetimeTaskEvent } from './use-task-event-sync.ts'
import type { GoogleCalendarEvent } from '../google-calendar/lib/google-events.ts'
import { usePlannerDisplay } from './use-planner-display.ts'
import { usePlannerDrag, type PlannerDrop } from './use-planner-drag.ts'
import { usePlannerGroupDefinitions, usePlannerListOrder } from './use-planner-settings.ts'
import { WeekGrid, type WeekGridHandle } from './week-grid.tsx'
import { useTimeZone } from './use-time-zone.ts'
import {
  GoogleEventDetails,
  type EventTaskBinding,
  type GoogleEventDetailsHandle,
} from '../google-calendar/google-event-details.tsx'

const RECENTLY_COMPLETED_MS = 7 * 24 * 60 * 60 * 1000
const NO_CHILDREN: readonly PlannerTask[] = []

function isTypingTarget(target: EventTarget): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))
  )
}

/**
 * The planner: Reflect's own tasks as todos in coloured lists on the left,
 * and a week calendar on the right to drag them into.
 *
 * Nothing here is a second task store. A list is the task's first `#tag`; a
 * calendar slot is its `[[YYYY-MM-DD]]` due date plus an optional
 * `HH:MM-HH:MM` after it; a length and a repeat are `(45m)` and `(weekly)`;
 * notes and subtodos are the bullets and tasks nested under it. Every action
 * edits the task's note, so the Tasks list, the notes and this view always
 * show the same tasks.
 *
 * Keys: N new todo, ← / → change week, T today, Esc clears the selection; ⌫
 * deletes the selected calendar item. On the todo under the pointer or open
 * in the editor, D toggles done, ⌘C copies its title, ⌫ deletes it.
 */
function hasModifier(event: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean }): boolean {
  return event.metaKey || event.ctrlKey || event.shiftKey
}

export function TaskPlannerScreen(): ReactElement {
  const { tasks: taskService, clock } = useCoreServices()
  const weekStartDay = useWeekStartDay()
  const dateFormat = useDateFormat()
  const timeFormat = useTimeFormat()
  const today = useToday()
  const navigateNoteLink = useNoteLinkNavigation()
  const rootRef = useRef<HTMLDivElement>(null)
  const newTodoRef = useRef<HTMLInputElement>(null)
  const gridRef = useRef<WeekGridHandle>(null)
  const taskColor = useDefaultCalendarColor()
  const timeZone = useTimeZone()
  const [initialWeek] = useState(() => getUserWeekStart(today, weekStartDay))
  // The first day in view: the header names its week, and the arrows step
  // a week from it.
  const [firstVisibleDay, setFirstVisibleDay] = useState(initialWeek)
  const showWeek = useCallback((date: string) => {
    gridRef.current?.showWeek(date)
  }, [])
  const goToToday = useCallback(() => {
    showWeek(getUserWeekStart(today, weekStartDay))
  }, [showWeek, weekStartDay, today])
  const [tab, setTab] = useState(ALL_TAB)
  const [expandedKey, setExpandedKey] = useState<string | null>(null)
  const [hoveredKey, setHoveredKey] = useState<string | null>(null)
  const [selection, setSelection] = useState<PlannerSelection | null>(null)
  const detailsRef = useRef<GoogleEventDetailsHandle>(null)
  // An event's details with unsaved edits or an open dialog keep it selected.
  const select = useCallback((next: PlannerSelection | null) => {
    if (detailsRef.current?.isLocked() !== true) {
      setSelection(next)
    }
  }, [])
  const displayControl = usePlannerDisplay()
  const { display } = displayControl

  const { open, completed } = useStore(taskService)
  // Completed tasks stay on the calendar, struck, as a record of the week.
  useEffect(() => taskService.includeCompleted(), [taskService])

  const itemsByKey = useMemo(
    () => buildPlannerTasks([...(completed ?? []), ...(open ?? [])]),
    [completed, open],
  )

  const { definitions, setColor, remove } = usePlannerGroupDefinitions()
  const { order, updateOrder } = usePlannerListOrder()
  const groups = useMemo(() => {
    const groupIds = [...itemsByKey.values()]
      .filter((item) => !item.task.checked)
      .map((item) => item.groupId)
    return resolvePlannerGroups(definitions, groupIds)
  }, [definitions, itemsByKey])
  const groupsById = useMemo(() => new Map(groups.map((group) => [group.id, group])), [groups])
  const colorOf = useCallback(
    (groupId: string): PlannerColorId => groupsById.get(groupId)?.color ?? 'gray',
    [groupsById],
  )

  const itemsByDate = useMemo(() => {
    const byDate = new Map<string, PlannerTask[]>()
    for (const item of itemsByKey.values()) {
      if (item.schedule !== null) {
        byDate.set(item.schedule.date, [...(byDate.get(item.schedule.date) ?? []), item])
      }
    }
    for (const items of byDate.values()) {
      items.sort(comparePlannerTasks)
    }
    return byDate
  }, [itemsByKey])

  // What the todo list shows, split into top-level rows per list and subtodos
  // per parent. A subtodo whose parent is not shown is listed on its own.
  const { listed, children, counts, total } = useMemo(() => {
    const recentlyDone = clock.now() - RECENTLY_COMPLETED_MS
    const visible = new Map<string, PlannerTask>()
    for (const item of itemsByKey.values()) {
      const shown = item.task.checked
        ? display.completed && item.task.updatedAt >= recentlyDone
        : // A daily note's tasks stay listed; only a written date hides one.
          display.scheduled || item.schedule === null || item.implied
      if (shown) {
        visible.set(item.key, item)
      }
    }
    const topLevel = new Map<string, PlannerTask[]>()
    const nested = new Map<string, PlannerTask[]>()
    const openCounts = new Map<string, number>()
    let openTotal = 0
    for (const item of visible.values()) {
      const parentKey =
        item.parentKey !== null && visible.has(item.parentKey) ? item.parentKey : null
      const bucket = parentKey === null ? topLevel : nested
      const bucketKey = parentKey ?? item.groupId
      bucket.set(bucketKey, [...(bucket.get(bucketKey) ?? []), item])
      if (!item.task.checked) {
        openCounts.set(item.groupId, (openCounts.get(item.groupId) ?? 0) + 1)
        openTotal += 1
      }
    }
    for (const [groupId, items] of topLevel) {
      topLevel.set(groupId, sortByListOrder(items, order))
    }
    return { listed: topLevel, children: nested, counts: openCounts, total: openTotal }
  }, [clock, display.completed, display.scheduled, itemsByKey, order])

  const taskEventsRef = useRef<ReadonlyMap<string, GoogleCalendarEvent>>(new Map())
  const retimeTaskEvent = useRetimeTaskEvent()
  const taskEventLink = useMemo<TaskEventLink>(() => {
    return {
      eventFor: (key) => taskEventsRef.current.get(key),
      retime: retimeTaskEvent,
    }
  }, [retimeTaskEvent])
  const actions = usePlannerActions(today, taskEventLink)
  const openNote = useCallback(
    (item: PlannerTask, openInNewWindow: boolean) => {
      navigateNoteLink({ target: routeForPath(item.task.notePath), openInNewWindow })
    },
    [navigateNoteLink],
  )
  const describe = useCallback(
    (item: PlannerTask): string | null => {
      const parts: string[] = []
      if (item.schedule !== null) {
        const { date, time } = item.schedule
        const day = date === today ? 'Today' : formatShortDate(date, dateFormat)
        parts.push(
          time === null
            ? day
            : `${day} ${formatMinutes(time.start, timeFormat)} – ${formatMinutes(time.end, timeFormat)}`,
        )
      } else if (item.duration !== DEFAULT_DURATION_MINUTES) {
        parts.push(formatDuration(item.duration))
      }
      if (item.repeat !== null) {
        parts.push(REPEAT_LABELS[item.repeat])
      }
      return parts.length === 0 ? null : parts.join(' · ')
    },
    [dateFormat, timeFormat, today],
  )

  const onResize = useCallback(
    (item: PlannerTask, time: TimeRange) => {
      if (item.schedule !== null) {
        actions.place(item, { schedule: { date: item.schedule.date, time } })
      }
    },
    [actions],
  )
  const onAdd = useCallback(
    (input: string) => {
      const { text, group } = parseQuickAdd(input, groups)
      const target = group ?? groupsById.get(tab === ALL_TAB ? INBOX_GROUP_ID : tab)
      if (text !== '') {
        actions.add(text, target?.tag ?? null)
      }
    },
    [actions, groups, groupsById, tab],
  )
  const onDrop = useCallback(
    (item: PlannerTask, source: DragSource, drop: PlannerDrop) => {
      if (drop.kind === 'schedule') {
        actions.place(item, { schedule: drop.schedule })
        return
      }
      const group = groupsById.get(drop.groupId)
      if (group === undefined) {
        return
      }
      const live = new Set([...itemsByKey.values()].map(listOrderSignature))
      const list = listed.get(group.id) ?? []
      updateOrder((current) => placeInListOrder(current, list, item, drop.index, live))
      // A card dragged off the calendar into the list is unscheduled too; a
      // row moved to another list takes that list's tag. A row moved within
      // its own list only changes the order.
      if (source === 'calendar') {
        actions.unschedule(item, item.groupId === group.id ? undefined : group.tag)
      } else if (item.groupId !== group.id) {
        actions.place(item, { groupTag: group.tag })
      }
    },
    [actions, groupsById, itemsByKey, listed, updateOrder],
  )
  const selectedTask = selection?.task
  const taskBinding = useMemo<EventTaskBinding | undefined>(() => {
    return selectedTask === undefined
      ? selectedTask
      : {
          done: selectedTask.task.checked,
          toggle: () => actions.toggle(selectedTask),
          remove: () => actions.remove(selectedTask),
          saved: ({ title, date, time }) => {
            actions.place(selectedTask, { schedule: { date, time } }, title)
          },
        }
  }, [actions, selectedTask])
  const drag = usePlannerDrag(
    (taskKey) => itemsByKey.get(taskKey),
    onDrop,
    (direction) => gridRef.current?.pageFromEdge(direction),
  )
  const planner = useMemo<PlannerContextValue>(
    () => ({
      groups,
      colorOf,
      childrenOf: (taskKey) => children.get(taskKey) ?? NO_CHILDREN,
      actions,
      today,
      expandedKey,
      setExpandedKey,
      setHoveredKey,
      describe,
      openNote,
      selectedKey: selection?.key ?? null,
      select,
      listPreview: drag.listPreview,
    }),
    [
      actions,
      children,
      colorOf,
      describe,
      drag.listPreview,
      expandedKey,
      groups,
      openNote,
      select,
      selection,
      today,
    ],
  )

  useEffect(() => {
    rootRef.current?.focus({ preventScroll: true })
  }, [])

  const activeItem = itemsByKey.get(hoveredKey ?? expandedKey ?? '')
  return (
    <div
      ref={rootRef}
      tabIndex={-1}
      aria-label="Planner"
      onPointerDown={(event) => {
        // A press anywhere in the planner but on a calendar item clears the
        // selection. Presses in an event's details panel (a portal) do not.
        const { target } = event
        if (
          target instanceof Element &&
          event.currentTarget.contains(target) &&
          !target.closest('[data-planner-selectable]')
        ) {
          select(null)
        }
      }}
      onKeyDown={(event) => {
        if (event.altKey || isTypingTarget(event.target)) {
          return
        }
        // Keys pressed in the details panel or its menus reach here through
        // the portal; only ⌫ (delete the event) is the planner's.
        if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) {
          if ((event.key === 'Backspace' || event.key === 'Delete') && selection?.event) {
            event.preventDefault()
            detailsRef.current?.requestDelete()
          } else if (event.key.toLowerCase() === 'd' && selection?.event && !hasModifier(event)) {
            event.preventDefault()
            detailsRef.current?.toggleDone()
          }
          return
        }
        const key = event.key.toLowerCase()
        if (event.metaKey || event.ctrlKey) {
          const hasSelection = (window.getSelection()?.toString() ?? '') !== ''
          if (key === 'c' && activeItem !== undefined && !hasSelection) {
            event.preventDefault()
            actions.copyTitle(activeItem)
          }
          return
        }
        if (key === 'escape' && selection !== null) {
          select(null)
        } else if ((key === 'backspace' || key === 'delete') && selection?.event !== undefined) {
          event.preventDefault()
          detailsRef.current?.requestDelete()
        } else if (key === 'd' && selection?.event !== undefined) {
          detailsRef.current?.toggleDone()
        } else if ((key === 'backspace' || key === 'delete') && selection !== null) {
          event.preventDefault()
          selection.remove?.()
          setSelection(null)
        } else if (key === 'arrowleft') {
          showWeek(addDaysToIsoDate(firstVisibleDay, -7))
        } else if (key === 'arrowright') {
          showWeek(addDaysToIsoDate(firstVisibleDay, 7))
        } else if (key === 't') {
          goToToday()
        } else if (key === 'n') {
          event.preventDefault()
          newTodoRef.current?.focus()
        } else if (key === 'd' && activeItem !== undefined) {
          actions.toggle(activeItem)
        } else if ((key === 'backspace' || key === 'delete') && activeItem !== undefined) {
          actions.remove(activeItem)
          setHoveredKey(null)
        }
      }}
      className="flex h-full min-h-0 flex-col outline-none"
    >
      <PlannerHeader
        weekStart={firstVisibleDay}
        weekEnd={addDaysToIsoDate(firstVisibleDay, 6)}
        onPrevious={() => showWeek(addDaysToIsoDate(firstVisibleDay, -7))}
        onNext={() => showWeek(addDaysToIsoDate(firstVisibleDay, 7))}
        onToday={goToToday}
        today={today}
        weekStartDay={weekStartDay}
        onPickDay={(date) => showWeek(getUserWeekStart(date, weekStartDay))}
      />
      <PlannerContext value={planner}>
        <DndContext
          sensors={drag.sensors}
          autoScroll={drag.autoScroll}
          collisionDetection={drag.collisionDetection}
          onDragStart={drag.onDragStart}
          onDragMove={drag.onDragMove}
          onDragOver={drag.onDragOver}
          onDragEnd={drag.onDragEnd}
          onDragCancel={drag.onDragCancel}
        >
          <div className="flex min-h-0 flex-1">
            <PlannerSidebar
              listed={listed}
              counts={counts}
              total={total}
              tab={groupsById.has(tab) ? tab : ALL_TAB}
              onTabChange={setTab}
              displayControl={displayControl}
              newTodoRef={newTodoRef}
              onAdd={onAdd}
              onColorChange={(group, color) => {
                if (group.tag !== null) {
                  setColor(group.tag, color)
                }
              }}
              onRemoveGroup={(group) => {
                if (group.tag !== null) {
                  remove(group.tag)
                }
              }}
              onCreateGroup={setColor}
            />
            <WeekGrid
              // Drawn afresh in a new time zone: every event at its new local time.
              key={timeZone}
              ref={gridRef}
              initialWeek={firstVisibleDay}
              onFirstVisibleDayChange={setFirstVisibleDay}
              firstVisibleDay={firstVisibleDay}
              today={today}
              itemsByDate={itemsByDate}
              tasksLoaded={open !== undefined && completed !== undefined}
              forgetTime={actions.forgetTime}
              taskEventsRef={taskEventsRef}
              preview={drag.preview}
              registerColumn={drag.registerColumn}
              onOpen={openNote}
              onResize={onResize}
            />
          </div>
          <DragOverlay dropAnimation={null} modifiers={drag.overlayModifiers}>
            {drag.active === null ? null : (
              // The card the task becomes on the calendar: a day column wide
              // and as tall as its duration.
              <div
                style={{
                  ...barColorStyle(taskColor),
                  ...(drag.cardWidth > 0 ? { width: drag.cardWidth } : {}),
                  height: Math.max(minutesToOffset(drag.active.duration) - 2, 18),
                }}
                className={`${PLANNER_CARD_CLASS_NAME} cursor-grabbing overflow-hidden py-0.5 pr-1.5 pl-3 text-xs leading-5 shadow-md select-none`}
              >
                <TaskEventContent item={drag.active} />
              </div>
            )}
          </DragOverlay>
        </DndContext>
      </PlannerContext>
      {selection?.event === undefined || selection.anchor === undefined ? null : (
        <GoogleEventDetails
          key={selection.key}
          ref={detailsRef}
          event={selection.event}
          task={taskBinding}
          anchor={selection.anchor}
          onClose={() => {
            setSelection(null)
            rootRef.current?.focus({ preventScroll: true })
          }}
        />
      )}
    </div>
  )
}
