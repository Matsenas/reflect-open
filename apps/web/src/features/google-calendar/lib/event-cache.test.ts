import { describe, expect, it } from 'vitest'
import { GoogleEventCache, type CacheStorage } from './event-cache.ts'
import type { GoogleCalendarEvent } from './google-events.ts'

function memoryStorage(): CacheStorage & { data: Map<string, string> } {
  const data = new Map<string, string>()
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value)
    },
    removeItem: (key) => {
      data.delete(key)
    },
  }
}

const EVENT: GoogleCalendarEvent = {
  id: 'a',
  calendarId: 'me@example.com',
  account: 'me@example.com',
  eventId: 'a',
  title: 'Standup',
  startsAt: 1,
  endsAt: 2,
  allDay: false,
  color: null,
  editable: true,
  seriesId: null,
  done: false,
  location: null,
  hasGuests: false,
  taskNote: null,
}

describe('GoogleEventCache', () => {
  it('keeps a week’s events across instances', () => {
    const storage = memoryStorage()
    new GoogleEventCache(storage).write('week', [EVENT], 10)
    expect(new GoogleEventCache(storage).read('week')).toEqual({ savedAt: 10, events: [EVENT] })
  })

  it('keeps only the newest weeks', () => {
    const cache = new GoogleEventCache(memoryStorage())
    for (let week = 0; week < 20; week += 1) {
      cache.write(`week-${week}`, [EVENT], week)
    }
    expect(cache.read('week-0')).toBeUndefined()
    expect(cache.read('week-19')?.savedAt).toBe(19)
  })

  it('reads damaged data as empty and survives missing storage', () => {
    const storage = memoryStorage()
    storage.data.set('reflect.googleCalendar.events.v1', '{"week":{"savedAt":"x"}}')
    expect(new GoogleEventCache(storage).read('week')).toBeUndefined()
    const none = new GoogleEventCache(null)
    none.write('week', [EVENT], 1)
    expect(none.read('week')).toBeUndefined()
  })
})
