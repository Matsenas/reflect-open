import { useState, type ReactElement } from 'react'
import { GuestChangeDialog } from './guest-change-dialog.tsx'
import type { EditScope } from './lib/google-event-edit.ts'
import type { GoogleCalendarEvent } from './lib/google-events.ts'
import { RecurrenceScopeDialog } from './recurrence-scope-dialog.tsx'

const ALL_SCOPES: readonly EditScope[] = ['this', 'following', 'all']

/**
 * Whether moving or resizing `event` on the grid asks first: which
 * occurrences of a repeating event, and whether to tell other guests.
 */
export function asksBeforeChange(event: GoogleCalendarEvent): boolean {
  return event.seriesId !== null || event.hasGuests
}

interface EventChangeConfirmProps {
  event: GoogleCalendarEvent
  /** `scope` is `this` for an event that does not repeat. */
  onConfirm: (scope: EditScope, notify: boolean) => void
  onCancel: () => void
}

/**
 * The questions before a move or resize from the grid goes to Google: for a
 * repeating event which occurrences change, then for an event with other
 * guests whether to email them. Mounted only while it is asked.
 */
export function EventChangeConfirm({
  event,
  onConfirm,
  onCancel,
}: EventChangeConfirmProps): ReactElement | null {
  const [scope, setScope] = useState<EditScope | null>(event.seriesId === null ? 'this' : null)
  if (scope === null) {
    return (
      <RecurrenceScopeDialog
        action="save"
        scopes={ALL_SCOPES}
        onCancel={onCancel}
        onConfirm={(chosen) => {
          if (event.hasGuests) {
            setScope(chosen)
          } else {
            onConfirm(chosen, false)
          }
        }}
      />
    )
  }
  return (
    <GuestChangeDialog
      title={event.title}
      onCancel={onCancel}
      onConfirm={(notify) => onConfirm(scope, notify)}
    />
  )
}
