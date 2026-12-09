import type { ReactElement, ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { InlineAlert } from '@/components/inline-alert.tsx'
import { Button } from '@/components/ui/button.tsx'
import { Switch } from '@/components/ui/switch.tsx'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog.tsx'
import { useAsyncAction } from '@/hooks/use-async-action.ts'
import { useAppServices } from '@/services/services-provider.tsx'
import { GoogleClientForm } from './google-client-form.tsx'
import {
  calendarVisibilityKey,
  type GoogleAccount,
  type GoogleCalendarChoice,
} from './google-calendar-service.ts'
import type { GoogleOAuthClient } from './lib/google-oauth.ts'
import { useCalendarVisibility } from './use-calendar-visibility.ts'
import { useGoogleCalendarService, useGoogleCalendarState } from './use-google-calendar.ts'

interface GoogleCalendarDialogProps {
  /** The element that opens the dialog. */
  trigger: ReactElement
}

const CREDENTIALS_URL = 'https://console.cloud.google.com/apis/credentials'
const LINK_CLASS = 'font-medium text-text underline underline-offset-2'

const NO_CALENDARS: readonly GoogleCalendarChoice[] = []

interface AccountSectionProps {
  readonly account: GoogleAccount
  readonly calendars: readonly GoogleCalendarChoice[] | undefined
  readonly disabled: boolean
  readonly onDisconnect: () => void
}

/**
 * One signed-in account: its address, a way out, and a switch per calendar
 * for whether the planner shows it.
 */
function AccountSection({
  account,
  calendars,
  disabled,
  onDisconnect,
}: AccountSectionProps): ReactElement {
  const { visibility, setShown } = useCalendarVisibility()
  return (
    <section className="flex flex-col gap-2 rounded-lg border border-border p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-sm font-medium text-text">{account.id}</span>
        <Button type="button" variant="ghost" size="sm" disabled={disabled} onClick={onDisconnect}>
          Disconnect
        </Button>
      </div>
      {account.canWrite ? null : (
        <InlineAlert tone="warning">
          This sign-in is read-only. Disconnect and add it again to create and move events.
        </InlineAlert>
      )}
      {calendars === undefined ? (
        <p className="text-xs text-text-muted">Loading calendars…</p>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {calendars.map((calendar) => {
            const shown =
              visibility[calendarVisibilityKey(account.id, calendar.id)] ?? calendar.shownByDefault
            return (
              <li key={calendar.id} className="flex items-center gap-2 text-sm">
                <span
                  aria-hidden
                  className="size-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: calendar.color ?? 'var(--text-muted)' }}
                />
                <span className="min-w-0 flex-1 truncate text-text-secondary">
                  {calendar.title}
                </span>
                <Switch
                  size="sm"
                  checked={shown}
                  aria-label={`Show ${calendar.title}`}
                  onCheckedChange={(checked) => setShown(account.id, calendar.id, checked)}
                />
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

/**
 * Connect, check, or disconnect the Google accounts whose events the week
 * planner shows, and choose which of their calendars show. The sign-in
 * itself happens in the system browser.
 */
export function GoogleCalendarDialog({ trigger }: GoogleCalendarDialogProps): ReactElement {
  const service = useGoogleCalendarService()
  const { status, accounts, hasClient } = useGoogleCalendarState()
  const { opener } = useAppServices()
  const queryClient = useQueryClient()
  const action = useAsyncAction()
  const accountIds = accounts.map((account) => account.id).join(' ')
  const calendars = useQuery({
    queryKey: ['google-calendar', 'calendars', accountIds],
    queryFn: () => service.listCalendars(),
    enabled: accounts.length > 0,
    staleTime: 60_000,
  })
  const calendarsOf = (account: string): readonly GoogleCalendarChoice[] | undefined => {
    if (calendars.error !== null) {
      return NO_CALENDARS
    }
    return calendars.data?.find((entry) => entry.account === account)?.calendars
  }

  const connect = (client?: GoogleOAuthClient): void => {
    void action.run(async () => {
      if (await service.connect(client)) {
        await queryClient.invalidateQueries({ queryKey: ['google-calendar'] })
      }
    })
  }

  let body: ReactNode
  if (status === 'loading') {
    body = <p className="text-xs text-text-muted">Checking the connection…</p>
  } else if (status === 'connecting') {
    body = (
      <div className="flex flex-col items-start gap-3">
        <p className="text-sm text-text-secondary">
          Finish signing in to Google in your browser, then come back here.
        </p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => void service.cancelConnect()}
        >
          Cancel
        </Button>
      </div>
    )
  } else if (status === 'connected') {
    body = (
      <div className="flex flex-col gap-3">
        <p className="text-xs text-text-muted">
          The planner shows the calendars switched on below. New ones follow what is ticked in
          Google Calendar.
        </p>
        <div className="flex max-h-[55vh] flex-col gap-2 overflow-y-auto">
          {accounts.map((account) => (
            <AccountSection
              key={account.id}
              account={account}
              calendars={calendarsOf(account.id)}
              disabled={action.pending}
              onDisconnect={() => void action.run(() => service.disconnect(account.id))}
            />
          ))}
        </div>
        {calendars.error === null ? null : (
          <InlineAlert tone="error">{calendars.error.message}</InlineAlert>
        )}
        <div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={action.pending}
            onClick={() => connect()}
          >
            Add account
          </Button>
        </div>
      </div>
    )
  } else if (hasClient) {
    body = (
      <div className="flex flex-col items-start gap-3">
        <Button type="button" size="sm" disabled={action.pending} onClick={() => connect()}>
          Connect Google Calendar
        </Button>
        <button
          type="button"
          className="text-xs text-text-muted underline underline-offset-2"
          onClick={() => void action.run(() => service.forgetClient())}
        >
          Use a different OAuth client
        </button>
      </div>
    )
  } else {
    body = (
      <div className="flex flex-col gap-4">
        <ol className="list-decimal space-y-1 pl-4 text-xs text-text-muted">
          <li>
            In{' '}
            <button
              type="button"
              className={LINK_CLASS}
              onClick={() => opener.openUrlSync(CREDENTIALS_URL)}
            >
              Google Cloud Console
            </button>
            , create a project and enable the Google Calendar API.
          </li>
          <li>Set up the OAuth consent screen and add your Google account as a user.</li>
          <li>Create an OAuth client ID of type “Desktop app” and paste it below.</li>
        </ol>
        <GoogleClientForm onSubmit={connect} disabled={action.pending} />
      </div>
    )
  }

  return (
    <Dialog
      onOpenChange={(open) => {
        if (!open) {
          action.reset()
        }
      }}
    >
      <DialogTrigger render={trigger} />
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Google Calendar</DialogTitle>
          <DialogDescription>
            Reflect signs in with your own Google OAuth client and talks straight to Google. It
            reads the calendars of every account you add and can create and move events; the keys
            stay in your keychain.
          </DialogDescription>
        </DialogHeader>
        {body}
        {action.error === null ? null : <InlineAlert tone="error">{action.error}</InlineAlert>}
      </DialogContent>
    </Dialog>
  )
}
