// Educt fork: each turn runs on the Claude account of the person who asked for it. The delivery tells
// the fork whose message it hands over next; a launch reads that once for its flag checks and its
// account, and the check that retires a child started under another account reads it too.
import { agentJournalSubmissionKey } from '../../../shared/agent-session/journal/agent-session-journal-item-key'
import type {
  AgentJournalRenderItem,
  AgentJournalSubmission
} from '../../../shared/agent-session/journal/agent-session-journal-types'
import type { AgentJournalBotMessageFields } from '../../../shared/agent-session/journal/agent-journal-bot-message-fields'
import type { StructuredAgentSessionDeliveryLoopDeps } from '../../native-chat/agent-session-wire/delivery/structured-agent-session-delivery-loop-deps'
import type { ClaudeAccountRecipe } from '../../../shared/agent-session/lifecycle/accounts/agent-session-acquired-account'
import {
  agentSessionAccountHome,
  type AgentSessionAccountHome
} from '../../../shared/agent-session/lifecycle/accounts/agent-session-account-home'
import { botGroupSendOperation } from '../../../shared/bots/bot-group-journal'
import type { ClaudeProfileRouter } from '../../claude-accounts/profiles/routing/claude-profile-router'
import { getClaudeProfileRouter } from '../../claude-accounts/profiles/routing/claude-profile-installed-router'
import { applyClaudeEnvPatch } from '../../claude-accounts/runtime-auth/environment'
import { CLAUDE_STRUCTURED_AGENT } from '../../claude/structured/claude-structured-agent-definition'
import { claudeConfigDirEnvPatch } from '../../claude/structured/launch/claude-config-dir-pin'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { dropMcpAppModelContext } from '../../native-chat/mcp-apps/mcp-app-model-context'
import { eductStampedUser } from '../audit/educt-audit-asker'
import { eductRoomPosts, eductRoomRequester } from '../rooms/educt-room-store'
import { eductUserOfPairedDevice, eductUsersOnNow } from '../users/educt-device-registry'
import { isEductBackgroundRun } from './educt-background-runs'
import { eductLiveClaudeAccountOf } from './educt-claude-accounts'

export const EDUCT_NO_CLAUDE_ACCOUNT =
  'Quem pediu este turno não tem conta Claude neste servidor. Ela entra em Configurações, escolhe este servidor em Host e faz login com a própria conta em Contas de Provedores de IA.'

/** Where a turn with no account "starts", for the retire check only: any running child is outgrown. */
const NO_ACCOUNT_HOME = 'educt:no-claude-account'

/** Orca's own turns to a bot: a new bot's first turn, a setup card's answer, a workspace handed over. */
const ORCA_TURNS: ReadonlySet<NonNullable<AgentJournalBotMessageFields['origin']>> = new Set([
  'bot-created',
  'card-answer',
  'took-over'
])

/** A message's asker: a person; `upstream` for none (an automation's, an agent's mail, the server
 *  window's, Orca's own turn in a chat no one has asked in); `unknown` when a person's message can't
 *  be traced to one (it doesn't run). */
type Asker = { person: string } | 'upstream' | 'unknown'
export type EductTurnAccount = { accountId: string } | 'missing'

// How long a launch waits for its account's folder to refresh (upstream's own wait).
const PREPARE_WAIT_MS = 5_000

// Chat → the asker of the message the delivery hands over next.
const nextAsker = new Map<string, Asker>()
const KEPT_CHATS = 1_000

/** A message row's asker; `keep` for a message the host wrote itself (a continue after a usage
 *  limit or a restart), which goes on for the chat's asker; `orca` for Orca's own turn to a bot. */
function askerOfRow(row: AgentJournalRenderItem | null): Asker | 'keep' | 'orca' {
  const body = row?.body.kind === 'message' ? row.body : undefined
  if (!body) {
    return 'unknown'
  }
  const typedBy = body.typedBy
  if (typedBy?.by === 'device') {
    const device = eductUserOfPairedDevice(typedBy.deviceId)
    const stamped = eductStampedUser(row)
    // "Send all" keeps only the device; a device bound to someone else since proves no one.
    return device && (stamped === null || stamped === device.id) ? { person: device.id } : 'unknown'
  }
  if (typedBy || body.from || body.automationRun || body.asker || body.itemOwner) {
    return 'upstream'
  }
  return body.origin && ORCA_TURNS.has(body.origin) ? 'orca' : 'keep'
}

async function askerOf(sessionId: string, submission: AgentJournalSubmission): Promise<Asker> {
  const operation = botGroupSendOperation(submission)
  const line = operation ? eductRoomPosts()?.operationMessage(operation) : null
  if (line) {
    // A saved line's first post is a room post (a line that is its own request keeps none), and
    // posts aren't deleted: one that can't be found proves no one.
    if (line.rootRequestId && !eductRoomPosts()?.message(line.rootRequestId)) {
      return 'unknown'
    }
    const requester = eductRoomRequester(line)
    return requester ? { person: requester } : 'upstream'
  }
  const host = getStructuredAgentSessionHost()
  if (!host) {
    return 'unknown'
  }
  const reads = await host.journalReads(sessionId)
  const key = agentJournalSubmissionKey(submission.clientMessageId)
  const asker = askerOfRow(await reads.itemDetail(key))
  // A continue goes on for the chat's asker; after a restart no one knows it, so it doesn't run.
  // Orca's own turn goes on for it too; in a chat no one has asked in yet (a new bot's first turn,
  // or after a restart) it has no person. Neither has a background run's opening, which comes
  // before any of the run's turns ended.
  if (asker === 'keep' || asker === 'orca') {
    const known = nextAsker.get(sessionId)
    if (known || asker === 'orca') {
      return known ?? 'upstream'
    }
    const opening = isEductBackgroundRun(sessionId) && (await reads.endedTurnCount()) === 0
    return opening ? 'upstream' : 'unknown'
  }
  return asker
}

function personOf(asker: Asker | undefined): string | undefined {
  return typeof asker === 'object' ? asker.person : asker
}

/** The delivery is about to hand `submission` over in chat `sessionId`. */
export async function eductHandingOver(
  sessionId: string,
  submission: AgentJournalSubmission | undefined
): Promise<void> {
  if (submission && eductUsersOnNow()) {
    const asker = await askerOf(sessionId, submission).catch((): Asker => 'unknown')
    // What an app of the chat told the model was the last asker's to say (educt-turn-gate.ts):
    // another person's turn starts without it.
    if (personOf(nextAsker.get(sessionId)) !== personOf(asker)) {
      dropMcpAppModelContext(sessionId)
    }
    // The newest chats only: a closed chat's entry ages out.
    nextAsker.delete(sessionId)
    nextAsker.set(sessionId, asker)
    if (nextAsker.size > KEPT_CHATS) {
      nextAsker.delete(nextAsker.keys().next().value ?? '')
    }
  }
}

/** `eductHandingOver` that gives `passed` back, for a caller whose file is at upstream's line limit:
 *  the call sits inside a line upstream already has. */
export async function eductHandingOverWith<T>(
  sessionId: string,
  submission: AgentJournalSubmission | undefined,
  passed: T
): Promise<T> {
  await eductHandingOver(sessionId, submission)
  return passed
}

/** `deps.switchForSubmission` once the fork knows whose `submission` this is; for the delivery loop,
 *  whose file is at upstream's line limit: the call replaces a line upstream already has. */
export async function eductSwitchForSubmission(
  deps: Pick<StructuredAgentSessionDeliveryLoopDeps, 'switchForSubmission'>,
  sessionId: string,
  submission: AgentJournalSubmission
): Promise<'ready' | 'stop' | 'continue' | undefined> {
  await eductHandingOver(sessionId, submission)
  return deps.switchForSubmission?.(sessionId, submission)
}

/** Whether the delivery loop must retire the chat's child before handing `next` over: it waited, or
 *  the child runs on another account than `next`'s asker's. Reads the asker first; the account
 *  check isn't asked when it waited. */
export async function eductChildMoved(
  deps: Pick<StructuredAgentSessionDeliveryLoopDeps, 'childOnOtherAccount'>,
  sessionId: string,
  next: AgentJournalSubmission,
  waited: boolean
): Promise<boolean> {
  await eductHandingOver(sessionId, next)
  return waited || (await deps.childOnOtherAccount?.(sessionId)) === true
}

/** The Claude account the next turn of `sessionId` starts on; undefined leaves it to upstream. */
export function eductTurnAccount(sessionId: string): EductTurnAccount | undefined {
  const asker = eductUsersOnNow() ? nextAsker.get(sessionId) : undefined
  if (!asker || asker === 'upstream') {
    return undefined
  }
  const accountId = asker === 'unknown' ? null : eductLiveClaudeAccountOf(asker.person)
  return accountId ? { accountId } : 'missing'
}

/** Whose turn is next in `sessionId`: a person's id, or null for none or upstream's. */
export function eductTurnPerson(sessionId: string): string | null {
  const asker = nextAsker.get(sessionId)
  return asker && typeof asker === 'object' ? asker.person : null
}

/** The account's folder, set up first. One not signed in yet must finish its setup; one that is
 *  only refreshes, which may fail or run on past the wait, as upstream's own launch does. */
async function preparedHome(
  router: Pick<ClaudeProfileRouter, 'prepareAccount' | 'accountHome' | 'accountLogin'>,
  accountId: string
): Promise<string> {
  if (!router.accountLogin(accountId)) {
    return router.prepareAccount(accountId)
  }
  const refresh = router.prepareAccount(accountId).catch((error: unknown) => {
    console.warn('[educt] the Claude account folder could not be refreshed:', error)
    return null
  })
  let timer: ReturnType<typeof setTimeout> | undefined
  const waited = new Promise<null>((resolve) => {
    timer = setTimeout(resolve, PREPARE_WAIT_MS, null)
  })
  try {
    return (await Promise.race([refresh, waited])) ?? router.accountHome(accountId)
  } finally {
    clearTimeout(timer)
  }
}

/** Upstream's launch account, as `account` (read once for the launch); null leaves it to upstream. */
export async function eductClaudeLaunchAccount(
  account: EductTurnAccount | undefined,
  router:
    | Pick<
        ClaudeProfileRouter,
        'prepareAccount' | 'accountUsagePreparation' | 'accountHome' | 'accountLogin'
      >
    | undefined,
  env: Record<string, string>
): Promise<ClaudeAccountRecipe | null> {
  if (account === 'missing') {
    throw new Error(EDUCT_NO_CLAUDE_ACCOUNT)
  }
  if (!router || !account) {
    return null
  }
  const home = await preparedHome(router, account.accountId)
  applyClaudeEnvPatch(env, router.accountUsagePreparation(account.accountId).envPatch)
  return { route: 'managed', accountId: account.accountId, home }
}

/** The env a launch's flag checks run with, on `account`; null leaves it to upstream. */
export function eductClaudeLaunchPin(
  account: EductTurnAccount | undefined,
  router: Pick<ClaudeProfileRouter, 'accountHome'> | undefined,
  env: Record<string, string>
): Record<string, string> | null {
  return router && account && account !== 'missing'
    ? { ...env, ...claudeConfigDirEnvPatch(router.accountHome(account.accountId), { env }) }
    : null
}

/** The account home a Claude chat's next turn starts under, its person's; null leaves it to
 *  upstream. A turn with no account names no home but to the retire check (`identity`). */
export function eductTurnAccountHome(
  provider: string,
  sessionId: string,
  purpose: 'read' | 'identity'
): AgentSessionAccountHome | null {
  const router = provider === 'claude' ? getClaudeProfileRouter() : undefined
  const account = router ? eductTurnAccount(sessionId) : undefined
  if (!router || !account || (account === 'missing' && purpose !== 'identity')) {
    return null
  }
  return agentSessionAccountHome(
    CLAUDE_STRUCTURED_AGENT,
    account === 'missing' ? NO_ACCOUNT_HOME : router.accountHome(account.accountId)
  )
}

export function resetEductTurnAccounts(): void {
  nextAsker.clear()
}
