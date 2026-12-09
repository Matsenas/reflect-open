import { describe, expect, it } from 'vitest'
import { timeOnDay, type GoogleCalendarEvent } from '../../google-calendar/lib/google-events.ts'
import { planTaskEventSync, type TaskEventTarget } from './task-event-sync.ts'

const OPTIONS = { calendarId: 'primary', allowDeletes: true }

function target(overrides: Partial<TaskEventTarget> = {}): TaskEventTarget {
  return {
    key: 'task-1',
    title: 'Write report',
    note: 'daily/2026-12-09.md',
    date: '2026-12-09',
    time: { start: 600, end: 660 },
    done: false,
    ...overrides,
  }
}

function event(overrides: Partial<GoogleCalendarEvent> = {}): GoogleCalendarEvent {
  return {
    id: 'e1:1',
    calendarId: 'primary',
    account: 'me@example.com',
    eventId: 'e1',
    title: 'Write report',
    startsAt: timeOnDay('2026-12-09', 600),
    endsAt: timeOnDay('2026-12-09', 660),
    allDay: false,
    color: null,
    editable: true,
    seriesId: null,
    done: false,
    location: null,
    hasGuests: false,
    taskNote: 'daily/2026-12-09.md',
    ...overrides,
  }
}

describe('planTaskEventSync', () => {
  it('leaves a task and its matching event alone, and pairs them', () => {
    const sync = planTaskEventSync([target()], [event()], OPTIONS)
    expect(sync.operations).toEqual([])
    expect(sync.pairs.get('task-1')?.eventId).toBe('e1')
  })

  it('creates an event for a new task, all-day ones as free time', () => {
    const sync = planTaskEventSync([target({ time: null })], [], OPTIONS)
    expect(sync.operations).toEqual([
      {
        kind: 'insert',
        calendarId: 'primary',
        body: {
          summary: 'Write report',
          start: { date: '2026-12-09' },
          end: { date: '2026-12-10' },
          transparency: 'transparent',
          extendedProperties: {
            private: {
              reflectTask: '1',
              reflectNote: 'daily/2026-12-09.md',
              reflectDone: 'false',
            },
          },
        },
        sendUpdates: 'none',
        conference: false,
      },
    ])
  })

  it('moves the event of a task moved to another day and note, instead of a new one', () => {
    const moved = target({ date: '2026-12-11', note: 'daily/2026-12-11.md', time: null })
    const sync = planTaskEventSync([moved], [event()], OPTIONS)
    expect(sync.operations).toHaveLength(1)
    expect(sync.operations[0]).toMatchObject({
      kind: 'patch',
      eventId: 'e1',
      body: {
        start: { date: '2026-12-11', dateTime: null },
        end: { date: '2026-12-12', dateTime: null },
        extendedProperties: { private: { reflectNote: 'daily/2026-12-11.md' } },
      },
    })
  })

  it('renames the event of a renamed task and marks it done', () => {
    const sync = planTaskEventSync(
      [target({ title: 'Send report', done: true })],
      [event()],
      OPTIONS,
    )
    expect(sync.operations[0]).toMatchObject({
      kind: 'patch',
      body: {
        summary: 'Send report',
        extendedProperties: { private: { reflectDone: 'true' } },
      },
    })
  })

  it('removes an event whose task is gone, only when allowed', () => {
    expect(planTaskEventSync([], [event()], OPTIONS).operations).toEqual([
      { kind: 'delete', calendarId: 'primary', eventId: 'e1', sendUpdates: 'none' },
    ])
    expect(
      planTaskEventSync([], [event()], { ...OPTIONS, allowDeletes: false }).operations,
    ).toEqual([])
  })
})
