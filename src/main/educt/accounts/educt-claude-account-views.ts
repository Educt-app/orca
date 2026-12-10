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

// A first-account sign-in waits this long for its account to show up.
const SIGN_IN_CLAIM_MS = 60 * 60_000

// People whose first-account sign-in may have made their account, and when it started.
const pendingSignIns = new Map<string, number>()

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
  const startedAt = user ? pendingSignIns.get(user.id) : undefined
  if (!user || startedAt === undefined) {
    return
  }
  if (eductLiveClaudeAccountOf(user.id) || Date.now() - startedAt > SIGN_IN_CLAIM_MS) {
    pendingSignIns.delete(user.id)
    return
  }
  const made = listedClaudeAccounts(answer)
    .filter(
      (account) =>
        typeof account.id === 'string' &&
        !eductPersonOfClaudeAccount(account.id) &&
        Number(account.createdAt) >= startedAt
    )
    .sort((a, b) => Number(b.createdAt) - Number(a.createdAt))[0]
  if (typeof made?.id === 'string') {
    pendingSignIns.delete(user.id)
    bindEductClaudeAccount(user.id, made.id).catch((error: unknown) =>
      console.error('[educt] the Claude account could not be given to its person:', error)
    )
  }
}

/** An answer carrying account states (a snapshot, a stream event, a sign-in status, a removal), as
 *  `user` may see it: their own Claude account and its usage only, no one else's logins. A pending
 *  first-account sign-in of theirs takes its account from it first. */
export function eductAccountsFor(user: EductUser | null | undefined, answer: unknown): unknown {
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
    const updates = fields.updates.filter(
      (update) =>
        own && fieldsOf(update).provider === 'claude' && fieldsOf(update).accountId === own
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

/** An `accounts.*` answer for `user`: a first-account sign-in is noted so its account becomes
 *  theirs, a removal frees the account, and what comes back shows only what they may see. */
export function eductAccountAnswer(
  method: string,
  user: EductUser | null | undefined,
  params: unknown,
  answer: unknown
): unknown {
  const fields = fieldsOf(params)
  if (method === 'accounts.hostSignInStart' && user && fields.provider === 'claude') {
    if (!fields.accountId && !eductLiveClaudeAccountOf(user.id)) {
      pendingSignIns.set(user.id, Date.now())
    }
  }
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
  pendingSignIns.clear()
}
