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

// First-account sign-ins by flow: whose, and when they started (the newest kept).
const firstSignIns = new Map<string, { userId: string; startedAt: number }>()
const KEPT_SIGN_INS = 100

const SETTLED: ReadonlySet<unknown> = new Set(['signedIn', 'failed', 'cancelled'])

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

/** `user`'s first-account sign-in, as its own flow answers them: ended, its record goes; signed
 *  in, the account it made becomes theirs. Every Claude account change on the host waits for the one
 *  before it, so the newest account the flow's own result lists is the one it made. */
function claimSignedInAccount(user: EductUser, answer: unknown): void {
  const status = fieldsOf(answer)
  const flowId = typeof status.flowId === 'string' ? status.flowId : ''
  const flow = firstSignIns.get(flowId)
  if (flow?.userId !== user.id || !SETTLED.has(status.phase)) {
    return
  }
  firstSignIns.delete(flowId)
  const state = fieldsOf(status.claude)
  const made = (Array.isArray(state.accounts) ? state.accounts : [])
    .map(fieldsOf)
    .sort((a, b) => Number(b.createdAt) - Number(a.createdAt))[0]
  if (
    status.phase === 'signedIn' &&
    typeof made?.id === 'string' &&
    Number(made.createdAt) >= flow.startedAt &&
    !eductPersonOfClaudeAccount(made.id) &&
    !eductLiveClaudeAccountOf(user.id)
  ) {
    bindEductClaudeAccount(user.id, made.id).catch((error: unknown) =>
      console.error('[educt] the Claude account could not be given to its person:', error)
    )
  }
}

/** An answer carrying account states (a snapshot, a stream event, a sign-in status, a removal), as
 *  `user` may see it: their own Claude account and its usage only, no one else's logins. */
export function eductAccountsFor(
  user: EductUser | null | undefined,
  answer: unknown,
  ownSelectedBefore = false
): unknown {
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
  const first = fields.provider === 'claude' && !fields.accountId
  const flowId = fieldsOf(answer).flowId
  if (method === 'accounts.hostSignInStart' && user && first && typeof flowId === 'string') {
    if (!eductLiveClaudeAccountOf(user.id)) {
      firstSignIns.delete(flowId)
      firstSignIns.set(flowId, { userId: user.id, startedAt: Date.now() })
      if (firstSignIns.size > KEPT_SIGN_INS) {
        firstSignIns.delete(firstSignIns.keys().next().value ?? '')
      }
    }
  }
  if (user && OWN_SIGN_IN_FLOW.has(method)) {
    claimSignedInAccount(user, answer)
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
  firstSignIns.clear()
}
