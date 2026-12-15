import type {Command} from '@oclif/core'

import {warnDelinquency} from './delinquency.js'

type AccountLookup = {
  account: {email?: null | string}
  delinquency: Parameters<typeof warnDelinquency>[2]
}

/**
 * Resolve the account label for a labs spinner without letting a cosmetic read block the change.
 *
 * The account read only labels the spinner; it does not affect what the PATCH does. A failed
 * lookup warns and returns `fallback`, so the change still runs (approved plan 4A amendment).
 * Cancellation is not a lookup failure: it rethrows, so no warning is printed and the SDK never
 * dispatches the PATCH.
 */
export async function resolveAccountLabel(
  command: Pick<Command, 'warn'>,
  lookup: () => Promise<AccountLookup>,
  fallback: string,
): Promise<string> {
  let result: AccountLookup
  try {
    result = await lookup()
  } catch (error: unknown) {
    if (isAbortError(error)) throw error
    command.warn(`Couldn't look up the account for the spinner label; continuing. ${messageOf(error)}`)
    return fallback
  }

  warnDelinquency(command, 'account', result.delinquency)
  return result.account.email || fallback
}

function isAbortError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as {name?: unknown}).name === 'AbortError'
}

function messageOf(error: unknown): string {
  return error instanceof Error && error.message ? error.message : 'Unknown error.'
}
