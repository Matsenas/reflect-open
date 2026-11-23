import { invoke } from '@tauri-apps/api/core'
import { z } from 'zod'
import { AppError, toAppError } from '@reflect/core'
import type { OAuthLoopbackPort } from '@/features/google-calendar/google-calendar-service.ts'

async function call<TOutput>(command: string, schema: z.ZodType<TOutput>): Promise<TOutput> {
  let raw: unknown
  try {
    raw = await invoke(command)
  } catch (error: unknown) {
    throw toAppError(error)
  }
  const parsed = schema.safeParse(raw)
  if (!parsed.success) {
    throw new AppError('parse', `"${command}" answered an unexpected value`)
  }
  return parsed.data
}

/**
 * The shell's loopback listener (`apps/tauri/src/oauth_loopback.rs`). Its
 * commands are fork-only, so they sit outside the generated command table
 * that `IpcBridgeService.call` is typed against.
 */
export function createTauriOAuthLoopback(): OAuthLoopbackPort {
  return {
    start: () => call('oauth_loopback_start', z.number().int().positive()),
    wait: () => call('oauth_loopback_wait', z.string().nullable()),
    cancel: async () => {
      await call('oauth_loopback_cancel', z.null())
    },
  }
}
