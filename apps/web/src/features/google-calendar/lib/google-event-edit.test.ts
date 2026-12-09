import { describe, expect, it } from 'vitest'
import {
  deleteScopes,
  draftFromDetails,
  endSeriesBefore,
  formatRepeat,
  localTime,
  parseRepeat,
  planDelete,
  planDone,
  planSave,
  repeatLabel,
  reschedulesGuests,
  saveScopes,
  type EventResource,
  type GoogleEventDetails,
} from './google-event-edit.ts'

function at(date: string, minutes: number): string {
  return new Date(localTime(date, minutes)).toISOString()
}

const oneOff: GoogleEventDetails = {
  calendarId: 'me@example.com',
  event: {
    id: 'e1',
    summary: 'Call',
    start: { dateTime: at('2026-12-03', 600) },
    end: { dateTime: at('2026-12-03', 660) },
    attendees: [
      { email: 'me@example.com', self: true, organizer: true, responseStatus: 'accepted' },
      { email: 'ann@example.com', responseStatus: 'needsAction' },
    ],
    organizer: { self: true },
  },
  series: null,
}

const series: EventResource = {
  id: 's1',
  summary: 'Standup',
  start: { dateTime: at('2026-12-01', 540), timeZone: 'Europe/Tallinn' },
  end: { dateTime: at('2026-12-01', 555), timeZone: 'Europe/Tallinn' },
  recurrence: ['RRULE:FREQ=WEEKLY;BYDAY=TU', 'EXDATE:20261215T070000Z'],
}

const occurrence: GoogleEventDetails = {
  calendarId: 'me@example.com',
  event: {
    id: 's1_20261208',
    recurringEventId: 's1',
    summary: 'Standup',
    start: { dateTime: at('2026-12-08', 540) },
    end: { dateTime: at('2026-12-08', 555) },
    originalStartTime: { dateTime: at('2026-12-08', 540) },
  },
  series,
}

describe('repeat rules', () => {
  it('reads and writes the rules the editor shows', () => {
    const rule = parseRepeat(['RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;COUNT=5'])
    expect(rule).toEqual({
      frequency: 'WEEKLY',
      interval: 2,
      weekdays: ['MO', 'WE'],
      end: { kind: 'count', count: 5 },
      raw: null,
    })
    expect(formatRepeat(rule!, false)).toBe('RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;COUNT=5')
    expect(repeatLabel(rule)).toBe('Every 2 weeks on Mon, Wed, 5 times')
  })

  it('keeps a rule it cannot show as it is', () => {
    const line = 'RRULE:FREQ=MONTHLY;BYDAY=2TU'
    const rule = parseRepeat([line])
    expect(rule?.raw).toBe(line)
    expect(formatRepeat(rule!, false)).toBe(line)
    expect(repeatLabel(rule)).toBe('Custom repeat')
  })

  it('names the common rules', () => {
    expect(repeatLabel(null)).toBe('Does not repeat')
    expect(repeatLabel(parseRepeat(['RRULE:FREQ=DAILY']))).toBe('Daily')
    expect(repeatLabel(parseRepeat(['RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR']))).toBe(
      'Every weekday',
    )
  })

  it('ends a series the second before an occurrence', () => {
    expect(
      endSeriesBefore(['RRULE:FREQ=DAILY;COUNT=9', 'EXDATE:x'], {
        dateTime: '2026-12-08T07:00:00Z',
      }),
    ).toEqual(['RRULE:FREQ=DAILY;UNTIL=20261208T065959Z', 'EXDATE:x'])
    expect(endSeriesBefore(['RRULE:FREQ=DAILY'], { date: '2026-12-08' })).toEqual([
      'RRULE:FREQ=DAILY;UNTIL=20261207',
    ])
  })
})

describe('draftFromDetails', () => {
  it('reads a timed event on the local clock and skips the organizer’s answer', () => {
    const draft = draftFromDetails(oneOff)
    expect(draft).toMatchObject({
      title: 'Call',
      allDay: false,
      startDate: '2026-12-03',
      startMinutes: 600,
      endMinutes: 660,
      response: null,
      repeat: null,
      reminders: { kind: 'default' },
    })
    expect(draft.guests.map((guest) => guest.email)).toEqual(['me@example.com', 'ann@example.com'])
  })

  it('gives an all-day event its last day and a series its rule', () => {
    const draft = draftFromDetails({
      ...occurrence,
      event: { id: 'a', start: { date: '2026-12-03' }, end: { date: '2026-12-05' } },
    })
    expect(draft).toMatchObject({ allDay: true, startDate: '2026-12-03', endDate: '2026-12-04' })
    expect(draft.repeat?.weekdays).toEqual(['TU'])
  })
})

describe('planSave', () => {
  it('patches only what changed on a one-off, quietly', () => {
    const original = draftFromDetails(oneOff)
    expect(planSave(oneOff, original, { ...original, title: 'Call Ann' }, 'this')).toEqual([
      {
        kind: 'patch',
        calendarId: 'me@example.com',
        eventId: 'e1',
        body: { summary: 'Call Ann' },
        sendUpdates: 'none',
        conference: false,
      },
    ])
  })

  it('tells guests when the guest list changes, and moves calendars after', () => {
    const original = draftFromDetails(oneOff)
    const operations = planSave(
      oneOff,
      original,
      { ...original, guests: original.guests.slice(0, 1), calendarId: 'team@example.com' },
      'this',
    )
    expect(operations.map((operation) => [operation.kind, operation.sendUpdates])).toEqual([
      ['patch', 'all'],
      ['move', 'all'],
    ])
  })

  it('asks for a Meet call through the conference request', () => {
    const original = draftFromDetails(oneOff)
    const [operation] = planSave(oneOff, original, { ...original, addMeet: true }, 'this')
    expect(operation).toMatchObject({ kind: 'patch', conference: true })
  })

  it('changes one occurrence of a series on its own', () => {
    const original = draftFromDetails(occurrence)
    const [operation] = planSave(
      occurrence,
      original,
      { ...original, startMinutes: 600, endMinutes: 615 },
      'this',
    )
    expect(operation).toMatchObject({ kind: 'patch', eventId: 's1_20261208' })
    expect(operation?.kind === 'patch' && operation.body['start']).toMatchObject({
      dateTime: at('2026-12-08', 600),
    })
  })

  it('moves the whole series as the occurrence moved', () => {
    const original = draftFromDetails(occurrence)
    const [operation] = planSave(
      occurrence,
      original,
      { ...original, startDate: '2026-12-09', endDate: '2026-12-09', startMinutes: 600 },
      'all',
    )
    expect(operation).toMatchObject({ kind: 'patch', eventId: 's1' })
    const body = operation?.kind === 'patch' ? operation.body : {}
    expect(body['start']).toMatchObject({ dateTime: at('2026-12-02', 600) })
    expect(body['recurrence']).toEqual(['EXDATE:20261215T070000Z', 'RRULE:FREQ=WEEKLY;BYDAY=WE'])
  })

  it('splits the series for this and the following occurrences', () => {
    const original = draftFromDetails(occurrence)
    const operations = planSave(occurrence, original, { ...original, title: 'Sync' }, 'following')
    expect(operations).toHaveLength(2)
    expect(operations[0]).toMatchObject({
      kind: 'patch',
      eventId: 's1',
      body: {
        recurrence: [
          `RRULE:FREQ=WEEKLY;BYDAY=TU;UNTIL=${new Date(localTime('2026-12-08', 540) - 1000)
            .toISOString()
            .replaceAll(/[-:]/g, '')
            .replace(/\.\d{3}/, '')}`,
          'EXDATE:20261215T070000Z',
        ],
      },
    })
    expect(operations[1]).toMatchObject({
      kind: 'insert',
      body: { summary: 'Sync', recurrence: ['RRULE:FREQ=WEEKLY;BYDAY=TU'] },
    })
  })

  it('treats the following occurrences from the first as the whole series', () => {
    const first: GoogleEventDetails = {
      ...occurrence,
      event: { ...occurrence.event, originalStartTime: series.start },
    }
    const original = draftFromDetails(first)
    const [operation] = planSave(first, original, { ...original, title: 'Sync' }, 'following')
    expect(operation).toMatchObject({ kind: 'patch', eventId: 's1', body: { summary: 'Sync' } })
  })

  it('offers no single occurrence for a new rule or calendar', () => {
    const original = draftFromDetails(occurrence)
    expect(saveScopes(occurrence, original, { ...original, title: 'x' })).toEqual([
      'this',
      'following',
      'all',
    ])
    expect(saveScopes(occurrence, original, { ...original, repeat: null })).toEqual([
      'following',
      'all',
    ])
    expect(saveScopes(oneOff, original, original)).toEqual([])
  })
})

describe('planDelete', () => {
  it('deletes a one-off, an occurrence, the rest or the whole series', () => {
    expect(deleteScopes(oneOff)).toEqual([])
    expect(planDelete(oneOff, 'this')).toMatchObject([{ kind: 'delete', eventId: 'e1' }])
    expect(planDelete(occurrence, 'this')).toMatchObject([
      { kind: 'delete', eventId: 's1_20261208' },
    ])
    expect(planDelete(occurrence, 'all')).toMatchObject([{ kind: 'delete', eventId: 's1' }])
    expect(planDelete(occurrence, 'following')).toMatchObject([{ kind: 'patch', eventId: 's1' }])
  })

  it('ticks an occurrence done on its own copy', () => {
    expect(planDone(occurrence, true)).toMatchObject({
      kind: 'patch',
      eventId: 's1_20261208',
      body: { extendedProperties: { private: { reflectDone: 'true' } } },
    })
  })
})

describe('reschedulesGuests', () => {
  it('asks only when the times of an event with other people change', () => {
    const original = draftFromDetails(oneOff)
    expect(reschedulesGuests(original, { ...original, startMinutes: 630 })).toBe(true)
    expect(reschedulesGuests(original, { ...original, title: 'Call Ann' })).toBe(false)
    const alone = { ...original, guests: original.guests.filter((guest) => guest.self) }
    expect(reschedulesGuests(alone, { ...alone, startMinutes: 630 })).toBe(false)
  })

  it('emails the guests about a save they were asked about', () => {
    const original = draftFromDetails(oneOff)
    const [patch] = planSave(oneOff, original, { ...original, startMinutes: 630 }, 'this', true)
    expect(patch?.sendUpdates).toBe('all')
  })
})
