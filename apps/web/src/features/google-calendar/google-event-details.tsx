import {
  useImperativeHandle,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
  type Ref,
} from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  Bell,
  CalendarDays,
  Check,
  Clock,
  Copy,
  MapPin,
  MoreHorizontal,
  Repeat,
  Trash2,
  UserRound,
  Video,
  X,
} from 'lucide-react'
import { formatDate } from '@reflect/utils'
import { Button } from '@/components/ui/button.tsx'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu.tsx'
import { Popover, PopoverContent } from '@/components/ui/popover.tsx'
import { Spinner } from '@/components/ui/spinner.tsx'
import { Switch } from '@/components/ui/switch.tsx'
import { cn } from '@/lib/utils.ts'
import { useSetting } from '@/providers/settings-provider.tsx'
import { useAppServices } from '@/services/services-provider.tsx'
import { formatMinutes } from '../task-planner/lib/week-layout.ts'
import {
  canEditDetails,
  changedFields,
  deleteScopes,
  draftFromDetails,
  localTime,
  meetingLink,
  planDelete,
  planDone,
  planSave,
  reschedulesGuests,
  repeatLabel,
  saveScopes,
  isoDateOf,
  type DraftGuest,
  type EditScope,
  type EventDraft,
  type GoogleEventDetails as EventDetails,
  type ReminderSetting,
  type ResponseStatus,
} from './lib/google-event-edit.ts'
import type { GoogleCalendarEvent } from './lib/google-events.ts'
import { GuestChangeDialog } from './guest-change-dialog.tsx'
import { RecurrenceScopeDialog } from './recurrence-scope-dialog.tsx'
import { RepeatDialog } from './repeat-dialog.tsx'
import { useGoogleCalendarService } from './use-google-calendar.ts'
import {
  GOOGLE_EVENT_DETAILS_QUERY_KEY,
  useGoogleEventActions,
} from './use-google-event-actions.ts'

/**
 * What the planner asks of the open details panel.
 */
export interface GoogleEventDetailsHandle {
  /** Delete the event, asking which occurrences first for a series. */
  requestDelete(): void
  /** Tick the event done, or not done; nothing while its details load. */
  toggleDone(): void
  /** Whether closing now would lose edits or a dialog the user is in. */
  isLocked(): boolean
}

interface EditorHandle extends GoogleEventDetailsHandle {
  hasDialog(): boolean
  discard(): void
}

/**
 * The planner task behind an event Reflect keeps for it. The task leads, so
 * the panel ticks, deletes and reschedules the task, and the event follows.
 */
export interface EventTaskBinding {
  readonly done: boolean
  readonly toggle: () => void
  readonly remove: () => void
  /** The title and times saved in the panel, for the task to take too. */
  readonly saved: (change: {
    readonly title: string
    readonly date: string
    readonly time: { readonly start: number; readonly end: number } | null
  }) => void
}

interface GoogleEventDetailsProps {
  ref?: Ref<GoogleEventDetailsHandle> | undefined
  event: GoogleCalendarEvent
  task?: EventTaskBinding | undefined
  /** The event's block on the grid, which the panel sits beside. */
  anchor: Element
  onClose: () => void
}

const REMINDER_CHOICES: readonly { value: string; label: string; setting: ReminderSetting }[] = [
  { value: 'default', label: 'Calendar default', setting: { kind: 'default' } },
  { value: 'none', label: 'No reminder', setting: { kind: 'custom', minutes: [] } },
  { value: '0', label: 'At start', setting: { kind: 'custom', minutes: [0] } },
  { value: '5', label: '5 minutes before', setting: { kind: 'custom', minutes: [5] } },
  { value: '10', label: '10 minutes before', setting: { kind: 'custom', minutes: [10] } },
  { value: '15', label: '15 minutes before', setting: { kind: 'custom', minutes: [15] } },
  { value: '30', label: '30 minutes before', setting: { kind: 'custom', minutes: [30] } },
  { value: '60', label: '1 hour before', setting: { kind: 'custom', minutes: [60] } },
  { value: '1440', label: '1 day before', setting: { kind: 'custom', minutes: [1440] } },
]

const RESPONSE_LABELS: Record<ResponseStatus, string> = {
  accepted: 'Going',
  tentative: 'Maybe',
  declined: 'Not going',
  needsAction: 'Going?',
}

const RESPONSES: readonly ResponseStatus[] = ['accepted', 'tentative', 'declined', 'needsAction']

const EMAIL_PATTERN = /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/

function reminderValue(setting: ReminderSetting): string {
  if (setting.kind === 'default') {
    return 'default'
  }
  if (setting.minutes.length === 0) {
    return 'none'
  }
  return setting.minutes.length === 1 ? String(setting.minutes[0]) : 'several'
}

function reminderLabel(setting: ReminderSetting): string {
  const value = reminderValue(setting)
  if (value === 'several') {
    return `${setting.kind === 'custom' ? setting.minutes.length : 0} reminders`
  }
  return REMINDER_CHOICES.find((choice) => choice.value === value)?.label ?? 'Reminder'
}

function timeValue(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
}

function minutesOf(value: string): number | null {
  const match = /^(\d{2}):(\d{2})$/.exec(value)
  return match === null ? null : Number(match[1]) * 60 + Number(match[2])
}

/**
 * The draft with its start moved to `date` at `minutes`, keeping its length.
 */
function withStart(draft: EventDraft, date: string, minutes: number): EventDraft {
  const startsAt = localTime(draft.startDate, draft.startMinutes)
  const endsAt = localTime(draft.endDate, draft.endMinutes)
  const nextStart = localTime(date, minutes)
  const end = new Date(nextStart + Math.max(endsAt - startsAt, 0))
  return {
    ...draft,
    startDate: date,
    startMinutes: minutes,
    endDate: isoDateOf(end),
    endMinutes: draft.allDay ? draft.endMinutes : end.getHours() * 60 + end.getMinutes(),
  }
}

/**
 * The draft with its end moved, never before its start.
 */
function withEnd(draft: EventDraft, date: string, minutes: number): EventDraft {
  if (draft.allDay) {
    return { ...draft, endDate: date < draft.startDate ? draft.startDate : date }
  }
  const startsAt = localTime(draft.startDate, draft.startMinutes)
  if (localTime(date, minutes) > startsAt) {
    return { ...draft, endDate: date, endMinutes: minutes }
  }
  const end = new Date(startsAt + 30 * 60_000)
  return { ...draft, endDate: isoDateOf(end), endMinutes: end.getHours() * 60 + end.getMinutes() }
}

const FIELD_CLASS_NAME =
  'w-full min-w-0 bg-transparent text-sm text-text outline-none placeholder:text-text-muted disabled:cursor-default'

const PICKER_CLASS_NAME =
  'rounded-md bg-transparent px-1 py-0.5 text-sm tabular-nums text-text outline-none hover:bg-surface-hover focus-visible:ring-2 focus-visible:ring-ring/50 disabled:hover:bg-transparent [&::-webkit-calendar-picker-indicator]:hidden'

const TOOL_CLASS_NAME =
  'flex h-7 items-center gap-1.5 rounded-md px-1.5 text-xs text-text-secondary outline-none hover:bg-surface-hover hover:text-text focus-visible:ring-2 focus-visible:ring-ring/50 data-popup-open:bg-surface-hover disabled:pointer-events-none disabled:opacity-60'

function Section({ icon, children }: { icon: ReactNode; children: ReactNode }): ReactElement {
  return (
    <div className="flex gap-3 border-t border-border px-4 py-3">
      <div className="mt-0.5 flex size-4 flex-none items-center justify-center text-text-muted">
        {icon}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-2">{children}</div>
    </div>
  )
}

function ResponseMark({ status }: { status: ResponseStatus }): ReactElement | null {
  if (status === 'accepted') {
    return <Check aria-label="Going" className="size-3 text-green-600" />
  }
  if (status === 'declined') {
    return <X aria-label="Not going" className="size-3 text-red-500" />
  }
  if (status === 'tentative') {
    return (
      <span aria-label="Maybe" className="text-[10px] font-semibold text-amber-500">
        ?
      </span>
    )
  }
  return null
}

function guestSummary(guests: readonly DraftGuest[]): string {
  const going = guests.filter((guest) => guest.responseStatus === 'accepted').length
  const waiting = guests.filter((guest) => guest.responseStatus === 'needsAction').length
  const parts = [`${guests.length} ${guests.length === 1 ? 'guest' : 'guests'}`]
  if (going > 0) {
    parts.push(`${going} going`)
  }
  if (waiting > 0) {
    parts.push(`${waiting} awaiting`)
  }
  return parts.join(' · ')
}

interface EditorProps {
  ref: Ref<EditorHandle>
  event: GoogleCalendarEvent
  task: EventTaskBinding | undefined
  details: EventDetails
  onClose: () => void
}

/**
 * The panel's body once the event's details are in. It keeps a draft of
 * the edits; Save writes it to Google, asking which occurrences first when
 * the event repeats.
 */
function EventEditor({ ref, event, task, details, onClose }: EditorProps): ReactElement {
  const actions = useGoogleEventActions()
  const service = useGoogleCalendarService()
  // The account the event was read through, which organises a new guest list.
  const email = event.account.includes('@') ? event.account : null
  const { opener } = useAppServices()
  const timeFormat = useSetting('timeFormat')
  const [original] = useState(() => draftFromDetails(details))
  const [draft, setDraft] = useState(original)
  const [guestInput, setGuestInput] = useState('')
  const [dialog, setDialog] = useState<
    | { kind: 'repeat' }
    | { kind: 'guests' }
    | { kind: 'scope'; action: 'save' | 'delete'; scopes: readonly EditScope[] }
    | null
  >(null)
  const [saving, setSaving] = useState(false)
  const [done, setDone] = useState(task?.done ?? event.done)
  // Whether the save under way emails the guests, once they were asked.
  const [notify, setNotify] = useState(false)
  const editable = actions.canWrite && event.editable && canEditDetails(details)
  const invited = draft.response !== null
  const dirty = changedFields(original, draft).size > 0
  const deletable = actions.canWrite && event.editable
  const calendars = useQuery({
    queryKey: ['google-calendar', 'writable-calendars', event.account],
    queryFn: () => service.listWritableCalendars(event.account),
    enabled: editable && !invited,
    staleTime: 5 * 60_000,
  })
  const calendar = calendars.data?.find((item) => item.id === draft.calendarId)
  const meeting = meetingLink(details.event)
  const locationIsLink = /^https?:\/\//.test(draft.location.trim())
  const update = (change: Partial<EventDraft>): void => {
    setDraft((current) => ({ ...current, ...change }))
  }

  const save = async (scope: EditScope, notifyGuests = notify): Promise<void> => {
    setDialog(null)
    setSaving(true)
    const saved = await actions.apply(
      event.account,
      planSave(details, original, draft, scope, notifyGuests),
      'Couldn’t save the event',
    )
    setSaving(false)
    if (saved && task !== undefined) {
      const title = draft.title.trim()
      task.saved({
        title: title === '' ? event.title : title,
        date: draft.startDate,
        time: draft.allDay
          ? null
          : {
              start: draft.startMinutes,
              end: draft.endDate === draft.startDate ? draft.endMinutes : 24 * 60,
            },
      })
    }
    if (saved) {
      onClose()
    }
  }

  const remove = (scope: EditScope): void => {
    setDialog(null)
    const operations = planDelete(details, scope)
    onClose()
    void actions.apply(event.account, operations, 'Couldn’t delete the event', (events) => {
      return events.filter((cached) => {
        if (cached.id === event.id) {
          return false
        }
        if (scope === 'this' || event.seriesId === null || cached.seriesId !== event.seriesId) {
          return true
        }
        return scope === 'following' && cached.startsAt < event.startsAt
      })
    })
  }

  const chooseScope = (notifyGuests: boolean): void => {
    setNotify(notifyGuests)
    const scopes = saveScopes(details, original, draft)
    if (scopes.length === 0) {
      void save('this', notifyGuests)
    } else {
      setDialog({ kind: 'scope', action: 'save', scopes })
    }
  }

  const requestSave = (): void => {
    if (reschedulesGuests(original, draft)) {
      setDialog({ kind: 'guests' })
    } else {
      chooseScope(false)
    }
  }

  const requestDelete = (): void => {
    if (task !== undefined) {
      // The task goes, and its event with it.
      onClose()
      task.remove()
      return
    }
    if (!deletable) {
      return
    }
    const scopes = deleteScopes(details)
    if (scopes.length === 0) {
      remove('this')
    } else {
      setDialog({ kind: 'scope', action: 'delete', scopes })
    }
  }

  const toggleDone = (): void => {
    const next = !done
    if (task !== undefined) {
      setDone(next)
      task.toggle()
      return
    }
    // The panel shows the event as it was selected, so it keeps its own tick
    // and puts it back when Google refuses.
    setDone(next)
    void actions
      .apply(event.account, [planDone(details, next)], 'Couldn’t update the event', (events) => {
        return events.map((cached) => {
          return cached.id === event.id ? { ...cached, done: next } : cached
        })
      })
      .then((saved) => {
        if (!saved) {
          setDone(!next)
        }
      })
  }

  useImperativeHandle(ref, () => ({
    requestDelete,
    toggleDone,
    isLocked: () => dirty || dialog !== null || saving,
    hasDialog: () => dialog !== null,
    discard: () => setDraft(original),
  }))

  const addGuest = (): void => {
    const address = guestInput.trim().replace(/,$/, '')
    if (!EMAIL_PATTERN.test(address)) {
      return
    }
    if (!draft.guests.some((guest) => guest.email.toLowerCase() === address.toLowerCase())) {
      const guest: DraftGuest = {
        email: address,
        displayName: null,
        responseStatus: 'needsAction',
        organizer: false,
        self: false,
        optional: false,
      }
      // The organizer joins the list too, as Google Calendar adds them.
      const guests =
        draft.guests.length === 0 && email !== null
          ? [
              {
                email,
                displayName: null,
                responseStatus: 'accepted' as const,
                organizer: true,
                self: true,
                optional: false,
              },
              guest,
            ]
          : [...draft.guests, guest]
      update({ guests })
    }
    setGuestInput('')
  }

  const formatDay = (date: string): string => formatDate(date, 'MMM d yyyy')

  return (
    <>
      <div className="flex items-start gap-3 px-4 pt-4 pb-3">
        <button
          type="button"
          role="checkbox"
          aria-checked={done}
          aria-label={done ? 'Mark as not done' : 'Mark as done'}
          disabled={!actions.canWrite}
          onClick={toggleDone}
          style={{ '--group-color': event.color ?? 'var(--text-muted)' }}
          className={cn(
            'mt-1.5 flex size-4 flex-none items-center justify-center rounded-full border-[1.5px] border-(--group-color) text-white outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
            done && 'bg-(--group-color)',
          )}
        >
          {done ? <Check aria-hidden strokeWidth={3} className="size-2.5" /> : null}
        </button>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <input
            aria-label="Title"
            value={draft.title}
            readOnly={!editable}
            placeholder="Add title"
            onChange={(change) => update({ title: change.target.value })}
            className={cn(FIELD_CLASS_NAME, 'text-base font-semibold', done && 'line-through')}
          />
          <textarea
            aria-label="Description"
            value={draft.description}
            readOnly={!editable}
            placeholder={editable ? 'Add description' : ''}
            rows={Math.min(Math.max(draft.description.split('\n').length, 1), 8)}
            onChange={(change) => update({ description: change.target.value })}
            className={cn(FIELD_CLASS_NAME, 'resize-none text-text-secondary')}
          />
        </div>
      </div>

      {draft.guests.length > 0 || editable ? (
        <Section icon={<UserRound className="size-4" />}>
          {draft.guests.length === 0 ? null : (
            <div className="text-xs text-text-muted">{guestSummary(draft.guests)}</div>
          )}
          {draft.guests.map((guest) => (
            <div key={guest.email} className="group/guest flex items-center gap-2 text-sm">
              <span className="flex size-6 flex-none items-center justify-center rounded-full bg-surface-hover text-[11px] font-medium text-text-secondary uppercase">
                {(guest.displayName ?? guest.email).slice(0, 1)}
              </span>
              <span className="min-w-0 flex-1 truncate">
                <span>{guest.displayName ?? guest.email}</span>
                {guest.organizer ? <span className="text-text-muted"> · organizer</span> : null}
              </span>
              <ResponseMark status={guest.responseStatus} />
              {editable && !guest.self && !guest.organizer ? (
                <button
                  type="button"
                  aria-label={`Remove ${guest.email}`}
                  onClick={() => {
                    update({ guests: draft.guests.filter((item) => item.email !== guest.email) })
                  }}
                  className="flex size-5 items-center justify-center rounded text-text-muted opacity-0 outline-none group-hover/guest:opacity-100 hover:bg-surface-hover hover:text-text focus-visible:opacity-100"
                >
                  <X aria-hidden className="size-3" />
                </button>
              ) : null}
            </div>
          ))}
          {editable ? (
            <input
              aria-label="Add guests"
              value={guestInput}
              placeholder="Add guests"
              onChange={(change) => setGuestInput(change.target.value)}
              onBlur={addGuest}
              onKeyDown={(key) => {
                if (key.key === 'Enter' || key.key === ',') {
                  key.preventDefault()
                  addGuest()
                }
              }}
              className={FIELD_CLASS_NAME}
            />
          ) : null}
        </Section>
      ) : null}

      {draft.location !== '' || meeting !== null || editable ? (
        <Section
          icon={meeting === null ? <MapPin className="size-4" /> : <Video className="size-4" />}
        >
          {meeting === null ? null : (
            <div className="flex items-center gap-2 text-sm">
              <span className="min-w-0 flex-1 truncate">{meeting.label}</span>
              <CopyLinkButton uri={meeting.uri} />
              <Button
                type="button"
                size="xs"
                variant="secondary"
                onClick={() => void opener.openUrl(meeting.uri)}
              >
                Join
              </Button>
            </div>
          )}
          <div className="flex items-center gap-2">
            <input
              aria-label="Location"
              value={draft.location}
              readOnly={!editable}
              placeholder={editable ? 'Add location or room' : ''}
              onChange={(change) => update({ location: change.target.value })}
              className={FIELD_CLASS_NAME}
            />
            {locationIsLink ? <CopyLinkButton uri={draft.location.trim()} /> : null}
            {locationIsLink ? (
              <Button
                type="button"
                size="xs"
                variant="secondary"
                onClick={() => void opener.openUrl(draft.location.trim())}
              >
                Join
              </Button>
            ) : null}
            {meeting === null && editable ? (
              <button
                type="button"
                aria-pressed={draft.addMeet}
                onClick={() => update({ addMeet: !draft.addMeet })}
                title={draft.addMeet ? 'A Meet link is added on save' : 'Add a Google Meet call'}
                className={cn(
                  TOOL_CLASS_NAME,
                  'flex-none border border-border',
                  draft.addMeet && 'border-accent text-accent',
                )}
              >
                <Video aria-hidden className="size-3.5" />
                Google Meet
              </button>
            ) : null}
          </div>
        </Section>
      ) : null}

      <Section icon={<Clock className="size-4" />}>
        <div className="flex items-center gap-1 text-sm">
          {draft.allDay ? null : (
            <>
              {editable ? (
                <input
                  type="time"
                  aria-label="Start time"
                  value={timeValue(draft.startMinutes)}
                  onChange={(change) => {
                    const minutes = minutesOf(change.target.value)
                    if (minutes !== null) {
                      setDraft(withStart(draft, draft.startDate, minutes))
                    }
                  }}
                  className={PICKER_CLASS_NAME}
                />
              ) : (
                <span>{formatMinutes(draft.startMinutes, timeFormat)}</span>
              )}
              <span className="text-text-muted">→</span>
              {editable ? (
                <input
                  type="time"
                  aria-label="End time"
                  value={timeValue(draft.endMinutes)}
                  onChange={(change) => {
                    const minutes = minutesOf(change.target.value)
                    if (minutes !== null) {
                      setDraft(withEnd(draft, draft.endDate, minutes))
                    }
                  }}
                  className={PICKER_CLASS_NAME}
                />
              ) : (
                <span>{formatMinutes(draft.endMinutes, timeFormat)}</span>
              )}
            </>
          )}
          <label className="ml-auto flex items-center gap-1.5 text-xs text-text-secondary">
            All day
            <Switch
              size="sm"
              checked={draft.allDay}
              disabled={!editable}
              onCheckedChange={(allDay) => {
                update(
                  allDay
                    ? { allDay }
                    : {
                        allDay,
                        endDate: draft.startDate,
                        startMinutes: 9 * 60,
                        endMinutes: 10 * 60,
                      },
                )
              }}
            />
          </label>
        </div>
        <div className="flex items-center gap-1 text-sm text-text-secondary">
          {editable ? (
            <>
              <input
                type="date"
                aria-label="Start date"
                value={draft.startDate}
                onChange={(change) => {
                  if (change.target.value !== '') {
                    setDraft(withStart(draft, change.target.value, draft.startMinutes))
                  }
                }}
                className={PICKER_CLASS_NAME}
              />
              <span className="text-text-muted">→</span>
              <input
                type="date"
                aria-label="End date"
                value={draft.endDate}
                min={draft.startDate}
                onChange={(change) => {
                  if (change.target.value !== '') {
                    setDraft(withEnd(draft, change.target.value, draft.endMinutes))
                  }
                }}
                className={PICKER_CLASS_NAME}
              />
            </>
          ) : (
            <span>
              {formatDay(draft.startDate)} → {formatDay(draft.endDate)}
            </span>
          )}
          <button
            type="button"
            disabled={!editable}
            onClick={() => setDialog({ kind: 'repeat' })}
            className={cn(TOOL_CLASS_NAME, 'ml-auto max-w-40')}
          >
            <Repeat aria-hidden className="size-3.5 flex-none" />
            <span className="truncate">
              {draft.repeat === null ? 'Repeat' : repeatLabel(draft.repeat)}
            </span>
          </button>
        </div>
      </Section>

      <div className="flex items-center gap-1 border-t border-border px-3 py-2">
        {editable && !invited ? (
          <DropdownMenu>
            <DropdownMenuTrigger
              aria-label="Calendar"
              title={calendar?.title ?? 'Calendar'}
              className={cn(TOOL_CLASS_NAME, 'max-w-36')}
            >
              <span
                aria-hidden
                style={{ background: calendar?.color ?? event.color ?? 'var(--text-muted)' }}
                className="size-2.5 flex-none rounded-full"
              />
              <span className="truncate">{calendar?.title ?? 'Calendar'}</span>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-56">
              <DropdownMenuRadioGroup
                value={draft.calendarId}
                onValueChange={(value) => update({ calendarId: String(value) })}
              >
                {(calendars.data ?? []).map((item) => (
                  <DropdownMenuRadioItem closeOnClick key={item.id} value={item.id}>
                    <span
                      aria-hidden
                      style={{ background: item.color ?? 'var(--text-muted)' }}
                      className="size-2.5 flex-none rounded-full"
                    />
                    <span className="truncate">{item.title}</span>
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : (
          <span className={cn(TOOL_CLASS_NAME, 'pointer-events-none')}>
            <CalendarDays aria-hidden className="size-3.5" />
          </span>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger
            aria-label="Reminders"
            title={reminderLabel(draft.reminders)}
            disabled={!actions.canWrite}
            className={TOOL_CLASS_NAME}
          >
            <Bell aria-hidden className="size-3.5" />
            {draft.reminders.kind === 'default' ? null : (
              <span>{reminderLabel(draft.reminders)}</span>
            )}
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-48">
            <DropdownMenuRadioGroup
              value={reminderValue(draft.reminders)}
              onValueChange={(value) => {
                const choice = REMINDER_CHOICES.find((item) => item.value === value)
                if (choice !== undefined) {
                  update({ reminders: choice.setting })
                }
              }}
            >
              {REMINDER_CHOICES.map((choice) => (
                <DropdownMenuRadioItem closeOnClick key={choice.value} value={choice.value}>
                  {choice.label}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        <div className="flex-1" />
        {invited ? (
          <DropdownMenu>
            <DropdownMenuTrigger
              disabled={!actions.canWrite}
              className={cn(
                TOOL_CLASS_NAME,
                'border border-border',
                draft.response === 'accepted' && 'border-green-600/50 text-green-600',
                draft.response === 'declined' && 'border-red-500/50 text-red-500',
              )}
            >
              {RESPONSE_LABELS[draft.response ?? 'needsAction']}
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-36">
              <DropdownMenuRadioGroup
                value={draft.response ?? 'needsAction'}
                onValueChange={(value) => {
                  const response = RESPONSES.find((item) => item === value)
                  if (response !== undefined) {
                    update({ response })
                  }
                }}
              >
                <DropdownMenuRadioItem closeOnClick value="accepted">
                  Yes
                </DropdownMenuRadioItem>
                <DropdownMenuRadioItem closeOnClick value="tentative">
                  Maybe
                </DropdownMenuRadioItem>
                <DropdownMenuRadioItem closeOnClick value="declined">
                  No
                </DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
        <DropdownMenu>
          <DropdownMenuTrigger aria-label="More" className={TOOL_CLASS_NAME}>
            <MoreHorizontal aria-hidden className="size-4" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-44">
            <DropdownMenuItem variant="destructive" disabled={!deletable} onClick={requestDelete}>
              <Trash2 aria-hidden />
              Delete event
              <DropdownMenuShortcut>⌫</DropdownMenuShortcut>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {dirty ? (
        <div className="flex items-center justify-end gap-2 border-t border-border px-3 py-2">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={saving}
            onClick={() => setDraft(original)}
          >
            Discard
          </Button>
          <Button type="button" size="sm" disabled={saving} onClick={requestSave}>
            {saving ? <Spinner /> : null}
            <span>Save</span>
          </Button>
        </div>
      ) : null}

      {dialog?.kind === 'repeat' ? (
        <RepeatDialog
          rule={draft.repeat}
          startDate={draft.startDate}
          onCancel={() => setDialog(null)}
          onDone={(repeat) => {
            update({ repeat })
            setDialog(null)
          }}
        />
      ) : null}
      {dialog?.kind === 'guests' ? (
        <GuestChangeDialog
          title={draft.title.trim() === '' ? event.title : draft.title}
          onCancel={() => setDialog(null)}
          onConfirm={chooseScope}
        />
      ) : null}
      {dialog?.kind === 'scope' ? (
        <RecurrenceScopeDialog
          action={dialog.action}
          scopes={dialog.scopes}
          onCancel={() => setDialog(null)}
          onConfirm={(scope) => {
            if (dialog.action === 'save') {
              void save(scope)
            } else {
              remove(scope)
            }
          }}
        />
      ) : null}
    </>
  )
}

/**
 * The details of a Google Calendar event beside its block, as calendar apps
 * show them: done, title, description, guests, place or call, times and
 * repeat, then its calendar, reminders, the user's answer and more. Edits
 * are kept until Save or Discard.
 */
/**
 * A small button that copies a meeting link, ticking for a moment once it has.
 */
function CopyLinkButton({ uri }: { uri: string }): ReactElement {
  const { clipboard } = useAppServices()
  const [copied, setCopied] = useState(false)
  return (
    <button
      type="button"
      aria-label="Copy link"
      title={copied ? 'Copied' : 'Copy link'}
      onClick={() => {
        void Promise.resolve(clipboard.writeText(uri)).then(() => {
          setCopied(true)
          window.setTimeout(() => setCopied(false), 1500)
        })
      }}
      className="flex size-6 flex-none items-center justify-center rounded-md text-text-muted outline-none hover:bg-surface-hover hover:text-text focus-visible:ring-2 focus-visible:ring-ring/50"
    >
      {copied ? (
        <Check aria-hidden className="size-3.5 text-accent" />
      ) : (
        <Copy aria-hidden className="size-3.5" />
      )}
    </button>
  )
}

export function GoogleEventDetails({
  ref,
  event,
  task,
  anchor,
  onClose,
}: GoogleEventDetailsProps): ReactElement {
  const service = useGoogleCalendarService()
  const actions = useGoogleEventActions()
  const editorRef = useRef<EditorHandle>(null)
  const details = useQuery({
    queryKey: [...GOOGLE_EVENT_DETAILS_QUERY_KEY, event.calendarId, event.eventId],
    queryFn: () => service.getEventDetails(event),
    enabled: event.eventId !== '',
    staleTime: 0,
    gcTime: 60_000,
    refetchOnWindowFocus: false,
  })

  useImperativeHandle(ref, () => ({
    requestDelete: () => {
      if (editorRef.current !== null) {
        editorRef.current.requestDelete()
      } else if (event.seriesId === null && actions.canWrite && event.editable) {
        // Still loading: a one-off needs no question.
        onClose()
        actions.remove(event)
      }
    },
    toggleDone: () => editorRef.current?.toggleDone(),
    isLocked: () => editorRef.current?.isLocked() ?? false,
  }))

  return (
    <Popover
      open
      onOpenChange={(open, change) => {
        if (open) {
          return
        }
        const editor = editorRef.current
        if (editor?.isLocked() === true) {
          if (change.reason === 'escape-key' && !editor.hasDialog()) {
            editor.discard()
          }
          return
        }
        onClose()
      }}
    >
      <PopoverContent
        anchor={anchor}
        side="right"
        align="start"
        sideOffset={8}
        initialFocus={false}
        finalFocus={false}
        data-planner-selectable
        className="max-h-(--available-height) w-[380px] gap-0 overflow-y-auto p-0"
      >
        {details.data === undefined ? (
          <div className="flex items-center gap-2 px-4 py-4 text-sm">
            {details.error === null ? (
              <>
                <Spinner />
                <span className="truncate">{event.title}</span>
              </>
            ) : (
              <span className="text-text-muted">
                Couldn’t load the event. {details.error.message}
              </span>
            )}
          </div>
        ) : (
          // The editor keeps its draft across refetches: it reads the details
          // it opened with only to start the draft.
          <EventEditor
            ref={editorRef}
            event={event}
            task={task}
            details={details.data}
            onClose={onClose}
          />
        )}
      </PopoverContent>
    </Popover>
  )
}
