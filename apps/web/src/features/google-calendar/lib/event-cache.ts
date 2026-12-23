import { z } from 'zod'
import { safeParseJson } from '@reflect/utils'
import { googleCalendarEventSchema, type GoogleCalendarEvent } from './google-events.ts'

/**
 * The slice of `localStorage` the cache uses.
 */
export interface CacheStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

const STORAGE_KEY = 'reflect.googleCalendar.events.v1'
/** About a quarter of a year of weeks, for every combination of accounts. */
const MAX_ENTRIES = 16

const entrySchema = z.object({
  savedAt: z.number(),
  events: z.array(googleCalendarEventSchema),
})

const cacheSchema = z.record(z.string(), entrySchema).catch({})

export interface CachedEvents {
  readonly savedAt: number
  readonly events: readonly GoogleCalendarEvent[]
}

/**
 * The events Reflect last loaded for each week, kept on this machine so a
 * week shows at once on the next visit or launch while Google is asked again.
 * Unreadable or old-format data reads as empty.
 */
export class GoogleEventCache {
  readonly #storage: CacheStorage | null

  constructor(storage: CacheStorage | null) {
    this.#storage = storage
  }

  read(key: string): CachedEvents | undefined {
    return this.#readAll()[key]
  }

  write(key: string, events: readonly GoogleCalendarEvent[], savedAt: number): void {
    const entries = { ...this.#readAll(), [key]: { savedAt, events: [...events] } }
    const kept = Object.entries(entries)
      .sort(([, left], [, right]) => right.savedAt - left.savedAt)
      .slice(0, MAX_ENTRIES)
    this.#save(Object.fromEntries(kept))
  }

  clear(): void {
    try {
      this.#storage?.removeItem(STORAGE_KEY)
    } catch {
      // Storage that refuses is as good as empty.
    }
  }

  #readAll(): Record<string, CachedEvents> {
    try {
      const raw = this.#storage?.getItem(STORAGE_KEY) ?? null
      return raw === null ? {} : cacheSchema.parse(safeParseJson(raw))
    } catch {
      return {}
    }
  }

  #save(entries: Record<string, CachedEvents>): void {
    try {
      this.#storage?.setItem(STORAGE_KEY, JSON.stringify(entries))
    } catch {
      // Full or unavailable storage only costs the next launch its head start.
    }
  }
}
