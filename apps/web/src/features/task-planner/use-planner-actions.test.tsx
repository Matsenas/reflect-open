import { todaysDailyTarget, type OpenTask, type TaskService } from '@reflect/core'
import {
  createTestCoreServices,
  createTestDatabaseService,
  makeOpenTask,
} from '@reflect/core/testing'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderHookInApp } from '@/test-utils/render-in-app.tsx'
import { buildPlannerTasks, type PlannerTask } from './lib/planner-task.ts'
import { takeOriginLink, usePlannerActions, withOriginLink } from './use-planner-actions.ts'

const TODAY = '2026-12-09'
const NEW_ROW = makeOpenTask({ notePath: `daily/${TODAY}.md`, astPath: [9], markdown: '' })

const commands = {
  setDraft: vi.fn<(task: OpenTask, markdown: string) => void>(),
  commit: vi.fn<(task: OpenTask) => Promise<void>>(),
  toggle: vi.fn<(tasks: readonly OpenTask[]) => Promise<void>>(),
  remove: vi.fn<(tasks: readonly OpenTask[]) => Promise<void>>(),
  add: vi.fn<(target: unknown) => OpenTask>(),
  continueAfter: vi.fn<(task: OpenTask) => OpenTask>(),
}

beforeEach(() => {
  commands.setDraft.mockReset()
  commands.commit.mockReset().mockResolvedValue()
  commands.toggle.mockReset().mockResolvedValue()
  commands.remove.mockReset().mockResolvedValue()
  commands.add.mockReset().mockReturnValue(NEW_ROW)
  commands.continueAfter.mockReset().mockReturnValue(NEW_ROW)
})

function plannerTask(markdown: string, overrides: Partial<OpenTask> = {}): PlannerTask {
  const [item] = buildPlannerTasks([
    makeOpenTask({ markdown, notePath: 'notes/plan.md', noteTitle: 'Plan', ...overrides }),
  ]).values()
  if (item === undefined) {
    throw new Error('no planner task')
  }
  return item
}

async function renderActions(source = '') {
  // Only the commands are read by the planner's writes.
  const tasks = { commands } as unknown as TaskService
  const core = createTestCoreServices({ database: createTestDatabaseService(), tasks })
  vi.spyOn(core.noteDocuments, 'readSource').mockResolvedValue(source)
  const { result } = await renderHookInApp(() => usePlannerActions(TODAY), { core })
  return result.current
}

describe('usePlannerActions', () => {
  it('adds a task to today’s daily note with its group tag', async () => {
    const actions = await renderActions()

    actions.add('Call the bank', 'work')

    expect(commands.add).toHaveBeenCalledWith(todaysDailyTarget(TODAY))
    expect(commands.setDraft).toHaveBeenCalledWith(NEW_ROW, 'Call the bank #work')
    expect(commands.commit).toHaveBeenCalledWith(NEW_ROW)
  })

  it('writes a time into a task that stays in its daily note, and nothing unchanged', async () => {
    const actions = await renderActions()
    const item = plannerTask('Write report', {
      notePath: `daily/${TODAY}.md`,
      noteTitle: TODAY,
      dailyDate: TODAY,
    })

    actions.place(item, { schedule: { date: TODAY, time: { start: 600, end: 660 } } })
    actions.place(item, {})
    actions.place(item, { schedule: { date: TODAY, time: null } })

    expect(commands.setDraft).toHaveBeenCalledTimes(1)
    expect(commands.setDraft).toHaveBeenCalledWith(
      item.task,
      `Write report [[${TODAY}]] 10:00-11:00`,
    )
    expect(commands.add).not.toHaveBeenCalled()
  })

  it('moves a task put on a day into that daily note, linking back to its note', async () => {
    const actions = await renderActions('- [ ] Write report\n')
    const item = plannerTask('Write report')

    actions.place(item, { schedule: { date: '2026-12-10', time: null } })

    await vi.waitFor(() => expect(commands.remove).toHaveBeenCalledWith([item.task]))
    expect(commands.add).toHaveBeenCalledWith(todaysDailyTarget('2026-12-10'))
    expect(commands.setDraft).toHaveBeenCalledWith(NEW_ROW, 'Write report [[Plan]]')
  })

  it('completes a repeating task after adding its next occurrence', async () => {
    const actions = await renderActions()
    const item = plannerTask('Water plants')
    const repeating: PlannerTask = {
      ...item,
      repeat: 'daily',
      schedule: { date: TODAY, time: null },
    }

    actions.toggle(repeating)

    expect(commands.continueAfter).toHaveBeenCalledWith(item.task)
    expect(commands.setDraft).toHaveBeenCalledWith(NEW_ROW, expect.stringContaining('Water'))
    expect(commands.commit).toHaveBeenCalledWith(NEW_ROW)
    expect(commands.toggle).toHaveBeenCalledWith([item.task])
    expect(commands.continueAfter.mock.invocationCallOrder[0]).toBeLessThan(
      commands.toggle.mock.invocationCallOrder[0]!,
    )
  })

  it('toggles a task that does not repeat without copying it', async () => {
    const actions = await renderActions()
    const item = plannerTask('Buy milk')

    actions.toggle(item)

    expect(commands.continueAfter).not.toHaveBeenCalled()
    expect(commands.toggle).toHaveBeenCalledWith([item.task])
  })

  it('duplicates a task at the end of its list and removes a task', async () => {
    const actions = await renderActions()
    const item = plannerTask('Plan trip')

    actions.duplicate(item)
    actions.remove(item)

    expect(commands.continueAfter).toHaveBeenCalledWith(item.task)
    expect(commands.setDraft).toHaveBeenCalledWith(NEW_ROW, item.task.markdown)
    expect(commands.remove).toHaveBeenCalledWith([item.task])
  })
})

describe('origin links', () => {
  it('reads back the link a moved task was given, but not a date', () => {
    expect(takeOriginLink(withOriginLink('Write report #work', 'Plan'))).toEqual({
      title: 'Plan',
      rest: 'Write report #work',
    })
    expect(takeOriginLink('Call [[Ann]] later')).toBeNull()
    expect(takeOriginLink('Review [[2026-12-09]]')).toBeNull()
  })
})

describe('unschedule', () => {
  it('only drops the date of a task outside daily notes', async () => {
    const actions = await renderActions()
    const item = plannerTask(`Write report [[${TODAY}]] 10:00-11:00`)

    actions.unschedule(item, 'home')

    expect(commands.setDraft).toHaveBeenCalledWith(item.task, 'Write report #home')
    expect(commands.add).not.toHaveBeenCalled()
  })
})
