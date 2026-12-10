// Educt fork: a person's side of the server's agent accounts. A member signs in and removes only
// their own Claude account, and every account answer they get shows that one alone.
import type { EductUser } from '../users/educt-users-file'
import {
  bindEductClaudeAccount,
  eductLiveClaudeAccountOf,
  eductPersonOfClaudeAccount,
  unbindEductClaudeAccount
} from './educt-claude-accounts'

// Each flow already answers only the device that started it.
const OWN_SIGN_IN_FLOW: ReadonlySet<string> = new Set([
  'accounts.hostSignInWait',
  'accounts.hostSignInSubmitCode',
  'accounts.hostSignInCancel'
])

// Who the host's own logins are and what it selected: not a person's to see.
const HOST_ONLY: ReadonlySet<string> = new Set([
  'systemDefault',
  'systemDefaultEmail',
  'systemDefaultOrganizationUuid',
  'systemDefaultHome',
  'systemDefaultMayBeCopied',
  'activeAccountIdsByRuntime'
])

// Usage readings of the server's logins, by provider: no person's to see (their own Claude
// account's is kept apart).
const SERVER_USAGE = [
  'codex',
  'gemini',
  'opencodeGo',
  'kimi',
  'minimax',
  'grok',
  'antigravity',
  'cursor',
  'copilot',
  'zcode',
  'muse',
  'deepseek'
]

// Calls that may add a Claude account to the server, besides a first-account sign-in.
const ADDS_CLAUDE_ACCOUNT: ReadonlySet<string> = new Set([
  'accounts.beginClaudeSignIn',
  'accounts.finishClaudeSignIn',
  'accounts.addClaudeFromConfigDir'
])

// How long a first-account sign-in, since its person last followed it, holds the server's one
// sign-in slot and waits for its account to show up.
const SIGN_IN_HOLD_MS = 10 * 60_000

const SIGN_IN_ENDED: ReadonlySet<unknown> = new Set(['failed', 'cancelled'])

// The server's one first-account sign-in whose account may still show up: whose, when it started,
// and when its person last followed it.
let pendingSignIn: { userId: string; startedAt: number; touchedAt: number } | null = null

function fieldsOf(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? { ...value } : {}
}

/** Whether `userId` may make this call about their own Claude account: sign in for their first
 *  account or again to theirs, follow that sign-in, or remove theirs. */
export function eductOwnClaudeAccountCall(
  method: string,
  params: unknown,
  userId: string
): boolean {
  const fields = fieldsOf(params)
  const own = eductLiveClaudeAccountOf(userId)
  if (method === 'accounts.hostSignInStart') {
    return fields.provider === 'claude' && fields.accountId === (own ?? undefined)
  }
  if (method === 'accounts.removeClaude') {
    return own !== null && fields.accountId === own
  }
  return OWN_SIGN_IN_FLOW.has(method)
}

function addsClaudeAccount(method: string, fields: Record<string, unknown>): boolean {
  return (
    ADDS_CLAUDE_ACCOUNT.has(method) ||
    (method === 'accounts.hostSignInStart' && fields.provider === 'claude' && !fields.accountId)
  )
}

function liveSignIn(): typeof pendingSignIn {
  if (pendingSignIn && Date.now() - pendingSignIn.touchedAt > SIGN_IN_HOLD_MS) {
    pendingSignIn = null
  }
  return pendingSignIn
}

/** Whether `userId` must wait to add a Claude account: someone else's first-account sign-in holds
 *  the server's one slot until its account shows up, it ends, or its person stops following it. */
export function eductClaudeSignInHeldFor(method: string, params: unknown, userId: string): boolean {
  const held = liveSignIn()
  return addsClaudeAccount(method, fieldsOf(params)) && held !== null && held.userId !== userId
}

function onlyOwn(state: unknown, own: string | null): unknown {
  const fields = fieldsOf(state)
  if (!Array.isArray(fields.accounts)) {
    return state
  }
  const accounts = fields.accounts.filter((account) => own !== null && fieldsOf(account).id === own)
  return {
    ...Object.fromEntries(Object.entries(fields).filter(([key]) => !HOST_ONLY.has(key))),
    accounts,
    activeAccountId: accounts.length > 0 ? own : null
  }
}

/** Usage readings: the person's own Claude account's alone. */
function ownUsage(rateLimits: unknown, own: string | null, ownSelected: boolean): unknown {
  const fields = fieldsOf(rateLimits)
  if (!('inactiveClaudeAccounts' in fields)) {
    return rateLimits
  }
  const inactive = Array.isArray(fields.inactiveClaudeAccounts) ? fields.inactiveClaudeAccounts : []
  return {
    ...fields,
    ...Object.fromEntries(SERVER_USAGE.filter((key) => key in fields).map((key) => [key, null])),
    claude: ownSelected ? fields.claude : null,
    inactiveClaudeAccounts: inactive.filter((entry) => own && fieldsOf(entry).accountId === own),
    inactiveCodexAccounts: [],
    ...('antigravityAccounts' in fields ? { antigravityAccounts: [] } : {})
  }
}

/** The Claude accounts an answer or a stream event lists, wherever it carries them. */
function listedClaudeAccounts(answer: unknown): Record<string, unknown>[] {
  const fields = fieldsOf(answer)
  const state = fieldsOf(fieldsOf(fields.snapshot).claude ?? fields.claude)
  return (Array.isArray(state.accounts) ? state.accounts : []).map(fieldsOf)
}

/** `user`'s first-account sign-in made its account once that account shows up in what they are
 *  sent (no one's, created since it started): it becomes theirs, whether or not their device was
 *  there when the sign-in finished. */
function claimSignedInAccount(user: EductUser | null | undefined, answer: unknown): void {
  const held = liveSignIn()
  if (!user || held?.userId !== user.id) {
    return
  }
  if (eductLiveClaudeAccountOf(user.id)) {
    pendingSignIn = null
    return
  }
  const made = listedClaudeAccounts(answer)
    .filter(
      (account) =>
        typeof account.id === 'string' &&
        !eductPersonOfClaudeAccount(account.id) &&
        Number(account.createdAt) >= held.startedAt
    )
    .sort((a, b) => Number(a.createdAt) - Number(b.createdAt))[0]
  if (typeof made?.id === 'string') {
    pendingSignIn = null
    bindEductClaudeAccount(user.id, made.id).catch((error: unknown) =>
      console.error('[educt] the Claude account could not be given to its person:', error)
    )
  }
}

/** An answer carrying account states (a snapshot, a stream event, a sign-in status, a removal), as
 *  `user` may see it: their own Claude account and its usage only, no one else's logins. A pending
 *  first-account sign-in of theirs takes its account from it first. */
export function eductAccountsFor(
  user: EductUser | null | undefined,
  answer: unknown,
  ownSelectedBefore = false
): unknown {
  claimSignedInAccount(user, answer)
  if (!user || user.role === 'admin' || typeof answer !== 'object' || answer === null) {
    return answer
  }
  const fields = fieldsOf(answer)
  const own = eductLiveClaudeAccountOf(user.id)
  if (Array.isArray(fields.accounts) && 'activeAccountId' in fields) {
    return onlyOwn(fields, own)
  }
  if (fields.type === 'usageDelta' && Array.isArray(fields.updates)) {
    // A reading with no account is the selected account's: theirs only while it is selected.
    const updates = fields.updates
      .map(fieldsOf)
      .filter(
        ({ provider, accountId }) =>
          own !== null &&
          provider === 'claude' &&
          (accountId === own || (accountId === null && ownSelectedBefore))
      )
    return { ...fields, updates }
  }
  const ownSelected = own !== null && fieldsOf(fields.claude).activeAccountId === own
  // Other providers' logins: no person's to see.
  const shown = Object.entries(fields).filter(([key]) => key !== 'opencode' && key !== 'devin')
  return {
    ...Object.fromEntries(shown),
    ...('claude' in fields ? { claude: onlyOwn(fields.claude, own) } : {}),
    ...('codex' in fields ? { codex: onlyOwn(fields.codex, null) } : {}),
    ...('rateLimits' in fields
      ? { rateLimits: ownUsage(fields.rateLimits, own, ownSelected) }
      : {}),
    ...('snapshot' in fields ? { snapshot: eductAccountsFor(user, fields.snapshot) } : {})
  }
}

/** The server's one sign-in slot after `method` answered `user`: their first-account sign-in takes
 *  it; anyone else's way of adding a Claude account frees it; their following it keeps it, until it
 *  fails or they cancel it. */
function noteSignIn(
  method: string,
  user: EductUser | null | undefined,
  fields: Record<string, unknown>,
  answer: unknown
): void {
  const now = Date.now()
  const mine = user !== null && user !== undefined && liveSignIn()?.userId === user.id
  if (addsClaudeAccount(method, fields)) {
    const first =
      method === 'accounts.hostSignInStart' && user && !eductLiveClaudeAccountOf(user.id)
    pendingSignIn = first ? { userId: user.id, startedAt: now, touchedAt: now } : null
  } else if (mine && pendingSignIn && OWN_SIGN_IN_FLOW.has(method)) {
    const ended =
      method === 'accounts.hostSignInCancel' || SIGN_IN_ENDED.has(fieldsOf(answer).phase)
    pendingSignIn = ended ? null : { ...pendingSignIn, touchedAt: now }
  }
}

/** Whether a stream event's snapshot has `user`'s own Claude account selected on the host;
 *  undefined for an event with no snapshot. */
export function eductOwnClaudeSelected(
  user: EductUser | null | undefined,
  event: unknown
): boolean | undefined {
  const snapshot = fieldsOf(fieldsOf(event).snapshot)
  if (!user || !('claude' in snapshot)) {
    return undefined
  }
  const own = eductLiveClaudeAccountOf(user.id)
  return own !== null && fieldsOf(snapshot.claude).activeAccountId === own
}

/** An `accounts.*` answer for `user`: a first-account sign-in is noted so its account becomes
 *  theirs, a removal frees the account, and what comes back shows only what they may see. */
export function eductAccountAnswer(
  method: string,
  user: EductUser | null | undefined,
  params: unknown,
  answer: unknown
): unknown {
  const fields = fieldsOf(params)
  noteSignIn(method, user, fields, answer)
  if (method === 'accounts.removeClaude' && typeof fields.accountId === 'string') {
    unbindEductClaudeAccount(fields.accountId).catch((error: unknown) =>
      console.error('[educt] the removed Claude account is still on its person:', error)
    )
  }
  return eductAccountsFor(user, answer)
}

/** A chat's account usage (`agentSession.accountUsage`, Codex chats on the server's account): not a
 *  member's or a reader's to see. */
export function eductAccountUsageFor(user: EductUser | null | undefined, answer: unknown): unknown {
  return !user || user.role === 'admin' ? answer : { status: 'unsupported' }
}

export function resetEductSignIns(): void {
  pendingSignIn = null
}
