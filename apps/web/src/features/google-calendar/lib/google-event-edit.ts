import { z } from 'zod'
import { addDaysToIsoDate } from '@reflect/utils'
import { DONE_PROPERTY } from './google-events.ts'

/**
 * Editing one Google Calendar event from the planner: the full event as the
 * details panel reads it, the draft the panel edits, and the Calendar API
 * calls that save a draft or delete the event, for one occurrence of a
 * recurring event, it and the ones after, or the whole series.
 */

const detailTimeSchema = z.object({
  dateTime: z.string().optional(),
  date: z.string().optional(),
  timeZone: z.string().optional(),
})

const attendeeSchema = z.object({
  email: z.string().optional(),
  displayName: z.string().optional(),
  self: z.boolean().optional(),
  organizer: z.boolean().optional(),
  optional: z.boolean().optional(),
  resource: z.boolean().optional(),
  responseStatus: z.string().optional(),
})

const entryPointSchema = z.looseObject({
  entryPointType: z.string().optional(),
  uri: z.string().optional(),
  label: z.string().optional(),
})

/**
 * One event resource with everything the details panel shows. The
 * conference is kept whole so a split series can carry it over.
 */
export const eventDetailsSchema = z.looseObject({
  id: z.string(),
  status: z.string().optional(),
  summary: z.string().optional(),
  description: z.string().optional(),
  location: z.string().optional(),
  start: detailTimeSchema.optional(),
  end: detailTimeSchema.optional(),
  originalStartTime: detailTimeSchema.optional(),
  recurringEventId: z.string().optional(),
  recurrence: z.array(z.string()).optional(),
  attendees: z.array(attendeeSchema).optional(),
  organizer: z
    .object({
      email: z.string().optional(),
      displayName: z.string().optional(),
      self: z.boolean().optional(),
    })
    .optional(),
  guestsCanModify: z.boolean().optional(),
  guestsCanInviteOthers: z.boolean().optional(),
  hangoutLink: z.string().optional(),
  conferenceData: z
    .looseObject({
      entryPoints: z.array(entryPointSchema).optional(),
      conferenceSolution: z.looseObject({ name: z.string().optional() }).optional(),
    })
    .optional(),
  reminders: z
    .object({
      useDefault: z.boolean().optional(),
      overrides: z
        .array(z.object({ method: z.string().optional(), minutes: z.number() }))
        .optional(),
    })
    .optional(),
  extendedProperties: z
    .object({
      private: z.record(z.string(), z.string()).optional(),
      shared: z.record(z.string(), z.string()).optional(),
    })
    .optional(),
  colorId: z.string().optional(),
  transparency: z.string().optional(),
  visibility: z.string().optional(),
})

export type EventResource = z.infer<typeof eventDetailsSchema>

/**
 * An event as the details panel opens it: the occurrence the user clicked,
 * and its series when it is one occurrence of a recurring event.
 */
export interface GoogleEventDetails {
  readonly calendarId: string
  readonly event: EventResource
  readonly series: EventResource | null
}

export type Weekday = 'MO' | 'TU' | 'WE' | 'TH' | 'FR' | 'SA' | 'SU'

export const WEEKDAYS: readonly Weekday[] = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU']

export type RepeatFrequency = 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY'

export type RepeatEnd =
  | { readonly kind: 'never' }
  | { readonly kind: 'until'; readonly date: string }
  | { readonly kind: 'count'; readonly count: number }

/**
 * How an event repeats, as far as the repeat editor shows it.
 */
export interface RepeatRule {
  readonly frequency: RepeatFrequency
  readonly interval: number
  /** The weekdays of a weekly rule; empty means the start's weekday. */
  readonly weekdays: readonly Weekday[]
  readonly end: RepeatEnd
  /**
   * The series' own `RRULE:` line when it uses parts the editor does not
   * show (the second Tuesday, say). Saved unchanged unless the rule is edited.
   */
  readonly raw: string | null
}

export type ResponseStatus = 'accepted' | 'tentative' | 'declined' | 'needsAction'

export interface DraftGuest {
  readonly email: string
  readonly displayName: string | null
  readonly responseStatus: ResponseStatus
  readonly organizer: boolean
  readonly self: boolean
  readonly optional: boolean
}

/**
 * The reminders: the calendar's defaults, or the minutes before the event
 * of each popup (none at all when empty).
 */
export type ReminderSetting =
  | { readonly kind: 'default' }
  | { readonly kind: 'custom'; readonly minutes: readonly number[] }

/**
 * What the details panel edits. Times are on the local clock; an all-day
 * event's `endDate` is its last day.
 */
export interface EventDraft {
  readonly title: string
  readonly description: string
  readonly location: string
  readonly guests: readonly DraftGuest[]
  readonly allDay: boolean
  readonly startDate: string
  readonly startMinutes: number
  readonly endDate: string
  readonly endMinutes: number
  readonly repeat: RepeatRule | null
  readonly reminders: ReminderSetting
  readonly calendarId: string
  /** The user's answer to the invitation; null when not invited. */
  readonly response: ResponseStatus | null
  /** Add a Google Meet call on save. */
  readonly addMeet: boolean
}

export type EditScope = 'this' | 'following' | 'all'

export type SendUpdates = 'all' | 'none'

/**
 * One Calendar API call. `conference` asks Google to read or create the
 * event's conference (`conferenceDataVersion=1`).
 */
export type EventOperation =
  | {
      readonly kind: 'patch'
      readonly calendarId: string
      readonly eventId: string
      readonly body: Record<string, unknown>
      readonly sendUpdates: SendUpdates
      readonly conference: boolean
    }
  | {
      readonly kind: 'insert'
      readonly calendarId: string
      readonly body: Record<string, unknown>
      readonly sendUpdates: SendUpdates
      readonly conference: boolean
    }
  | {
      readonly kind: 'delete'
      readonly calendarId: string
      readonly eventId: string
      readonly sendUpdates: SendUpdates
    }
  | {
      readonly kind: 'move'
      readonly calendarId: string
      readonly eventId: string
      readonly destination: string
      readonly sendUpdates: SendUpdates
    }

const RESPONSES: readonly ResponseStatus[] = ['accepted', 'tentative', 'declined', 'needsAction']
const FREQUENCIES: readonly RepeatFrequency[] = ['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY']
const MINUTES_PER_DAY = 24 * 60

function asResponse(value: string | undefined): ResponseStatus {
  return RESPONSES.find((response) => response === value) ?? 'needsAction'
}

function pad(value: number, length = 2): string {
  return String(value).padStart(length, '0')
}

/**
 * A local date as `YYYY-MM-DD`.
 */
export function isoDateOf(time: Date): string {
  return `${time.getFullYear()}-${pad(time.getMonth() + 1)}-${pad(time.getDate())}`
}

function dayNumber(date: string): number {
  return Math.round(Date.parse(`${date}T00:00:00Z`) / 86_400_000)
}

function daysBetween(from: string, to: string): number {
  return dayNumber(to) - dayNumber(from)
}

/**
 * The local time `minutes` into `date`, as epoch milliseconds.
 */
export function localTime(date: string, minutes: number): number {
  const time = new Date(`${date}T00:00:00`)
  time.setMinutes(minutes)
  return time.getTime()
}

function localParts(time: number): { date: string; minutes: number } {
  const value = new Date(time)
  return { date: isoDateOf(value), minutes: value.getHours() * 60 + value.getMinutes() }
}

/**
 * The weekday of an ISO date, as an RRULE code.
 */
export function weekdayOf(date: string): Weekday {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay()
  return WEEKDAYS[(day + 6) % 7] ?? 'MO'
}

function untilToDate(value: string): string | null {
  const match = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z?))?$/.exec(value)
  if (match === null) {
    return null
  }
  const [, year, month, day, hour, minute, second, utc] = match
  if (hour === undefined) {
    return `${year}-${month}-${day}`
  }
  const iso = `${year}-${month}-${day}T${hour}:${minute}:${second}${utc === 'Z' ? 'Z' : ''}`
  return isoDateOf(new Date(iso))
}

/**
 * The editor's view of a series' recurrence lines; null when it does not
 * repeat.
 */
export function parseRepeat(recurrence: readonly string[] | undefined): RepeatRule | null {
  const line = recurrence?.find((entry) => entry.startsWith('RRULE:'))
  if (line === undefined) {
    return null
  }
  const parts = new Map(
    line
      .slice('RRULE:'.length)
      .split(';')
      .map((part) => {
        const [key = '', value = ''] = part.split('=')
        return [key.toUpperCase(), value] as const
      }),
  )
  const frequency = FREQUENCIES.find((value) => value === parts.get('FREQ'))
  const known = new Set(['FREQ', 'INTERVAL', 'BYDAY', 'UNTIL', 'COUNT', 'WKST'])
  const days = (parts.get('BYDAY') ?? '').split(',').filter((day) => day !== '')
  const weekdays = WEEKDAYS.filter((day) => days.includes(day))
  const plainDays = weekdays.length === days.length
  const shown =
    frequency !== undefined &&
    [...parts.keys()].every((key) => known.has(key)) &&
    (days.length === 0 || (frequency === 'WEEKLY' && plainDays))
  const until = parts.get('UNTIL')
  const count = Number(parts.get('COUNT'))
  const untilDate = until === undefined ? null : untilToDate(until)
  let end: RepeatEnd = { kind: 'never' }
  if (untilDate !== null) {
    end = { kind: 'until', date: untilDate }
  } else if (Number.isSafeInteger(count) && count > 0) {
    end = { kind: 'count', count }
  }
  return {
    frequency: frequency ?? 'DAILY',
    interval: Math.max(Number(parts.get('INTERVAL') ?? '1') || 1, 1),
    weekdays: plainDays ? weekdays : [],
    end,
    raw: shown ? null : line,
  }
}

function untilValue(date: string, allDay: boolean): string {
  if (allDay) {
    return date.replaceAll('-', '')
  }
  // The end of that local day, in UTC as the RFC asks for a timed series.
  return compactUtc(localTime(date, MINUTES_PER_DAY) - 1000)
}

function compactUtc(time: number): string {
  return new Date(time)
    .toISOString()
    .replaceAll(/[-:]/g, '')
    .replace(/\.\d{3}/, '')
}

/**
 * The `RRULE:` line for a rule.
 */
export function formatRepeat(rule: RepeatRule, allDay: boolean): string {
  if (rule.raw !== null) {
    return rule.raw
  }
  const parts = [`FREQ=${rule.frequency}`]
  if (rule.interval > 1) {
    parts.push(`INTERVAL=${rule.interval}`)
  }
  if (rule.frequency === 'WEEKLY' && rule.weekdays.length > 0) {
    const ordered = WEEKDAYS.filter((day) => rule.weekdays.includes(day))
    parts.push(`BYDAY=${ordered.join(',')}`)
  }
  if (rule.end.kind === 'until') {
    parts.push(`UNTIL=${untilValue(rule.end.date, allDay)}`)
  } else if (rule.end.kind === 'count') {
    parts.push(`COUNT=${rule.end.count}`)
  }
  return `RRULE:${parts.join(';')}`
}

const WEEKDAY_NAMES: Record<Weekday, string> = {
  MO: 'Mon',
  TU: 'Tue',
  WE: 'Wed',
  TH: 'Thu',
  FR: 'Fri',
  SA: 'Sat',
  SU: 'Sun',
}

export function weekdayName(day: Weekday): string {
  return WEEKDAY_NAMES[day]
}

const UNITS: Record<RepeatFrequency, string> = {
  DAILY: 'day',
  WEEKLY: 'week',
  MONTHLY: 'month',
  YEARLY: 'year',
}

const ADVERBS: Record<RepeatFrequency, string> = {
  DAILY: 'Daily',
  WEEKLY: 'Weekly',
  MONTHLY: 'Monthly',
  YEARLY: 'Yearly',
}

/**
 * A short description of a rule: `Weekly on Mon, Wed`, `Every 2 days`.
 */
export function repeatLabel(rule: RepeatRule | null): string {
  if (rule === null) {
    return 'Does not repeat'
  }
  if (rule.raw !== null) {
    return 'Custom repeat'
  }
  const ordered = WEEKDAYS.filter((day) => rule.weekdays.includes(day))
  const weekdaysOnly = ordered.length === 5 && !ordered.includes('SA') && !ordered.includes('SU')
  let label: string
  if (rule.frequency === 'WEEKLY' && rule.interval === 1 && weekdaysOnly) {
    label = 'Every weekday'
  } else if (rule.interval === 1) {
    label = ADVERBS[rule.frequency]
  } else {
    label = `Every ${rule.interval} ${UNITS[rule.frequency]}s`
  }
  if (rule.frequency === 'WEEKLY' && ordered.length > 0 && !weekdaysOnly) {
    label += ` on ${ordered.map(weekdayName).join(', ')}`
  }
  if (rule.end.kind === 'until') {
    label += `, until ${rule.end.date}`
  } else if (rule.end.kind === 'count') {
    label += `, ${rule.end.count} times`
  }
  return label
}

function timesOf(event: EventResource): {
  allDay: boolean
  startDate: string
  startMinutes: number
  endDate: string
  endMinutes: number
} {
  const { start, end } = event
  if (start?.date !== undefined) {
    const last = end?.date === undefined ? start.date : addDaysToIsoDate(end.date, -1)
    return {
      allDay: true,
      startDate: start.date,
      startMinutes: 9 * 60,
      endDate: last < start.date ? start.date : last,
      endMinutes: 10 * 60,
    }
  }
  const startsAt = Date.parse(start?.dateTime ?? '')
  const endsAt = Date.parse(end?.dateTime ?? '')
  const from = localParts(Number.isNaN(startsAt) ? 0 : startsAt)
  const to = localParts(Number.isNaN(endsAt) ? 0 : endsAt)
  return {
    allDay: false,
    startDate: from.date,
    startMinutes: from.minutes,
    endDate: to.date,
    endMinutes: to.minutes,
  }
}

/**
 * The draft the details panel starts from.
 */
export function draftFromDetails(details: GoogleEventDetails): EventDraft {
  const { event, series } = details
  const guests: DraftGuest[] = (event.attendees ?? [])
    .filter((attendee) => attendee.email !== undefined && attendee.resource !== true)
    .map((attendee) => ({
      email: attendee.email ?? '',
      displayName: attendee.displayName ?? null,
      responseStatus: asResponse(attendee.responseStatus),
      organizer: attendee.organizer === true,
      self: attendee.self === true,
      optional: attendee.optional === true,
    }))
  const self = guests.find((guest) => guest.self)
  const reminders = event.reminders
  return {
    title: event.summary ?? '',
    description: event.description ?? '',
    location: event.location ?? '',
    guests,
    ...timesOf(event),
    repeat: parseRepeat(series?.recurrence ?? event.recurrence),
    reminders:
      reminders?.useDefault === false
        ? { kind: 'custom', minutes: (reminders.overrides ?? []).map((item) => item.minutes) }
        : { kind: 'default' },
    calendarId: details.calendarId,
    // The organizer's own copy lists them as a guest too; they need no answer.
    response: self === undefined || self.organizer ? null : self.responseStatus,
    addMeet: false,
  }
}

/**
 * Whether the event can be changed by the user: Google lets the organizer,
 * and guests the organizer allowed, change an event.
 */
export function canEditDetails(details: GoogleEventDetails): boolean {
  const { event } = details
  const invited = (event.attendees ?? []).some((attendee) => attendee.self === true)
  return !invited || event.organizer?.self === true || event.guestsCanModify === true
}

const DRAFT_KEYS: readonly (keyof EventDraft)[] = [
  'title',
  'description',
  'location',
  'guests',
  'allDay',
  'startDate',
  'startMinutes',
  'endDate',
  'endMinutes',
  'repeat',
  'reminders',
  'calendarId',
  'response',
  'addMeet',
]

/**
 * The fields the user changed, by draft key.
 */
export function changedFields(original: EventDraft, draft: EventDraft): Set<keyof EventDraft> {
  const changed = new Set<keyof EventDraft>()
  for (const key of DRAFT_KEYS) {
    if (JSON.stringify(original[key]) !== JSON.stringify(draft[key])) {
      changed.add(key)
    }
  }
  return changed
}

const TIME_KEYS: readonly (keyof EventDraft)[] = [
  'allDay',
  'startDate',
  'startMinutes',
  'endDate',
  'endMinutes',
]

/**
 * The scopes a save can apply to: none to ask about for a one-off event. A
 * changed rule or calendar belongs to the whole series, so a single
 * occurrence cannot take it.
 */
export function saveScopes(
  details: GoogleEventDetails,
  original: EventDraft,
  draft: EventDraft,
): EditScope[] {
  if (details.series === null) {
    return []
  }
  const changed = changedFields(original, draft)
  const seriesOnly = changed.has('repeat') || changed.has('calendarId')
  return seriesOnly ? ['following', 'all'] : ['this', 'following', 'all']
}

/**
 * The scopes a delete can apply to; none for a one-off event.
 */
export function deleteScopes(details: GoogleEventDetails): EditScope[] {
  return details.series === null ? [] : ['this', 'following', 'all']
}

function localTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone
}

function timesBody(
  allDay: boolean,
  startDate: string,
  startMinutes: number,
  endDate: string,
  endMinutes: number,
): { start: Record<string, unknown>; end: Record<string, unknown> } {
  if (allDay) {
    return {
      start: { date: startDate, dateTime: null, timeZone: null },
      end: { date: addDaysToIsoDate(endDate, 1), dateTime: null, timeZone: null },
    }
  }
  const timeZone = localTimeZone()
  const startsAt = localTime(startDate, startMinutes)
  const endsAt = Math.max(localTime(endDate, endMinutes), startsAt + 15 * 60_000)
  return {
    start: { dateTime: new Date(startsAt).toISOString(), timeZone, date: null },
    end: { dateTime: new Date(endsAt).toISOString(), timeZone, date: null },
  }
}

function draftTimesBody(draft: EventDraft): ReturnType<typeof timesBody> {
  return timesBody(
    draft.allDay,
    draft.startDate,
    draft.startMinutes,
    draft.endDate,
    draft.endMinutes,
  )
}

function attendeesBody(draft: EventDraft): Record<string, unknown>[] {
  return draft.guests.map((guest) => ({
    email: guest.email,
    ...(guest.displayName === null ? {} : { displayName: guest.displayName }),
    ...(guest.optional ? { optional: true } : {}),
    responseStatus: guest.self && draft.response !== null ? draft.response : guest.responseStatus,
  }))
}

function remindersBody(setting: ReminderSetting): Record<string, unknown> {
  return setting.kind === 'default'
    ? { useDefault: true, overrides: [] }
    : {
        useDefault: false,
        overrides: setting.minutes.map((minutes) => ({ method: 'popup', minutes })),
      }
}

function meetRequest(): Record<string, unknown> {
  return {
    createRequest: {
      requestId: crypto.randomUUID(),
      conferenceSolutionKey: { type: 'hangoutsMeet' },
    },
  }
}

/**
 * The body fields for the changed parts of a draft, times excepted.
 */
function fieldsBody(changed: Set<keyof EventDraft>, draft: EventDraft): Record<string, unknown> {
  const body: Record<string, unknown> = {}
  if (changed.has('title')) {
    body['summary'] = draft.title
  }
  if (changed.has('description')) {
    body['description'] = draft.description
  }
  if (changed.has('location')) {
    body['location'] = draft.location
  }
  if (changed.has('guests') || changed.has('response')) {
    body['attendees'] = attendeesBody(draft)
  }
  if (changed.has('reminders')) {
    body['reminders'] = remindersBody(draft.reminders)
  }
  if (draft.addMeet) {
    body['conferenceData'] = meetRequest()
  }
  return body
}

function sendUpdatesFor(changed: Set<keyof EventDraft>): SendUpdates {
  // Guests hear about being added or removed, and the organizer about an
  // answer; other edits stay quiet, as moving an event on the grid does.
  return changed.has('guests') || changed.has('response') ? 'all' : 'none'
}

function hasTimeChange(changed: Set<keyof EventDraft>): boolean {
  return TIME_KEYS.some((key) => changed.has(key))
}

/**
 * The recurrence lines with the rule replaced, keeping exceptions and extra
 * dates; empty when the event stops repeating.
 */
function withRule(recurrence: readonly string[], rule: string | null): string[] {
  const kept = recurrence.filter((line) => !line.startsWith('RRULE:'))
  return rule === null ? kept.filter((line) => !line.startsWith('EXDATE')) : [...kept, rule]
}

/**
 * The recurrence lines ending the series before `start`, the original start
 * of an occurrence.
 */
export function endSeriesBefore(
  recurrence: readonly string[],
  start: { dateTime?: string | undefined; date?: string | undefined },
): string[] {
  const until =
    start.date === undefined
      ? compactUtc(Date.parse(start.dateTime ?? '') - 1000)
      : addDaysToIsoDate(start.date, -1).replaceAll('-', '')
  return recurrence.map((line) => {
    if (!line.startsWith('RRULE:')) {
      return line
    }
    const parts = line
      .slice('RRULE:'.length)
      .split(';')
      .filter((part) => !/^(?:UNTIL|COUNT)=/i.test(part))
    return `RRULE:${[...parts, `UNTIL=${until}`].join(';')}`
  })
}

function sameStart(
  left: { dateTime?: string | undefined; date?: string | undefined } | undefined,
  right: { dateTime?: string | undefined; date?: string | undefined } | undefined,
): boolean {
  if (left?.date !== undefined || right?.date !== undefined) {
    return left?.date === right?.date
  }
  return Date.parse(left?.dateTime ?? '') === Date.parse(right?.dateTime ?? '')
}

function isFirstOccurrence(details: GoogleEventDetails): boolean {
  const { event, series } = details
  return series !== null && sameStart(event.originalStartTime ?? event.start, series.start)
}

/**
 * The rule a saved series runs by: the edited one, or the series' own with a
 * single weekday following the event when it moves to another day.
 */
function seriesRule(
  original: EventDraft,
  draft: EventDraft,
  changed: Set<keyof EventDraft>,
): RepeatRule | null {
  const rule = draft.repeat
  if (rule === null || changed.has('repeat') || rule.raw !== null) {
    return rule
  }
  const oldDay = weekdayOf(original.startDate)
  const newDay = weekdayOf(draft.startDate)
  if (rule.frequency === 'WEEKLY' && rule.weekdays.length === 1 && rule.weekdays[0] === oldDay) {
    return { ...rule, weekdays: [newDay] }
  }
  return rule
}

/**
 * The series' times moved as the occurrence was: by the same number of days,
 * to the draft's clock times and length.
 */
function shiftedSeriesTimes(
  series: EventResource,
  original: EventDraft,
  draft: EventDraft,
): ReturnType<typeof timesBody> {
  const seriesStart = timesOf(series).startDate
  const startDate = addDaysToIsoDate(seriesStart, daysBetween(original.startDate, draft.startDate))
  const endDate = addDaysToIsoDate(startDate, daysBetween(draft.startDate, draft.endDate))
  return timesBody(draft.allDay, startDate, draft.startMinutes, endDate, draft.endMinutes)
}

/**
 * A new series that carries on from the split occurrence with the draft's
 * values, copying what the draft does not hold from the old series.
 */
function continuationBody(
  details: GoogleEventDetails,
  series: EventResource,
  original: EventDraft,
  draft: EventDraft,
  changed: Set<keyof EventDraft>,
): Record<string, unknown> {
  const rule = seriesRule(original, draft, changed)
  const copied: Record<string, unknown> = {}
  for (const key of ['colorId', 'transparency', 'visibility', 'guestsCanModify'] as const) {
    if (series[key] !== undefined) {
      copied[key] = series[key]
    }
  }
  const conference = draft.addMeet ? meetRequest() : details.event.conferenceData
  const recurrence =
    rule === null
      ? []
      : withRule(
          (series.recurrence ?? []).filter((line) => !line.startsWith('EXDATE')),
          formatRepeat(rule, draft.allDay),
        )
  return {
    ...copied,
    summary: draft.title,
    description: draft.description,
    location: draft.location,
    attendees: attendeesBody(draft),
    reminders: remindersBody(draft.reminders),
    ...(conference === undefined ? {} : { conferenceData: conference }),
    ...draftTimesBody(draft),
    ...(recurrence.length > 0 ? { recurrence } : {}),
  }
}

function patch(
  calendarId: string,
  eventId: string,
  body: Record<string, unknown>,
  sendUpdates: SendUpdates,
): EventOperation {
  return {
    kind: 'patch',
    calendarId,
    eventId,
    body,
    sendUpdates,
    conference: 'conferenceData' in body,
  }
}

/**
 * The calls that save `draft` over the event, for `scope` when it is an
 * occurrence of a series (a one-off ignores it). Empty when nothing changed.
 * Guests hear about it with `notifyGuests`, else only when they are added,
 * removed or answered.
 */
export function planSave(
  details: GoogleEventDetails,
  original: EventDraft,
  draft: EventDraft,
  scope: EditScope,
  notifyGuests = false,
): EventOperation[] {
  const changed = changedFields(original, draft)
  if (changed.size === 0) {
    return []
  }
  const { calendarId, event, series } = details
  const sendUpdates = notifyGuests ? 'all' : sendUpdatesFor(changed)
  const moved = changed.has('calendarId')
  const moveTo = (eventId: string): EventOperation[] => {
    return moved
      ? [{ kind: 'move', calendarId, eventId, destination: draft.calendarId, sendUpdates }]
      : []
  }

  if (series === null) {
    const body = fieldsBody(changed, draft)
    if (hasTimeChange(changed) || (changed.has('repeat') && draft.repeat !== null)) {
      Object.assign(body, draftTimesBody(draft))
    }
    if (changed.has('repeat')) {
      body['recurrence'] = withRule(
        event.recurrence ?? [],
        draft.repeat === null ? null : formatRepeat(draft.repeat, draft.allDay),
      )
    }
    const operations: EventOperation[] =
      Object.keys(body).length > 0 ? [patch(calendarId, event.id, body, sendUpdates)] : []
    return [...operations, ...moveTo(event.id)]
  }

  const effective = scope === 'following' && isFirstOccurrence(details) ? 'all' : scope
  if (effective === 'this') {
    const body = fieldsBody(changed, draft)
    if (hasTimeChange(changed)) {
      Object.assign(body, draftTimesBody(draft))
    }
    return Object.keys(body).length > 0 ? [patch(calendarId, event.id, body, sendUpdates)] : []
  }

  if (effective === 'all') {
    const body = fieldsBody(changed, draft)
    if (hasTimeChange(changed)) {
      Object.assign(body, shiftedSeriesTimes(series, original, draft))
    }
    const rule = seriesRule(original, draft, changed)
    if (changed.has('repeat') || rule !== draft.repeat) {
      body['recurrence'] = withRule(
        series.recurrence ?? [],
        rule === null ? null : formatRepeat(rule, draft.allDay),
      )
    }
    const operations: EventOperation[] =
      Object.keys(body).length > 0 ? [patch(calendarId, series.id, body, sendUpdates)] : []
    return [...operations, ...moveTo(series.id)]
  }

  // This and the following occurrences: end the old series before this one
  // and start a new series here.
  const ended = patch(
    calendarId,
    series.id,
    { recurrence: endSeriesBefore(series.recurrence ?? [], event.originalStartTime ?? {}) },
    'none',
  )
  const body = continuationBody(details, series, original, draft, changed)
  return [
    ended,
    {
      kind: 'insert',
      calendarId: draft.calendarId,
      body,
      sendUpdates,
      conference: 'conferenceData' in body,
    },
  ]
}

/**
 * The calls that delete the event, or for an occurrence of a series the
 * `scope` of it.
 */
export function planDelete(details: GoogleEventDetails, scope: EditScope): EventOperation[] {
  const { calendarId, event, series } = details
  if (series === null) {
    return [{ kind: 'delete', calendarId, eventId: event.id, sendUpdates: 'none' }]
  }
  const effective = scope === 'following' && isFirstOccurrence(details) ? 'all' : scope
  if (effective === 'this') {
    return [{ kind: 'delete', calendarId, eventId: event.id, sendUpdates: 'none' }]
  }
  if (effective === 'all') {
    return [{ kind: 'delete', calendarId, eventId: series.id, sendUpdates: 'none' }]
  }
  return [
    patch(
      calendarId,
      series.id,
      { recurrence: endSeriesBefore(series.recurrence ?? [], event.originalStartTime ?? {}) },
      'none',
    ),
  ]
}

/**
 * The call that ticks the occurrence done or not, on the user's own copy.
 */
export function planDone(details: GoogleEventDetails, done: boolean): EventOperation {
  return patch(
    details.calendarId,
    details.event.id,
    { extendedProperties: { private: { [DONE_PROPERTY]: done ? 'true' : 'false' } } },
    'none',
  )
}

/**
 * The event's video call link, from its conference or a Meet link.
 */
export function meetingLink(event: EventResource): { uri: string; label: string } | null {
  const video = event.conferenceData?.entryPoints?.find((entry) => {
    return entry.entryPointType === 'video' && entry.uri !== undefined
  })
  if (video?.uri !== undefined) {
    const name = event.conferenceData?.conferenceSolution?.name ?? 'Video call'
    return { uri: video.uri, label: name }
  }
  return event.hangoutLink === undefined ? null : { uri: event.hangoutLink, label: 'Google Meet' }
}

/**
 * Whether saving `draft` reschedules an event that other people are on, which
 * asks first.
 */
export function reschedulesGuests(original: EventDraft, draft: EventDraft): boolean {
  const changed = changedFields(original, draft)
  return TIME_KEYS.some((key) => changed.has(key)) && original.guests.some((guest) => !guest.self)
}
