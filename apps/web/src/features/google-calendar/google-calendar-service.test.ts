import { returnNull } from '@ocavue/utils'
import { describe, expect, it } from 'vitest'
import { isAppError } from '@reflect/core'
import {
  createTestClockService,
  createTestHttpService,
  createTestLoggerService,
  createTestSecretStoreService,
} from '@reflect/core/testing'
import {
  calendarVisibilityKey,
  createGoogleCalendarService,
  GOOGLE_CALENDAR_AUTH_SECRET,
  GOOGLE_CALENDAR_CLIENT_SECRET,
  type GoogleCalendarService,
} from './google-calendar-service.ts'
import { GOOGLE_CALENDAR_SCOPES, GOOGLE_REVOKE_URL, GOOGLE_TOKEN_URL } from './lib/google-oauth.ts'

const NOW = Date.parse('2026-11-16T10:00:00Z')
const CLIENT = { clientId: 'client-id', clientSecret: 'client-secret' }
const API = 'https://www.googleapis.com/calendar/v3'

interface Harness {
  service: GoogleCalendarService
  http: ReturnType<typeof createTestHttpService>
  keychain: ReturnType<typeof createTestSecretStoreService>
  clock: ReturnType<typeof createTestClockService>
  opened: string[]
}

interface HarnessOptions {
  secrets?: Record<string, string>
  /** The redirect query, given the `state` of the opened consent URL. */
  redirect?: (state: string) => string | null
}

function storedAuth(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    accessToken: 'access-1',
    refreshToken: 'refresh-1',
    expiresAt: NOW + 3_600_000,
    email: 'me@example.com',
    scope: GOOGLE_CALENDAR_SCOPES,
    ...overrides,
  })
}

function connectedSecrets(overrides: Record<string, unknown> = {}): Record<string, string> {
  return {
    [GOOGLE_CALENDAR_CLIENT_SECRET]: JSON.stringify(CLIENT),
    [GOOGLE_CALENDAR_AUTH_SECRET]: storedAuth(overrides),
  }
}

function twoAccountSecrets(): Record<string, string> {
  const work = {
    accessToken: 'access-work',
    refreshToken: 'refresh-work',
    expiresAt: NOW + 3_600_000,
    email: 'work@example.com',
    scope: GOOGLE_CALENDAR_SCOPES,
  }
  return {
    [GOOGLE_CALENDAR_CLIENT_SECRET]: JSON.stringify(CLIENT),
    [GOOGLE_CALENDAR_AUTH_SECRET]: `[${storedAuth()},${JSON.stringify(work)}]`,
  }
}

function createHarness(options: HarnessOptions = {}): Harness {
  const opened: string[] = []
  const redirect = options.redirect ?? ((state: string) => `state=${state}&code=code-1`)
  const loopback = {
    cancelled: 0,
    start: () => Promise.resolve(51234),
    wait: () => {
      const state = new URL(opened.at(-1) ?? '').searchParams.get('state') ?? ''
      return Promise.resolve(redirect(state))
    },
    cancel: () => {
      loopback.cancelled += 1
      return Promise.resolve()
    },
  }
  const http = createTestHttpService()
  const keychain = createTestSecretStoreService(options.secrets)
  const clock = createTestClockService({ now: NOW })
  const service = createGoogleCalendarService({
    loopback,
    http,
    clock,
    logger: createTestLoggerService(),
    keychain,
    openUrl: (url) => {
      opened.push(url)
      return Promise.resolve()
    },
  })
  return { service, http, keychain, clock, opened }
}

function serveTokens(http: Harness['http'], json: unknown, status = 200): void {
  http.on('POST', GOOGLE_TOKEN_URL, { status, json })
}

describe('connect', () => {
  it('signs in through the loopback redirect and keeps the tokens in the keychain', async () => {
    const { service, http, keychain, opened } = createHarness()
    serveTokens(http, {
      access_token: 'access-1',
      refresh_token: 'refresh-1',
      expires_in: 3600,
      scope: GOOGLE_CALENDAR_SCOPES,
    })
    http.on('GET', `${API}/calendars/primary?fields=id`, {
      status: 200,
      json: { id: 'me@example.com' },
    })

    expect(await service.connect(CLIENT)).toBe(true)

    expect(service.getState()).toEqual({
      status: 'connected',
      email: 'me@example.com',
      accounts: [{ id: 'me@example.com', canWrite: true }],
      hasClient: true,
      canWrite: true,
    })
    const consent = new URL(opened[0] ?? '')
    expect(consent.searchParams.get('redirect_uri')).toBe('http://127.0.0.1:51234')
    const exchange = new URLSearchParams(
      http.requests().find((request) => request.url === GOOGLE_TOKEN_URL)?.body ?? '',
    )
    expect(exchange.get('code')).toBe('code-1')
    expect(exchange.get('redirect_uri')).toBe('http://127.0.0.1:51234')
    expect(exchange.get('code_verifier')).not.toBeNull()
    expect(JSON.parse(keychain.snapshot()[GOOGLE_CALENDAR_AUTH_SECRET] ?? '')).toEqual([
      {
        accessToken: 'access-1',
        refreshToken: 'refresh-1',
        expiresAt: NOW + 3_600_000,
        email: 'me@example.com',
        scope: GOOGLE_CALENDAR_SCOPES,
      },
    ])
    expect(JSON.parse(keychain.snapshot()[GOOGLE_CALENDAR_CLIENT_SECRET] ?? '')).toEqual(CLIENT)
  })

  it('refuses a redirect whose state is not this sign-in’s', async () => {
    const { service, http, keychain } = createHarness({
      redirect: () => 'state=forged&code=code-1',
    })

    await expect(service.connect(CLIENT)).rejects.toThrow('did not match')

    expect(http.requests()).toEqual([])
    expect(keychain.snapshot()).toEqual({})
    expect(service.getState().status).toBe('disconnected')
  })

  it('resolves false and stores nothing when the sign-in is cancelled', async () => {
    const { service, keychain } = createHarness({ redirect: returnNull })

    expect(await service.connect(CLIENT)).toBe(false)

    expect(keychain.snapshot()).toEqual({})
    expect(service.getState().status).toBe('disconnected')
  })

  it('reports a declined consent', async () => {
    const { service } = createHarness({
      redirect: (state) => `error=access_denied&state=${state}`,
    })
    await expect(service.connect(CLIENT)).rejects.toThrow('cancelled')
  })

  it('surfaces Google’s explanation when the Calendar API is not enabled', async () => {
    const { service, http, keychain } = createHarness()
    serveTokens(http, { access_token: 'access-1', refresh_token: 'refresh-1', expires_in: 3600 })
    http.on('GET', `${API}/calendars/primary?fields=id`, {
      status: 403,
      json: { error: { message: 'Google Calendar API has not been used in project 1 before.' } },
    })

    await expect(service.connect(CLIENT)).rejects.toThrow('has not been used in project')
    expect(keychain.snapshot()).toEqual({})
  })

  it('needs an OAuth client', async () => {
    const { service } = createHarness()
    await expect(service.connect()).rejects.toThrow('client ID')
  })
})

describe('listEvents', () => {
  const range = {
    start: Date.parse('2026-11-16T00:00:00Z'),
    end: Date.parse('2026-11-23T00:00:00Z'),
  }

  function serveCalendars(http: Harness['http']): void {
    http.on('GET', (url) => url.startsWith(`${API}/users/me/calendarList`), {
      status: 200,
      json: {
        items: [
          { id: 'me@example.com', summary: 'Mine', selected: true, backgroundColor: '#111111' },
          { id: 'gone@example.com', summary: 'Gone', selected: true },
          { id: 'hols', summary: 'Holidays', selected: false },
        ],
      },
    })
    http.on('GET', (url) => url.startsWith(`${API}/calendars/gone%40example.com/events`), {
      status: 404,
      json: { error: { message: 'Not Found' } },
    })
  }

  it('reads the ticked calendars, following pages and skipping an unreadable one', async () => {
    const { service, http } = createHarness({ secrets: connectedSecrets() })
    serveCalendars(http)
    http.on(
      'GET',
      (url) => url.startsWith(`${API}/calendars/me%40example.com/events`),
      (request) => {
        const second = new URL(request.url).searchParams.get('pageToken') === 'page-2'
        return Response.json(
          second
            ? {
                items: [
                  {
                    id: 'b',
                    summary: 'Review',
                    start: { dateTime: '2026-11-17T12:00:00Z' },
                    end: { dateTime: '2026-11-17T13:00:00Z' },
                  },
                ],
              }
            : {
                nextPageToken: 'page-2',
                items: [
                  {
                    id: 'a',
                    summary: 'Standup',
                    start: { dateTime: '2026-11-18T09:00:00Z' },
                    end: { dateTime: '2026-11-18T09:30:00Z' },
                  },
                ],
              },
        )
      },
    )

    const events = await service.listEvents(range)

    expect(events.map((event) => [event.title, event.color])).toEqual([
      ['Review', '#111111'],
      ['Standup', '#111111'],
    ])
    const eventRequests = http.requests().filter((request) => request.url.includes('/events?'))
    expect(eventRequests.some((request) => request.url.includes('/calendars/hols/'))).toBe(false)
    const params = new URL(eventRequests[0]?.url ?? '').searchParams
    expect(params.get('timeMin')).toBe('2026-11-16T00:00:00.000Z')
    expect(params.get('timeMax')).toBe('2026-11-23T00:00:00.000Z')
    expect(params.get('singleEvents')).toBe('true')
    expect(eventRequests[0]?.headers.get('Authorization')).toBe('Bearer access-1')
  })

  it('refreshes an expired access token once for concurrent reads', async () => {
    const { service, http, keychain } = createHarness({
      secrets: connectedSecrets({ expiresAt: NOW - 1 }),
    })
    serveTokens(http, { access_token: 'access-2', expires_in: 3600 })
    http.on('GET', (url) => url.startsWith(API), { status: 200, json: { items: [] } })

    await Promise.all([service.listEvents(range), service.listEvents(range)])

    const refreshes = http.requests().filter((request) => request.url === GOOGLE_TOKEN_URL)
    expect(refreshes).toHaveLength(1)
    expect(new URLSearchParams(refreshes[0]?.body ?? '').get('refresh_token')).toBe('refresh-1')
    expect(JSON.parse(keychain.snapshot()[GOOGLE_CALENDAR_AUTH_SECRET] ?? '')).toMatchObject([
      { accessToken: 'access-2', refreshToken: 'refresh-1', expiresAt: NOW + 3_600_000 },
    ])
  })

  it('disconnects when Google no longer honours the refresh token', async () => {
    const { service, http, keychain } = createHarness({
      secrets: connectedSecrets({ expiresAt: NOW - 1 }),
    })
    serveTokens(http, { error: 'invalid_grant' }, 400)

    const failure: unknown = await service.listEvents(range).catch((error: unknown) => error)

    expect(isAppError(failure) && failure.kind).toBe('auth')
    expect(service.getState()).toEqual({
      status: 'disconnected',
      email: null,
      accounts: [],
      hasClient: true,
      canWrite: false,
    })
    expect(keychain.snapshot()[GOOGLE_CALENDAR_AUTH_SECRET]).toBeUndefined()
  })

  it('rejects while not connected', async () => {
    const { service } = createHarness()
    await expect(service.listEvents(range)).rejects.toThrow('not connected')
  })

  it('reads every account with its own token and follows the chosen calendars', async () => {
    const { service, http } = createHarness({ secrets: twoAccountSecrets() })
    http.on(
      'GET',
      (url) => url.startsWith(`${API}/users/me/calendarList`),
      (request) => {
        const work = request.headers.get('Authorization') === 'Bearer access-work'
        return Response.json({
          items: work
            ? [{ id: 'work@example.com', summary: 'Work', selected: true }]
            : [
                { id: 'me@example.com', summary: 'Mine', selected: true },
                { id: 'hols', summary: 'Holidays', selected: false },
              ],
        })
      },
    )
    http.on(
      'GET',
      (url) => url.includes('/events?'),
      (request) => {
        const calendar = decodeURIComponent(new URL(request.url).pathname.split('/')[4] ?? '')
        return Response.json({
          items: [
            {
              id: `on-${calendar}`,
              summary: calendar,
              start: { dateTime: '2026-11-17T12:00:00Z' },
              end: { dateTime: '2026-11-17T13:00:00Z' },
            },
          ],
        })
      },
    )

    const events = await service.listEvents(range, {
      [calendarVisibilityKey('me@example.com', 'me@example.com')]: false,
      [calendarVisibilityKey('me@example.com', 'hols')]: true,
    })

    expect(events.map((event) => [event.title, event.account])).toEqual([
      ['hols', 'me@example.com'],
      ['work@example.com', 'work@example.com'],
    ])
    expect(service.getState().accounts).toEqual([
      { id: 'me@example.com', canWrite: true },
      { id: 'work@example.com', canWrite: true },
    ])
  })
})

describe('writes', () => {
  const event = {
    id: 'uid-1:0',
    calendarId: 'me@example.com',
    eventId: 'e1',
    title: 'Standup',
    startsAt: Date.parse('2026-11-16T09:00:00Z'),
    endsAt: Date.parse('2026-11-16T09:30:00Z'),
    allDay: false,
    color: '#111111',
    editable: true,
    seriesId: null,
    done: false,
    location: null,
    hasGuests: false,
    taskNote: null,
    account: 'me@example.com',
  }
  const span = {
    start: Date.parse('2026-11-17T13:00:00Z'),
    end: Date.parse('2026-11-17T14:00:00Z'),
  }
  const answer = {
    id: 'e1',
    iCalUID: 'uid-1',
    summary: 'Standup',
    start: { dateTime: '2026-11-17T13:00:00Z' },
    end: { dateTime: '2026-11-17T14:00:00Z' },
  }

  it('moves an event by patching only its times', async () => {
    const { service, http } = createHarness({ secrets: connectedSecrets() })
    http.on('PATCH', (url) => url.startsWith(`${API}/calendars/me%40example.com/events/e1?`), {
      status: 200,
      json: answer,
    })

    const moved = await service.moveEvent(event, span)

    expect(moved).toMatchObject({
      startsAt: span.start,
      endsAt: span.end,
      color: '#111111',
      editable: true,
    })
    const request = http.requests().find((sent) => sent.method === 'PATCH')
    expect(JSON.parse(request?.body ?? '')).toEqual({
      start: { dateTime: '2026-11-17T13:00:00.000Z' },
      end: { dateTime: '2026-11-17T14:00:00.000Z' },
    })
    expect(new URL(request?.url ?? '').searchParams.get('sendUpdates')).toBe('none')
  })

  it('deletes an event from its own calendar', async () => {
    const { service, http } = createHarness({ secrets: connectedSecrets() })
    http.on(
      'DELETE',
      `${API}/calendars/me%40example.com/events/e1`,
      new Response(null, { status: 204 }),
    )

    await service.deleteEvent(event)

    expect(http.requests().filter((sent) => sent.method === 'DELETE')).toHaveLength(1)
  })

  it('creates an event on the primary calendar', async () => {
    const { service, http } = createHarness({ secrets: connectedSecrets() })
    http.on('POST', (url) => url.startsWith(`${API}/calendars/primary/events?`), {
      status: 200,
      json: { ...answer, id: 'new', iCalUID: 'uid-new', summary: 'Plan week' },
    })

    const created = await service.createEvent({ title: 'Plan week', span })

    expect(created).toMatchObject({ title: 'Plan week', eventId: 'new', startsAt: span.start })
    const request = http.requests().find((sent) => sent.method === 'POST')
    expect(JSON.parse(request?.body ?? '')).toEqual({
      summary: 'Plan week',
      reminders: { useDefault: false, overrides: [] },
      start: { dateTime: '2026-11-17T13:00:00.000Z' },
      end: { dateTime: '2026-11-17T14:00:00.000Z' },
    })
  })

  it('refuses to write through a read-only sign-in without calling Google', async () => {
    const { service, http } = createHarness({
      secrets: connectedSecrets({ scope: 'https://www.googleapis.com/auth/calendar.readonly' }),
    })
    await service.load()

    expect(service.getState().canWrite).toBe(false)
    await expect(service.moveEvent(event, span)).rejects.toThrow('read-only')
    await expect(service.createEvent({ title: 'x', span })).rejects.toThrow('read-only')
    expect(http.requests()).toEqual([])
  })
})

describe('disconnect', () => {
  it('signs out one account and keeps the others', async () => {
    const { service, http, keychain } = createHarness({ secrets: twoAccountSecrets() })
    http.on('POST', GOOGLE_REVOKE_URL, { status: 200 })

    await service.disconnect('me@example.com')

    expect(service.getState()).toMatchObject({
      status: 'connected',
      email: 'work@example.com',
      accounts: [{ id: 'work@example.com', canWrite: true }],
    })
    expect(JSON.parse(keychain.snapshot()[GOOGLE_CALENDAR_AUTH_SECRET] ?? '')).toMatchObject([
      { email: 'work@example.com' },
    ])
    const revoke = http.requests().find((request) => request.url === GOOGLE_REVOKE_URL)
    expect(new URLSearchParams(revoke?.body ?? '').get('token')).toBe('refresh-1')
  })

  it('revokes the token and keeps the OAuth client for the next sign-in', async () => {
    const { service, http, keychain } = createHarness({ secrets: connectedSecrets() })
    http.on('POST', GOOGLE_REVOKE_URL, { status: 200 })
    await service.load()
    expect(service.getState().status).toBe('connected')

    await service.disconnect()

    expect(service.getState()).toEqual({
      status: 'disconnected',
      email: null,
      accounts: [],
      hasClient: true,
      canWrite: false,
    })
    expect(Object.keys(keychain.snapshot())).toEqual([GOOGLE_CALENDAR_CLIENT_SECRET])
    const revoke = http.requests().find((request) => request.url === GOOGLE_REVOKE_URL)
    expect(new URLSearchParams(revoke?.body ?? '').get('token')).toBe('refresh-1')
  })

  it('forgets the OAuth client on request', async () => {
    const { service, keychain } = createHarness({ secrets: connectedSecrets() })

    await service.forgetClient()

    expect(keychain.snapshot()).toEqual({})
    expect(service.getState()).toEqual({
      status: 'disconnected',
      email: null,
      accounts: [],
      hasClient: false,
      canWrite: false,
    })
  })
})
