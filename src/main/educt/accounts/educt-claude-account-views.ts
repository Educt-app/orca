// Educt fork: a person's side of the server's agent accounts. A member signs in and removes only
// their own Claude account, and every account answer they get shows that one alone.
import type { EductUser } from '../users/educt-users-file'
import { eductLiveClaudeAccountOf, unbindEductClaudeAccount } from './educt-claude-accounts'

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

/** Account ids by provider, as `own`'s person may see them: their own Claude account alone, and no
 *  provider's other accounts. */
function ownAccountIds(byProvider: unknown, own: string | null): unknown {
  const lists = fieldsOf(byProvider)
  const claude = Array.isArray(lists.claude) ? lists.claude : []
  return {
    ...Object.fromEntries(Object.keys(lists).map((provider) => [provider, []])),
    ...('claude' in lists
      ? { claude: claude.filter((accountId) => own !== null && accountId === own) }
      : {})
  }
}

/** The host's automatic switching (v1.4.313's `switching`): the person's own Claude account among
 *  the paused ones, and no one else's. */
function ownSwitching(switching: unknown, own: string | null): unknown {
  const fields = fieldsOf(switching)
  return 'pausedAccounts' in fields
    ? { ...fields, pausedAccounts: ownAccountIds(fields.pausedAccounts, own) }
    : switching
}

/** Each agent's environment with its variables' names only. */
function namesOnly(agentEnv: unknown): unknown {
  return Object.fromEntries(
    Object.entries(fieldsOf(agentEnv)).map(([agent, env]) => [
      agent,
      Object.fromEntries(Object.keys(fieldsOf(env)).map((name) => [name, '']))
    ])
  )
}

/** The host's settings (settings.get, settings.getAgentLaunch) as `user` may see them: their own
 *  Claude account alone in the account order and paused accounts, and no MiniMax account. A reader,
 *  who launches no agent, gets the agents' environment variables without their values. */
export function eductSettingsFor(user: EductUser | null | undefined, answer: unknown): unknown {
  if (!user || user.role === 'admin' || typeof answer !== 'object' || answer === null) {
    return answer
  }
  const fields = fieldsOf(answer)
  const settings = fieldsOf(fields.settings)
  const own = eductLiveClaudeAccountOf(user.id)
  const accountLists = (['pausedAccounts', 'providerAccountOrder'] as const).filter(
    (key) => key in settings
  )
  return {
    ...fields,
    settings: {
      ...settings,
      ...Object.fromEntries(accountLists.map((key) => [key, ownAccountIds(settings[key], own)])),
      ...('minimaxGroupId' in settings ? { minimaxGroupId: '' } : {}),
      ...(user.role === 'reader' && 'agentDefaultEnv' in settings
        ? { agentDefaultEnv: namesOnly(settings.agentDefaultEnv) }
        : {})
    }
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
    ...('snapshot' in fields ? { snapshot: eductAccountsFor(user, fields.snapshot) } : {}),
    ...('switching' in fields ? { switching: ownSwitching(fields.switching, own) } : {})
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

/** An `accounts.*` answer for `user`: a removal frees the account, and what comes back shows only
 *  what they may see. A first-account sign-in's account becomes theirs elsewhere
 *  (educt-claude-sign-in.ts). */
export function eductAccountAnswer(
  method: string,
  user: EductUser | null | undefined,
  params: unknown,
  answer: unknown
): unknown {
  const fields = fieldsOf(params)
  if (method === 'accounts.removeClaude' && typeof fields.accountId === 'string') {
    unbindEductClaudeAccount(fields.accountId).catch((error: unknown) =>
      console.error('[educt] the removed Claude account is still on its person:', error)
    )
  }
  return eductAccountsFor(user, answer)
}

/** A chat's account usage (`agentSession.accountUsage`, the chat's `/usage`): upstream reads the
 *  account picked on the server (Codex; since v1.4.312 Claude and Antigravity too), never the turn's
 *  person's, so it is not a member's or a reader's to see. */
export function eductAccountUsageFor(user: EductUser | null | undefined, answer: unknown): unknown {
  return !user || user.role === 'admin' ? answer : { status: 'unsupported' }
}
