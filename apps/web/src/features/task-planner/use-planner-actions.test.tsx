import { todaysDailyTarget, type OpenTask, type TaskService } from '@reflect/core'
import {
  createTestCoreServices,
  createTestDatabaseService,
  makeOpenTask,
} from '@reflect/core/testing'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderHookInApp } from '@/test-utils/render-in-app.tsx'
import { buildPlannerTasks, type PlannerTask } from './lib/planner-task.ts'
import { usePlannerActions } from './use-planner-actions.ts'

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

function plannerTask(markdown: string): PlannerTask {
  const [item] = buildPlannerTasks([makeOpenTask({ markdown, notePath: 'notes/plan.md' })]).values()
  if (item === undefined) {
    throw new Error('no planner task')
  }
  return item
}

async function renderActions() {
  // Only the commands are read by the planner's writes.
  const tasks = { commands } as unknown as TaskService
  const { result } = await renderHookInApp(() => usePlannerActions(TODAY), {
    core: createTestCoreServices({ database: createTestDatabaseService(), tasks }),
  })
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

  it('writes a new schedule as the task’s text, and nothing when it is unchanged', async () => {
    const actions = await renderActions()
    const item = plannerTask('Write report')

    actions.place(item, { schedule: { date: TODAY, time: null } })
    actions.place(item, {})

    expect(commands.setDraft).toHaveBeenCalledTimes(1)
    const [task, markdown] = commands.setDraft.mock.calls[0]!
    expect(task).toBe(item.task)
    expect(markdown).toContain('Write report')
    expect(markdown).not.toBe(item.task.markdown)
    expect(commands.commit).toHaveBeenCalledWith(item.task)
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
