// Educt fork: a person's side of the server's agent accounts. A member signs in and removes only
// their own Claude account, and every account list they get shows that one alone.
import type { EductUser } from '../users/educt-users-file'
import {
  bindEductClaudeAccount,
  eductClaudeAccountOf,
  eductPersonOfClaudeAccount,
  unbindEductClaudeAccount
} from './educt-claude-accounts'

// Each flow already answers only the device that started it.
const OWN_SIGN_IN_FLOW: ReadonlySet<string> = new Set([
  'accounts.hostSignInWait',
  'accounts.hostSignInSubmitCode',
  'accounts.hostSignInCancel'
])

function fieldsOf(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? { ...value } : {}
}

/** Whether `userId` may make this call about their own Claude account: start a sign-in (a new
 *  account, or theirs again), follow it, or remove theirs. */
export function eductOwnClaudeAccountCall(
  method: string,
  params: unknown,
  userId: string
): boolean {
  const fields = fieldsOf(params)
  const own = eductClaudeAccountOf(userId)
  if (method === 'accounts.hostSignInStart') {
    return (
      fields.provider === 'claude' && (fields.accountId === undefined || fields.accountId === own)
    )
  }
  if (method === 'accounts.removeClaude') {
    return own !== null && fields.accountId === own
  }
  return OWN_SIGN_IN_FLOW.has(method)
}

// Who the host's own login is: not a person's to see.
const SYSTEM_LOGIN: ReadonlySet<string> = new Set([
  'systemDefaultEmail',
  'systemDefaultOrganizationUuid',
  'systemDefaultHome',
  'systemDefaultMayBeCopied'
])

function onlyOwn(state: unknown, own: string | null): unknown {
  const fields = fieldsOf(state)
  if (!Array.isArray(fields.accounts)) {
    return state
  }
  const accounts = fields.accounts.filter((account) => own !== null && fieldsOf(account).id === own)
  return {
    ...Object.fromEntries(Object.entries(fields).filter(([key]) => !SYSTEM_LOGIN.has(key))),
    accounts,
    activeAccountId: accounts.length > 0 ? own : null
  }
}

/** An answer carrying account states (a snapshot, a stream's snapshot, a sign-in status, a removal),
 *  as `user` may see it: their own Claude account only, no one's Codex, no system login. */
export function eductAccountsFor(user: EductUser | null | undefined, answer: unknown): unknown {
  if (!user || user.role === 'admin' || typeof answer !== 'object' || answer === null) {
    return answer
  }
  const fields = fieldsOf(answer)
  const own = eductClaudeAccountOf(user.id)
  if (Array.isArray(fields.accounts) && 'activeAccountId' in fields) {
    return onlyOwn(fields, own)
  }
  return {
    ...fields,
    ...('claude' in fields ? { claude: onlyOwn(fields.claude, own) } : {}),
    ...('codex' in fields ? { codex: onlyOwn(fields.codex, null) } : {}),
    ...('snapshot' in fields ? { snapshot: eductAccountsFor(user, fields.snapshot) } : {})
  }
}

/** A Claude sign-in of `user`'s that just signed in: the newest account no one has becomes theirs. */
export function eductClaimSignedInAccount(
  user: EductUser | null | undefined,
  status: unknown
): void {
  const fields = fieldsOf(status)
  if (!user || fields.phase !== 'signedIn' || fields.provider !== 'claude') {
    return
  }
  const accounts = fieldsOf(fields.claude).accounts
  const fresh = (Array.isArray(accounts) ? accounts : [])
    .map(fieldsOf)
    .filter((account) => typeof account.id === 'string' && !eductPersonOfClaudeAccount(account.id))
    .sort((a, b) => Number(b.createdAt) - Number(a.createdAt))[0]
  if (typeof fresh?.id === 'string') {
    bindEductClaudeAccount(user.id, fresh.id).catch((error: unknown) =>
      console.error('[educt] the Claude account could not be given to its person:', error)
    )
  }
}

/** A removed Claude account is no one's any more. */
export function eductForgetRemovedAccount(params: unknown): void {
  const { accountId } = fieldsOf(params)
  if (typeof accountId === 'string') {
    unbindEductClaudeAccount(accountId).catch((error: unknown) =>
      console.error('[educt] the removed Claude account is still on its person:', error)
    )
  }
}

/** An `accounts.*` answer for `user`: a finished sign-in gives them its new account, a removal frees
 *  it, and what comes back shows only what they may see. */
export function eductAccountAnswer(
  method: string,
  user: EductUser | null | undefined,
  params: unknown,
  answer: unknown
): unknown {
  if (method === 'accounts.hostSignInWait' || method === 'accounts.hostSignInSubmitCode') {
    eductClaimSignedInAccount(user, answer)
  }
  if (method === 'accounts.removeClaude') {
    eductForgetRemovedAccount(params)
  }
  return eductAccountsFor(user, answer)
}
