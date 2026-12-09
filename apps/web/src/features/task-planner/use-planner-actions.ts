import { useMemo } from 'react'
import {
  AppError,
  errorMessage,
  isDaily,
  todaysDailyTarget,
  type InsertTaskTarget,
  type OpenTask,
} from '@reflect/core'
import { useAppServices, useCoreServices } from '@/services/services-provider.tsx'
import { placeTask, retitleTask, type PlannerTask, type TaskPlacement } from './lib/planner-task.ts'
import {
  addSubtask,
  insertChildLines,
  readTaskNotes,
  removeTaskBlock,
  setTaskNotes,
  taskChildLines,
  type TaskLine,
} from './lib/task-children.ts'
import { setTaskGroupTag } from './lib/task-group.ts'
import { nextOccurrence } from './lib/task-meta.ts'
import { MINUTES_PER_DAY, type TimeRange } from './lib/task-schedule.ts'
import type { GoogleCalendarEvent } from '../google-calendar/lib/google-events.ts'
import { SNAP_MINUTES } from './lib/week-layout.ts'

/**
 * The planner's writes. Every one edits the task's note: a change to the
 * task's own line is a `TaskCommands` command (shown on the rows at once and
 * written in order per note; a failed write reports itself), and a change
 * beneath it (notes, subtodos) is a source edit of the note, whose failure
 * surfaces once as a failed operation.
 */
export interface PlannerActions {
  /**
   * Change a task's schedule, group, duration and/or repeat in one write.
   * Putting a task on a day moves it into that day's daily note, with its
   * subtodos and notes; a task from another note gets a link back to it.
   * `title` renames the task in the same write.
   */
  readonly place: (item: PlannerTask, placement: TaskPlacement, title?: string) => void
  /** Drop the time written in the task, once its event holds it. */
  readonly forgetTime: (item: PlannerTask) => void
  /**
   * Check or uncheck a task. Checking a repeating task adds its next occurrence.
   */
  readonly toggle: (item: PlannerTask) => void
  /**
   * Add a task to today's daily note, tagged for the group.
   */
  readonly add: (text: string, groupTag: string | null) => void
  /**
   * Take the task off the calendar, into the list without a date. A task in
   * a daily note leaves it: back to the note its trailing `[[link]]` names,
   * without that link, else to the Tasks note.
   */
  readonly unschedule: (item: PlannerTask, groupTag?: string | null) => void
  readonly remove: (item: PlannerTask) => void
  /**
   * Add a copy of the task at the end of its list in its note.
   */
  readonly duplicate: (item: PlannerTask) => void
  readonly rename: (item: PlannerTask, title: string) => void
  /**
   * Put the task on today's calendar starting now, for its duration.
   */
  readonly startNow: (item: PlannerTask) => void
  readonly addSubtask: (item: PlannerTask, text: string) => void
  /**
   * The task's notes: the plain bullets directly under it in its note.
   */
  readonly readNotes: (item: PlannerTask) => Promise<string>
  readonly setNotes: (item: PlannerTask, notes: string) => void
  readonly copyTitle: (item: PlannerTask) => void
}

/**
 * The task's Markdown with a link to `noteTitle` at the end, unless it links
 * there already.
 */
export function withOriginLink(markdown: string, noteTitle: string): string {
  const title = noteTitle.trim()
  if (title === '' || markdown.includes(`[[${title}]]`) || markdown.includes(`[[${title}|`)) {
    return markdown
  }
  return `${markdown.trimEnd()} [[${title}]]`
}

/** The note undated tasks from daily notes go to when they name no other. */
const TASKS_NOTE_TITLE = 'Tasks'

function noteTarget(notePath: string, noteTitle: string): InsertTaskTarget {
  return { notePath, noteTitle, dailyDate: null, isPinned: false, pinnedOrder: null }
}

const TRAILING_LINK_RE = /\s*\[\[([^[\]|]+)\]\]\s*$/

/**
 * The note named by the `[[link]]` that ends the task (as
 * {@link withOriginLink} adds it), and the task without it; null when it
 * ends with no link, or with a date's.
 */
export function takeOriginLink(markdown: string): { title: string; rest: string } | null {
  const match = TRAILING_LINK_RE.exec(markdown)
  const title = match?.[1]?.trim()
  if (match === null || title === undefined || title === '' || /^\d{4}-\d{2}-\d{2}$/.test(title)) {
    return null
  }
  return { title, rest: markdown.slice(0, match.index).trimEnd() }
}

function lineOf(item: PlannerTask): TaskLine {
  return { markdown: item.task.markdown, checked: item.task.checked, occurrence: item.occurrence }
}

/**
 * The Google events Reflect keeps for tasks, as the actions need them.
 */
export interface TaskEventLink {
  readonly eventFor: (key: string) => GoogleCalendarEvent | undefined
  /** Move a task's event to `time` on `date`, all-day when null. */
  readonly retime: (event: GoogleCalendarEvent, date: string, time: TimeRange | null) => void
}

export function usePlannerActions(today: string, taskEvents?: TaskEventLink): PlannerActions {
  const {
    tasks: taskService,
    noteDocuments,
    noteLinkResolver,
    noteCreation,
    graphSession,
    clock,
  } = useCoreServices()
  const { operations, clipboard } = useAppServices()

  return useMemo(() => {
    const { commands } = taskService
    const run = (label: string, write: () => Promise<unknown>): void => {
      write().catch((cause: unknown) => {
        operations.start(label).fail(errorMessage(cause))
      })
    }
    // Typed text goes through the draft of the row, the one way a command
    // writes new text for a task.
    const write = (task: OpenTask, markdown: string): Promise<void> => {
      commands.setDraft(task, markdown)
      return commands.commit(task)
    }
    const edit = (item: PlannerTask, markdown: string): void => {
      if (markdown !== item.task.markdown) {
        void write(item.task, markdown)
      }
    }
    const editNote = async (
      notePath: string,
      transform: (source: string) => string,
    ): Promise<void> => {
      const { session } = graphSession.get()
      if (session === null) {
        throw new AppError('noGraph', 'No graph is open.')
      }
      // The index holds the edit when the commit resolves, and the task rows
      // follow the index, so the new subtodo or note shows without a refresh.
      await noteDocuments.commitSourceEdit(notePath, transform, {
        generation: session.generation,
      })
    }
    const editSource = (item: PlannerTask, transform: (source: string) => string) => {
      return editNote(item.task.notePath, transform)
    }
    // Add the task to `target` as `markdown`, carry the lines under it
    // along, then take it out of its old note.
    const moveToNote = async (
      item: PlannerTask,
      target: InsertTaskTarget,
      markdown: string,
    ): Promise<void> => {
      const children = taskChildLines(
        await noteDocuments.readSource(item.task.notePath),
        lineOf(item),
      )
      const added = commands.add(target)
      await write(added, markdown)
      if (children.length === 0) {
        await commands.remove([item.task])
        return
      }
      await editNote(added.notePath, (source) => insertChildLines(source, markdown, children))
      await editSource(item, (source) => removeTaskBlock(source, lineOf(item)))
    }
    const placeInNote = (item: PlannerTask, placement: TaskPlacement, title?: string): void => {
      // The new text is built from the renamed task; the write still finds
      // the task by its old text.
      const base =
        title === undefined || title.trim() === item.title
          ? item
          : { ...item, task: { ...item.task, markdown: retitleTask(item, title) } }
      const schedule = placement.schedule
      if (schedule === undefined || schedule === null || item.task.dailyDate === schedule.date) {
        // In its own day's daily note an all-day task needs no date written.
        const own = schedule !== undefined && schedule !== null && schedule.time === null
        edit(item, placeTask(base, own ? { ...placement, schedule: null } : placement))
        return
      }
      let markdown = placeTask(base, {
        ...placement,
        schedule: schedule.time === null ? null : schedule,
      })
      if (item.task.dailyDate === null) {
        markdown = withOriginLink(markdown, item.task.noteTitle)
      }
      run('Moving task', () => moveToNote(item, todaysDailyTarget(schedule.date), markdown))
    }
    // A task with an event keeps its time there, fixed to the moment it was
    // planned for; the note only says the day.
    const place = (item: PlannerTask, placement: TaskPlacement, title?: string): void => {
      const schedule = placement.schedule
      const event =
        schedule === undefined || schedule === null ? undefined : taskEvents?.eventFor(item.key)
      if (event === undefined || schedule === undefined || schedule === null) {
        placeInNote(item, placement, title)
        return
      }
      taskEvents?.retime(event, schedule.date, schedule.time)
      placeInNote(item, { ...placement, schedule: { date: schedule.date, time: null } }, title)
    }
    const copyAfter = (item: PlannerTask, markdown: string): Promise<void> => {
      return write(commands.continueAfter(item.task), markdown)
    }

    return {
      place,
      forgetTime: (item) => {
        if (item.schedule !== null) {
          placeInNote(item, { schedule: { date: item.schedule.date, time: null } })
        }
      },
      unschedule: (item, groupTag) => {
        const placement = { schedule: null, ...(groupTag === undefined ? {} : { groupTag }) }
        if (item.task.dailyDate === null) {
          edit(item, placeTask(item, placement))
          return
        }
        run('Moving task', async () => {
          const { session } = graphSession.get()
          if (session === null) {
            throw new AppError('noGraph', 'No graph is open.')
          }
          let markdown = placeTask(item, placement)
          let target: InsertTaskTarget | null = null
          const origin = takeOriginLink(markdown)
          if (origin !== null) {
            const found = await noteLinkResolver.resolveWikiTarget(origin.title, session.generation)
            if (found.kind === 'resolved' && !isDaily(found.path)) {
              target = noteTarget(found.path, origin.title)
              markdown = origin.rest
            }
          }
          if (target === null) {
            const tasksNote = await noteCreation.resolveOrCreateNoteWithTitle(
              TASKS_NOTE_TITLE,
              session.generation,
            )
            if (tasksNote.kind !== 'resolved' && tasksNote.kind !== 'created') {
              throw new AppError('notFound', `Couldn’t open the ${TASKS_NOTE_TITLE} note.`)
            }
            target = noteTarget(tasksNote.path, TASKS_NOTE_TITLE)
          }
          await moveToNote(item, target, markdown)
        })
      },
      toggle: (item) => {
        const { task, repeat, schedule } = item
        if (!task.checked && repeat !== null) {
          const next = {
            date: nextOccurrence(schedule?.date ?? today, repeat),
            time: schedule?.time ?? null,
          }
          void copyAfter(item, placeTask(item, { schedule: next }))
        }
        void commands.toggle([task])
      },
      add: (text, groupTag) => {
        void write(commands.add(todaysDailyTarget(today)), setTaskGroupTag(text, groupTag))
      },
      remove: (item) => void commands.remove([item.task]),
      duplicate: (item) => void copyAfter(item, item.task.markdown),
      rename: (item, title) => {
        if (title.trim() !== '' && title.trim() !== item.title) {
          edit(item, retitleTask(item, title))
        }
      },
      startNow: (item) => {
        const now = new Date(clock.now())
        const minutes = now.getHours() * 60 + now.getMinutes()
        const snapped = Math.floor(minutes / SNAP_MINUTES) * SNAP_MINUTES
        const start = Math.min(snapped, MINUTES_PER_DAY - item.duration)
        const time = { start, end: start + item.duration }
        place(item, { schedule: { date: today, time } })
      },
      addSubtask: (item, text) => {
        if (text.trim() !== '') {
          run('Adding subtodo', () => {
            return editSource(item, (source) => addSubtask(source, lineOf(item), text))
          })
        }
      },
      readNotes: async (item) => {
        return readTaskNotes(await noteDocuments.readSource(item.task.notePath), lineOf(item))
      },
      setNotes: (item, notes) => {
        run('Saving notes', () => {
          return editSource(item, (source) => setTaskNotes(source, lineOf(item), notes))
        })
      },
      copyTitle: (item) => {
        run('Copying title', async () => {
          await clipboard.writeText(item.title)
        })
      },
    }
  }, [
    clipboard,
    clock,
    graphSession,
    noteCreation,
    noteDocuments,
    noteLinkResolver,
    operations,
    taskEvents,
    taskService,
    today,
  ])
}
