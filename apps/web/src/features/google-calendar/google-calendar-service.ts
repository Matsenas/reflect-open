import { z, type ZodType } from 'zod'
import { safeParseJson } from '@reflect/utils'
import {
  AppError,
  isAppError,
  type ClockService,
  type HttpService,
  type LoggerService,
  type Unlisten,
} from '@reflect/core'
import {
  calendarListSchema,
  EVENT_FIELDS,
  EVENT_ITEM_FIELDS,
  eventListSchema,
  eventSchema,
  eventTimesBody,
  GOOGLE_CALENDAR_API,
  mergeCalendarEvents,
  TASK_PROPERTY,
  toGoogleCalendarEvent,
  visibleCalendars,
  type CalendarListEntry,
  type GoogleApiEvent,
  type GoogleCalendar,
  NO_REMINDERS,
  type GoogleCalendarEvent,
  type TimeSpan,
} from './lib/google-events.ts'
import {
  eventDetailsSchema,
  isoDateOf,
  type EventOperation,
  type GoogleEventDetails,
} from './lib/google-event-edit.ts'
import {
  buildAuthorizeUrl,
  codeExchangeBody,
  createOAuthState,
  createPkcePair,
  GOOGLE_REVOKE_URL,
  GOOGLE_TOKEN_URL,
  googleOAuthClientSchema,
  grantsEventWrites,
  loopbackRedirectUri,
  parseOAuthCallback,
  refreshBody,
  tokenResponseSchema,
  type GoogleOAuthClient,
  type TokenResponse,
} from './lib/google-oauth.ts'

/**
 * The keychain entry holding the Google tokens: a list of signed-in
 * accounts (an entry from before that holds one account's object).
 */
export const GOOGLE_CALENDAR_AUTH_SECRET = 'google-calendar-auth'

/**
 * The keychain entry holding the user's own OAuth client. Kept apart from the
 * tokens so disconnecting does not make the user paste the client again.
 */
export const GOOGLE_CALENDAR_CLIENT_SECRET = 'google-calendar-oauth-client'

const googleAuthSchema = z.object({
  accessToken: z.string(),
  refreshToken: z.string(),
  /** Epoch ms when `accessToken` expires. */
  expiresAt: z.number(),
  /** The signed-in account, for display. */
  email: z.string().nullable(),
  /** The scopes Google granted, space-separated. */
  scope: z.string().default(''),
})

type GoogleAuth = z.infer<typeof googleAuthSchema>

const storedAccountsSchema = z.union([
  z.array(googleAuthSchema),
  googleAuthSchema.transform((auth) => [auth]),
])

/**
 * How Reflect names an account: its address, or for the rare sign-in whose
 * address Google did not say, a stable stand-in.
 */
function accountIdOf(auth: GoogleAuth): string {
  return auth.email ?? `Google account ${auth.refreshToken.slice(-6)}`
}

/**
 * A key for one calendar of one account, as visibility choices are stored.
 */
export function calendarVisibilityKey(account: string, calendarId: string): string {
  return `${account} ${calendarId}`
}

const REFRESH_MARGIN_MS = 5 * 60 * 1000
/** Stops a pagination loop that never ends; far above any real week. */
const MAX_PAGES = 20

const apiErrorSchema = z.object({ error: z.object({ message: z.string() }) })

/**
 * What a {@link GoogleCalendarService} knows of the connection.
 */
export interface GoogleCalendarState {
  /**
   * `loading` until the keychain has been read; `connecting` while the
   * consent page is open in the browser.
   */
  readonly status: 'loading' | 'disconnected' | 'connecting' | 'connected'
  /** The first connected account; null when unknown or not connected. */
  readonly email: string | null
  /** Every connected account, in the order they were added. */
  readonly accounts: readonly GoogleAccount[]
  /** Whether an OAuth client is stored, so connecting needs no typing. */
  readonly hasClient: boolean
  /**
   * Whether a sign-in may create and move events. False for a connection
   * made before Reflect asked for that, or when it was unticked at consent.
   */
  readonly canWrite: boolean
}

/**
 * One signed-in Google account.
 */
export interface GoogleAccount {
  /** The account's address, which also names it in events and settings. */
  readonly id: string
  readonly canWrite: boolean
}

/**
 * One calendar in an account's list, for choosing which ones show.
 */
export interface GoogleCalendarChoice {
  readonly id: string
  readonly title: string
  readonly color: string | null
  /** Whether it shows when the user has not chosen: ticked in Google Calendar. */
  readonly shownByDefault: boolean
  /** The account's own calendar, where new events go. */
  readonly primary: boolean
}

/**
 * Reflect's events for planner tasks, and the account that keeps them.
 */
export interface TaskEventList {
  readonly account: string
  readonly events: readonly GoogleCalendarEvent[]
}

export interface GoogleAccountCalendars {
  readonly account: string
  readonly calendars: readonly GoogleCalendarChoice[]
}

/**
 * The user's own choice of which calendars show, by
 * {@link calendarVisibilityKey}; a calendar not in it follows Google.
 */
export type CalendarVisibility = Readonly<Record<string, boolean>>

/**
 * A new timed event for the account's primary calendar.
 */
export interface NewGoogleEvent {
  readonly title: string
  /** For an all-day event, from the first day's midnight to the midnight after the last. */
  readonly span: TimeSpan
  readonly allDay?: boolean
}

/**
 * The slice of the OS keychain this feature stores its credentials in.
 */
export interface KeychainPort {
  get(name: string): Promise<string | null>
  set(name: string, value: string): Promise<void>
  delete(name: string): Promise<void>
}

/**
 * A Google Calendar connection for the week planner: it reads the account's
 * events and can create and move them. The user signs
 * in with their own OAuth client; tokens live in the OS keychain, requests go
 * straight to Google, and events are fetched live and never stored.
 */
export interface GoogleCalendarService {
  getState: () => GoogleCalendarState
  /** Called after the state changes. */
  subscribe: (listener: () => void) => Unlisten
  /**
   * Read the stored connection from the keychain. Runs once; later calls
   * share the first read. Never rejects: an unreadable keychain is logged
   * and shows as disconnected.
   */
  load(): Promise<void>
  /**
   * Sign in through the system browser and add the account, replacing its
   * old sign-in. `client` replaces the stored OAuth client; without it the
   * stored one is used. Resolves `false` when the sign-in was cancelled, and
   * rejects with an {@link AppError} when Google or the user refused it.
   */
  connect(client?: GoogleOAuthClient): Promise<boolean>
  /** Abandon a sign-in that is waiting on the browser. */
  cancelConnect(): Promise<void>
  /**
   * Revoke and forget the tokens of `account`, or of every account. The
   * OAuth client stays stored.
   */
  disconnect(account?: string): Promise<void>
  /** Disconnect and forget the OAuth client as well. */
  forgetClient(): Promise<void>
  /**
   * The displayable events overlapping `range` from every account, in start
   * order: from the calendars `visibility` shows, else the ones ticked in
   * Google Calendar. Rejects with an `auth` {@link AppError} when not
   * connected or a sign-in has lapsed.
   */
  listEvents(range: TimeSpan, visibility?: CalendarVisibility): Promise<GoogleCalendarEvent[]>
  /**
   * Every account's calendars, for choosing which ones show.
   */
  listCalendars(): Promise<GoogleAccountCalendars[]>
  /**
   * The events Reflect keeps for planner tasks in the default calendar (the
   * primary calendar of the first account that may write) overlapping
   * `range`, whether or not that calendar is shown. Null when no account
   * may write.
   */
  listTaskEvents(range: TimeSpan): Promise<TaskEventList | null>
  /**
   * Move a timed event to `span` and resolve with the event as Google now
   * has it. For one occurrence of a recurring event only that occurrence
   * moves. Guests are emailed only with `notify`. Rejects with an `auth`
   * {@link AppError} when the sign-in may not change events.
   */
  moveEvent(
    event: GoogleCalendarEvent,
    span: TimeSpan,
    notify?: boolean,
  ): Promise<GoogleCalendarEvent>
  /**
   * Create a timed event on the primary calendar of the first account that
   * may write.
   */
  createEvent(event: NewGoogleEvent): Promise<GoogleCalendarEvent>
  /**
   * Delete the event from its calendar. For one occurrence of a recurring
   * event only that occurrence goes. Guests are not emailed. Rejects with an
   * `auth` {@link AppError} when the sign-in may not change events.
   */
  deleteEvent(event: GoogleCalendarEvent): Promise<void>
  /**
   * Everything the details panel shows of an event: the occurrence, and its
   * series when it is one occurrence of a recurring event.
   */
  getEventDetails(event: GoogleCalendarEvent): Promise<GoogleEventDetails>
  /**
   * The calendars `account` may add events to, for moving an event.
   */
  listWritableCalendars(account: string): Promise<GoogleCalendar[]>
  /**
   * Run Calendar API calls in order through `account`, as planned by
   * `planSave`, `planDelete` or `planDone`. Stops at the first refusal.
   */
  applyEventOperations(account: string, operations: readonly EventOperation[]): Promise<void>
}

/**
 * The shell's short-lived listener that receives the browser's redirect.
 */
export interface OAuthLoopbackPort {
  /** Bind a free loopback port and return it. Replaces any sign-in in progress. */
  start(): Promise<number>
  /** The redirect's query string, or null when the sign-in was cancelled. */
  wait(): Promise<string | null>
  /** Stop the sign-in in progress, if any. */
  cancel(): Promise<void>
}

export interface GoogleCalendarServiceDeps {
  readonly loopback: OAuthLoopbackPort
  readonly http: HttpService
  readonly clock: ClockService
  readonly logger: LoggerService
  readonly keychain: KeychainPort
  /** Opens the consent page in the system browser. */
  readonly openUrl: (url: string) => Promise<void>
}

class GoogleCalendarServiceImpl implements GoogleCalendarService {
  readonly #deps: GoogleCalendarServiceDeps
  readonly #listeners = new Set<() => void>()
  #state: GoogleCalendarState = {
    status: 'loading',
    email: null,
    accounts: [],
    hasClient: false,
    canWrite: false,
  }
  #client: GoogleOAuthClient | null = null
  #accounts: readonly GoogleAuth[] = []
  #loading: Promise<void> | null = null
  readonly #refreshing = new Map<GoogleAuth, Promise<string>>()
  // Bumped by every connect and cancel, so a superseded sign-in changes nothing.
  #attempt = 0

  constructor(deps: GoogleCalendarServiceDeps) {
    this.#deps = deps
  }

  readonly getState = (): GoogleCalendarState => this.#state

  readonly subscribe = (listener: () => void): Unlisten => {
    const deliver = (): void => {
      listener()
    }
    this.#listeners.add(deliver)
    return () => {
      this.#listeners.delete(deliver)
    }
  }

  load(): Promise<void> {
    this.#loading ??= this.#readKeychain()
    return this.#loading
  }

  async connect(client?: GoogleOAuthClient): Promise<boolean> {
    await this.load()
    const chosen = client ?? this.#client
    if (chosen === null) {
      throw new AppError('auth', 'Enter your Google OAuth client ID and secret first.')
    }
    this.#attempt += 1
    const attempt = this.#attempt
    this.#publish({ status: 'connecting' })
    let auth: GoogleAuth | null
    try {
      auth = await this.#authorize(chosen)
    } catch (error: unknown) {
      if (attempt === this.#attempt) {
        this.#publishSettled()
      }
      throw error
    }
    if (attempt !== this.#attempt) {
      return false
    }
    if (auth === null) {
      this.#publishSettled()
      return false
    }
    await this.#deps.keychain.set(GOOGLE_CALENDAR_CLIENT_SECRET, JSON.stringify(chosen))
    this.#client = chosen
    const id = accountIdOf(auth)
    const index = this.#accounts.findIndex((account) => accountIdOf(account) === id)
    await this.#saveAccounts(
      index === -1 ? [...this.#accounts, auth] : this.#accounts.with(index, auth),
    )
    return true
  }

  async cancelConnect(): Promise<void> {
    this.#attempt += 1
    this.#publishSettled()
    await this.#cancelLoopback()
  }

  async disconnect(account?: string): Promise<void> {
    await this.load()
    this.#attempt += 1
    const dropped = this.#accounts.filter((auth) => {
      return account === undefined || accountIdOf(auth) === account
    })
    if (dropped.length === 0) {
      this.#publishSettled()
      return
    }
    await this.#saveAccounts(this.#accounts.filter((auth) => !dropped.includes(auth)))
    const { http, logger } = this.#deps
    for (const auth of dropped) {
      // Best effort: the tokens are already gone from this machine.
      try {
        await http.fetch(GOOGLE_REVOKE_URL, {
          method: 'POST',
          body: new URLSearchParams({ token: auth.refreshToken }),
        })
      } catch (cause: unknown) {
        logger.warn('revoking the Google token failed:', cause)
      }
    }
  }

  async forgetClient(): Promise<void> {
    await this.disconnect()
    await this.#deps.keychain.delete(GOOGLE_CALENDAR_CLIENT_SECRET)
    this.#client = null
    this.#publishSettled()
  }

  async listEvents(
    range: TimeSpan,
    visibility: CalendarVisibility = {},
  ): Promise<GoogleCalendarEvent[]> {
    const accounts = await this.#connectedAccounts()
    const perAccount = await Promise.all(
      accounts.map(async (auth) => {
        const account = accountIdOf(auth)
        const token = await this.#accessToken(account)
        const canWrite = grantsEventWrites(auth.scope)
        const entries = await this.#listCalendars(token)
        const defaults = new Set(visibleCalendars(entries).map((calendar) => calendar.id))
        const calendars = visibleCalendars(
          entries.map((entry) => {
            const chosen = visibility[calendarVisibilityKey(account, entry.id)]
            return { ...entry, hidden: false, selected: chosen ?? defaults.has(entry.id) }
          }),
          { fallBackToPrimary: false },
        )
        return await Promise.all(
          calendars.map(async (calendar) => {
            try {
              const events = await this.#listCalendarEvents(token, calendar, range)
              return events.map((event) => {
                return { ...event, account, editable: event.editable && canWrite }
              })
            } catch (error: unknown) {
              // One unreadable calendar (unshared since, deleted) must not
              // blank the whole week.
              if (isAppError(error) && error.kind === 'notFound') {
                this.#deps.logger.warn(`skipping Google calendar "${calendar.title}":`, error)
                return []
              }
              throw error
            }
          }),
        )
      }),
    )
    return mergeCalendarEvents(perAccount.flat())
  }

  async listTaskEvents(range: TimeSpan): Promise<TaskEventList | null> {
    await this.load()
    const writer = this.#accounts.find((auth) => grantsEventWrites(auth.scope))
    if (writer === undefined || this.#client === null) {
      return null
    }
    const account = accountIdOf(writer)
    const token = await this.#accessToken(account)
    const calendar = { id: 'primary', title: '', color: null, writable: true }
    const events = await this.#listCalendarEvents(token, calendar, range, {
      privateExtendedProperty: `${TASK_PROPERTY}=1`,
    })
    return { account, events: events.map((event) => ({ ...event, account })) }
  }

  async listCalendars(): Promise<GoogleAccountCalendars[]> {
    const accounts = await this.#connectedAccounts()
    return await Promise.all(
      accounts.map(async (auth) => {
        const account = accountIdOf(auth)
        const entries = await this.#listCalendars(await this.#accessToken(account))
        const defaults = new Set(visibleCalendars(entries).map((calendar) => calendar.id))
        const calendars = entries
          .filter((entry) => entry.hidden !== true || defaults.has(entry.id))
          .map((entry) => ({
            id: entry.id,
            title: entry.summaryOverride ?? entry.summary ?? entry.id,
            color: entry.backgroundColor ?? null,
            shownByDefault: defaults.has(entry.id),
            primary: entry.primary === true,
          }))
        return { account, calendars }
      }),
    )
  }

  async moveEvent(
    event: GoogleCalendarEvent,
    span: TimeSpan,
    notify = false,
  ): Promise<GoogleCalendarEvent> {
    const token = await this.#writeToken(event.account)
    const calendar = encodeURIComponent(event.calendarId)
    const params = new URLSearchParams({
      fields: EVENT_ITEM_FIELDS,
      sendUpdates: notify ? 'all' : 'none',
    })
    const updated = await this.#sendJson(
      'PATCH',
      `${GOOGLE_CALENDAR_API}/calendars/${calendar}/events/${encodeURIComponent(event.eventId)}?${params.toString()}`,
      token,
      eventTimesBody(span),
      eventSchema,
    )
    const moved = toGoogleCalendarEvent(updated, {
      id: event.calendarId,
      title: '',
      color: event.color,
      writable: true,
    })
    if (moved === null) {
      throw new AppError('parse', 'Google Calendar sent back an event Reflect could not read.')
    }
    return { ...moved, account: event.account }
  }

  async createEvent(event: NewGoogleEvent): Promise<GoogleCalendarEvent> {
    await this.load()
    const writer = this.#accounts.find((auth) => grantsEventWrites(auth.scope))
    const account = writer === undefined ? undefined : accountIdOf(writer)
    const token = await this.#writeToken(account)
    const created = await this.#sendJson(
      'POST',
      `${GOOGLE_CALENDAR_API}/calendars/primary/events?fields=${EVENT_ITEM_FIELDS}`,
      token,
      {
        summary: event.title,
        reminders: NO_REMINDERS,
        ...(event.allDay === true
          ? {
              start: { date: isoDateOf(new Date(event.span.start)) },
              end: { date: isoDateOf(new Date(event.span.end)) },
            }
          : eventTimesBody(event.span)),
      },
      eventSchema,
    )
    const mapped = toGoogleCalendarEvent(created, {
      id: 'primary',
      title: '',
      color: null,
      writable: true,
    })
    if (mapped === null) {
      throw new AppError('parse', 'Google Calendar sent back an event Reflect could not read.')
    }
    return { ...mapped, account: account ?? '' }
  }

  async deleteEvent(event: GoogleCalendarEvent): Promise<void> {
    const token = await this.#writeToken(event.account)
    const calendar = encodeURIComponent(event.calendarId)
    await this.#request(
      `${GOOGLE_CALENDAR_API}/calendars/${calendar}/events/${encodeURIComponent(event.eventId)}`,
      token,
      { method: 'DELETE', headers: { Accept: 'application/json' } },
      z.unknown(),
    )
  }

  async getEventDetails(event: GoogleCalendarEvent): Promise<GoogleEventDetails> {
    const token = await this.#accessToken(event.account)
    const calendar = encodeURIComponent(event.calendarId)
    const read = (eventId: string) => {
      return this.#getJson(
        `${GOOGLE_CALENDAR_API}/calendars/${calendar}/events/${encodeURIComponent(eventId)}`,
        token,
        eventDetailsSchema,
      )
    }
    const details = await read(event.eventId)
    const series =
      details.recurringEventId === undefined ? null : await read(details.recurringEventId)
    return { calendarId: event.calendarId, event: details, series }
  }

  async listWritableCalendars(account: string): Promise<GoogleCalendar[]> {
    const token = await this.#accessToken(account)
    const entries = await this.#listCalendars(token)
    return entries
      .filter((entry) => {
        return (entry.accessRole === 'owner' || entry.accessRole === 'writer') && !entry.hidden
      })
      .map((entry) => ({
        id: entry.id,
        title: entry.summaryOverride ?? entry.summary ?? entry.id,
        color: entry.backgroundColor ?? null,
        writable: true,
      }))
  }

  async applyEventOperations(
    account: string,
    operations: readonly EventOperation[],
  ): Promise<void> {
    if (operations.length === 0) {
      return
    }
    const token = await this.#writeToken(account)
    const base = `${GOOGLE_CALENDAR_API}/calendars`
    for (const operation of operations) {
      const calendar = encodeURIComponent(operation.calendarId)
      const params = new URLSearchParams({ sendUpdates: operation.sendUpdates })
      if ((operation.kind === 'patch' || operation.kind === 'insert') && operation.conference) {
        params.set('conferenceDataVersion', '1')
      }
      switch (operation.kind) {
        case 'patch':
          await this.#sendJson(
            'PATCH',
            `${base}/${calendar}/events/${encodeURIComponent(operation.eventId)}?${params.toString()}`,
            token,
            operation.body,
            z.unknown(),
          )
          break
        case 'insert':
          await this.#sendJson(
            'POST',
            `${base}/${calendar}/events?${params.toString()}`,
            token,
            operation.body,
            z.unknown(),
          )
          break
        case 'delete':
          await this.#request(
            `${base}/${calendar}/events/${encodeURIComponent(operation.eventId)}?${params.toString()}`,
            token,
            { method: 'DELETE', headers: { Accept: 'application/json' } },
            z.unknown(),
          )
          break
        case 'move':
          params.set('destination', operation.destination)
          await this.#sendJson(
            'POST',
            `${base}/${calendar}/events/${encodeURIComponent(operation.eventId)}/move?${params.toString()}`,
            token,
            {},
            z.unknown(),
          )
          break
      }
    }
  }

  async #readKeychain(): Promise<void> {
    const { keychain, logger } = this.#deps
    try {
      const [client, auth] = await Promise.all([
        keychain.get(GOOGLE_CALENDAR_CLIENT_SECRET),
        keychain.get(GOOGLE_CALENDAR_AUTH_SECRET),
      ])
      this.#client = parseStored(client, googleOAuthClientSchema)
      // Tokens are useless without the client that minted them.
      this.#accounts = this.#client === null ? [] : (parseStored(auth, storedAccountsSchema) ?? [])
    } catch (cause: unknown) {
      logger.error('reading the Google Calendar connection failed:', cause)
    }
    this.#publishSettled()
  }

  /**
   * Run the browser sign-in. `null` means it was cancelled or superseded.
   */
  async #authorize(client: GoogleOAuthClient): Promise<GoogleAuth | null> {
    const { loopback, clock, openUrl } = this.#deps
    const port = await loopback.start()
    const redirectUri = loopbackRedirectUri(port)
    const pkce = await createPkcePair()
    const state = createOAuthState()
    try {
      await openUrl(
        buildAuthorizeUrl({
          clientId: client.clientId,
          redirectUri,
          challenge: pkce.challenge,
          state,
        }),
      )
    } catch (error: unknown) {
      await this.#cancelLoopback()
      throw error
    }
    const query = await loopback.wait()
    if (query === null) {
      return null
    }
    const callback = parseOAuthCallback(query, state)
    if (callback.kind === 'denied') {
      throw new AppError('auth', 'Google sign-in was cancelled.')
    }
    if (callback.kind === 'invalid') {
      throw new AppError('auth', callback.reason)
    }
    const tokens = await this.#requestTokens(
      codeExchangeBody({ client, code: callback.code, verifier: pkce.verifier, redirectUri }),
    )
    if (tokens.access_token === undefined || tokens.refresh_token === undefined) {
      throw new AppError('auth', 'Google returned no refresh token. Try connecting again.')
    }
    return {
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token,
      expiresAt: clock.now() + (tokens.expires_in ?? 0) * 1000,
      // Also proves the Calendar API is enabled for the user's project, so a
      // misconfigured client fails here with Google's own explanation.
      email: await this.#fetchEmail(tokens.access_token),
      scope: tokens.scope ?? '',
    }
  }

  async #cancelLoopback(): Promise<void> {
    try {
      await this.#deps.loopback.cancel()
    } catch (cause: unknown) {
      this.#deps.logger.warn('cancelling the Google sign-in failed:', cause)
    }
  }

  /**
   * POST to the token endpoint. An `invalid_grant` answer is returned for
   * the caller to interpret; every other failure throws.
   */
  async #requestTokens(body: URLSearchParams): Promise<TokenResponse> {
    const response = await this.#deps.http.fetch(GOOGLE_TOKEN_URL, { method: 'POST', body })
    const parsed = tokenResponseSchema.safeParse(safeParseJson(await response.text()))
    if (!parsed.success) {
      throw new AppError('network', `Google sign-in failed (${response.status}).`)
    }
    const tokens = parsed.data
    if (response.ok || tokens.error === 'invalid_grant') {
      return tokens
    }
    if (tokens.error === 'invalid_client') {
      throw new AppError('auth', 'Google rejected the OAuth client ID or secret.')
    }
    const detail = tokens.error_description ?? tokens.error ?? String(response.status)
    throw new AppError(
      response.status >= 500 ? 'network' : 'auth',
      `Google sign-in failed: ${detail}`,
    )
  }

  async #connectedAccounts(): Promise<readonly GoogleAuth[]> {
    await this.load()
    if (this.#accounts.length === 0 || this.#client === null) {
      throw new AppError('auth', 'Google Calendar is not connected.')
    }
    return this.#accounts
  }

  /** The sign-in of `account`, or of the first account when none is named. */
  #accountOf(account: string | undefined): GoogleAuth | undefined {
    return account === undefined
      ? this.#accounts[0]
      : this.#accounts.find((auth) => accountIdOf(auth) === account)
  }

  async #accessToken(account?: string): Promise<string> {
    await this.load()
    const auth = this.#accountOf(account)
    const client = this.#client
    if (auth === undefined || client === null) {
      throw new AppError(
        'auth',
        account === undefined
          ? 'Google Calendar is not connected.'
          : `${account} is no longer connected to Reflect.`,
      )
    }
    if (this.#deps.clock.now() < auth.expiresAt - REFRESH_MARGIN_MS) {
      return auth.accessToken
    }
    // Every query of a week asks at once; they share one refresh.
    let refreshing = this.#refreshing.get(auth)
    if (refreshing === undefined) {
      refreshing = this.#refresh(auth, client).finally(() => {
        this.#refreshing.delete(auth)
      })
      this.#refreshing.set(auth, refreshing)
    }
    return await refreshing
  }

  async #writeToken(account?: string): Promise<string> {
    const token = await this.#accessToken(account)
    if (!grantsEventWrites(this.#accountOf(account)?.scope ?? '')) {
      throw new AppError(
        'auth',
        'This Google sign-in is read-only. Disconnect and connect again to allow changes.',
      )
    }
    return token
  }

  async #refresh(auth: GoogleAuth, client: GoogleOAuthClient): Promise<string> {
    const { clock, keychain } = this.#deps
    const tokens = await this.#requestTokens(refreshBody(client, auth.refreshToken))
    if (tokens.access_token === undefined) {
      // `invalid_grant`: the refresh token was revoked or has lapsed.
      await this.#dropAccount(auth)
      throw new AppError(
        'auth',
        `The Google sign-in of ${accountIdOf(auth)} has expired. Connect it again.`,
      )
    }
    const refreshed: GoogleAuth = {
      ...auth,
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token ?? auth.refreshToken,
      expiresAt: clock.now() + (tokens.expires_in ?? 0) * 1000,
    }
    // A disconnect or a new sign-in that landed meanwhile has the last word.
    const index = this.#accounts.indexOf(auth)
    if (index !== -1) {
      this.#accounts = this.#accounts.with(index, refreshed)
      await keychain.set(GOOGLE_CALENDAR_AUTH_SECRET, JSON.stringify(this.#accounts))
    }
    return refreshed.accessToken
  }

  async #fetchEmail(token: string): Promise<string | null> {
    // The primary calendar's id is the account's address, which saves asking
    // for a profile scope just to label the connection.
    const primary = await this.#getJson(
      `${GOOGLE_CALENDAR_API}/calendars/primary?fields=id`,
      token,
      z.object({ id: z.string() }),
    )
    return primary.id.includes('@') ? primary.id : null
  }

  async #listCalendars(token: string): Promise<CalendarListEntry[]> {
    const entries: CalendarListEntry[] = []
    let pageToken: string | undefined
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const params = new URLSearchParams({ maxResults: '250' })
      if (pageToken !== undefined) {
        params.set('pageToken', pageToken)
      }
      const list = await this.#getJson(
        `${GOOGLE_CALENDAR_API}/users/me/calendarList?${params.toString()}`,
        token,
        calendarListSchema,
      )
      entries.push(...list.items)
      pageToken = list.nextPageToken
      if (pageToken === undefined) {
        break
      }
    }
    return entries
  }

  async #listCalendarEvents(
    token: string,
    calendar: GoogleCalendar,
    range: TimeSpan,
    filters: Readonly<Record<string, string>> = {},
  ): Promise<GoogleCalendarEvent[]> {
    const items: GoogleApiEvent[] = []
    let pageToken: string | undefined
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const params = new URLSearchParams({
        timeMin: new Date(range.start).toISOString(),
        timeMax: new Date(range.end).toISOString(),
        // Expands recurring events into their occurrences.
        singleEvents: 'true',
        maxResults: '250',
        fields: EVENT_FIELDS,
        ...filters,
      })
      if (pageToken !== undefined) {
        params.set('pageToken', pageToken)
      }
      const list = await this.#getJson(
        `${GOOGLE_CALENDAR_API}/calendars/${encodeURIComponent(calendar.id)}/events?${params.toString()}`,
        token,
        eventListSchema,
      )
      items.push(...list.items)
      pageToken = list.nextPageToken
      if (pageToken === undefined) {
        break
      }
    }
    return items.flatMap((item) => toGoogleCalendarEvent(item, calendar) ?? [])
  }

  #getJson<TOutput>(
    url: string,
    token: string,
    schema: ZodType<TOutput, unknown>,
  ): Promise<TOutput> {
    return this.#request(url, token, { headers: { Accept: 'application/json' } }, schema)
  }

  #sendJson<TOutput>(
    method: 'POST' | 'PATCH',
    url: string,
    token: string,
    payload: unknown,
    schema: ZodType<TOutput, unknown>,
  ): Promise<TOutput> {
    return this.#request(
      url,
      token,
      {
        method,
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
      schema,
    )
  }

  async #request<TOutput>(
    url: string,
    token: string,
    init: { method?: string; headers: Record<string, string>; body?: string },
    schema: ZodType<TOutput, unknown>,
  ): Promise<TOutput> {
    const response = await this.#deps.http.fetch(url, {
      ...init,
      headers: { ...init.headers, Authorization: `Bearer ${token}` },
    })
    const body: unknown = safeParseJson(await response.text())
    if (response.ok) {
      const parsed = schema.safeParse(body)
      if (!parsed.success) {
        throw new AppError('parse', 'Google Calendar sent a response Reflect could not read.')
      }
      return parsed.data
    }
    const apiError = apiErrorSchema.safeParse(body)
    const detail = apiError.success ? apiError.data.error.message : `status ${response.status}`
    if (response.status === 401) {
      // The token was revoked from the Google account's side.
      const revoked = this.#accounts.find((auth) => auth.accessToken === token)
      if (revoked !== undefined) {
        await this.#dropAccount(revoked)
      }
      throw new AppError('auth', 'Google no longer accepts this sign-in. Connect again.')
    }
    if (response.status === 403 || response.status === 404) {
      throw new AppError('notFound', `Google Calendar refused the request: ${detail}`)
    }
    throw new AppError('network', `Google Calendar request failed: ${detail}`)
  }

  async #dropAccount(auth: GoogleAuth): Promise<void> {
    if (this.#accounts.includes(auth)) {
      await this.#saveAccounts(this.#accounts.filter((account) => account !== auth))
    }
  }

  async #saveAccounts(accounts: readonly GoogleAuth[]): Promise<void> {
    this.#accounts = accounts
    this.#publishSettled()
    const { keychain } = this.#deps
    await (accounts.length === 0
      ? keychain.delete(GOOGLE_CALENDAR_AUTH_SECRET)
      : keychain.set(GOOGLE_CALENDAR_AUTH_SECRET, JSON.stringify(accounts)))
  }

  /**
   * Publish the state the stored connection implies, ending any `loading`
   * or `connecting`.
   */
  #publishSettled(): void {
    this.#publish({ status: this.#accounts.length === 0 ? 'disconnected' : 'connected' })
  }

  #publish(change: Pick<GoogleCalendarState, 'status'>): void {
    const accounts = this.#accounts.map((auth) => ({
      id: accountIdOf(auth),
      canWrite: grantsEventWrites(auth.scope),
    }))
    const next: GoogleCalendarState = {
      status: change.status,
      email: this.#accounts[0]?.email ?? null,
      accounts,
      hasClient: this.#client !== null,
      canWrite: accounts.some((account) => account.canWrite),
    }
    const current = this.#state
    if (
      current.status === next.status &&
      current.email === next.email &&
      current.hasClient === next.hasClient &&
      current.canWrite === next.canWrite &&
      current.accounts.length === accounts.length &&
      current.accounts.every((account, index) => {
        return account.id === accounts[index]?.id && account.canWrite === accounts[index].canWrite
      })
    ) {
      return
    }
    this.#state = next
    for (const listener of this.#listeners) {
      listener()
    }
  }
}

function parseStored<TOutput>(
  raw: string | null,
  schema: ZodType<TOutput, unknown>,
): TOutput | null {
  if (raw === null) {
    return null
  }
  const parsed = schema.safeParse(safeParseJson(raw))
  return parsed.success ? parsed.data : null
}

export function createGoogleCalendarService(
  deps: GoogleCalendarServiceDeps,
): GoogleCalendarService {
  return new GoogleCalendarServiceImpl(deps)
}
