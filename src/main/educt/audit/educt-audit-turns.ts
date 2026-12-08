// Educt fork: an agent's own pushes and pull requests, read from its turn's journal and credited to
// who asked for the turn's work (educt-audit-asker.ts). Read when the turn's reply is final (every
// end, one a later turn supersedes included) and again when its work is done (a call it left running
// in the background); each call is recorded once.
import type { AgentJournalRenderItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { agentJournalTurnOpener } from '../../../shared/agent-session/journal/agent-session-journal-turn-opener'
import { pullRequestsOpenedBy } from '../../../shared/native-chat/tools/native-chat-opened-pull-requests'
import { runsGitPush } from '../../github/pr-watch/git-push-update-lines'
import { finishedShellCall, pushUpdatesByCall } from '../../github/pr-watch/pr-chat-action-recorder'
import { readJournalTurnOpenerRows } from '../../native-chat/agent-session-journal/journal-turn-opener-rows'
import type { JournalSqlReads } from '../../native-chat/agent-session-journal/journal-sql-reads'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { EductAuditDetail } from './educt-audit-store'
import { eductAudit, eductAuditBot, eductAuditOn, eductChatId } from './educt-audit'
import { eductAskerOf, type EductTurnJournal } from './educt-audit-asker'

// The create commands upstream's chats read pull requests from; a quoted mention is a false hit the
// detector then rejects, at the cost of one read.
const MAY_OPEN_PULL_REQUEST = /\b(?:gh\s+pr|glab\s+mr)\s+create\b/u
/** Calls already recorded, by session and row; a turn is read at its reply and again at its end. */
const MAX_RECORDED_CALLS = 5000
const recordedCalls = new Set<string>()
let queue: Promise<void> = Promise.resolve()

type Reads = Pick<JournalSqlReads, 'operationWindow' | 'canonicalItemIds'>

/** A finished shell call that may have pushed or opened a pull request, by its script alone. */
function mayPushOrOpen(sessionId: string, item: AgentJournalRenderItem): boolean {
  const call = finishedShellCall(sessionId, item, item.observedAt)
  return call !== null && (runsGitPush(call.script) || MAY_OPEN_PULL_REQUEST.test(call.script))
}

function actionsOf(
  sessionId: string,
  item: AgentJournalRenderItem
): { action: string; detail: EductAuditDetail }[] {
  const call = finishedShellCall(sessionId, item, item.observedAt)
  if (!call) {
    return []
  }
  return [
    ...pushUpdatesByCall(call).map(({ branch, newSha, remote }) => ({
      action: 'agent.push',
      detail: {
        branch,
        ...(newSha ? { commit: newSha } : {}),
        ...(remote ? { remote: `${remote.host}/${remote.owner}/${remote.repo}` } : {})
      }
    })),
    // GitHub and GitLab, as upstream's chats read them from the create command's own output.
    ...pullRequestsOpenedBy(call.script, call.output).map(({ provider, url }) => ({
      action: 'agent.pr',
      detail: { provider, pr: url }
    }))
  ]
}

function remember(key: string): void {
  recordedCalls.add(key)
  if (recordedCalls.size > MAX_RECORDED_CALLS) {
    const oldest = recordedCalls.values().next().value
    if (oldest !== undefined) {
      recordedCalls.delete(oldest)
    }
  }
}

/** A turn's rows without tool output, as every turn end reads them, with the sends that opened
 *  it or joined it. */
export async function eductReadTurn(reads: Reads, turnId: string): Promise<EductTurnJournal> {
  const { snapshot } = await reads.operationWindow({
    turnIds: [turnId],
    anchorsOnly: true,
    withoutToolOutput: true
  })
  return {
    ...(await readJournalTurnOpenerRows(reads, snapshot.items)),
    submissions: snapshot.submissions
  }
}

/** Where a turn starts in the journal: its opening message, or its own row for one no message opened. */
function turnStart(journal: EductTurnJournal, turn: AgentJournalRenderItem): number {
  const userItemId = turn.body.kind === 'turn' ? turn.body.userItemId : undefined
  const opener = userItemId ? agentJournalTurnOpener(journal, userItemId) : null
  return opener?.body.kind === 'message' ? opener.sequence : turn.sequence
}

/** The turn's finished shell calls that may have pushed or opened a pull request, not yet recorded.
 *  A row names its turn; one that can't is in it from the turn's start on, as upstream's turnRows
 *  reads, until the next turn or the next person's message (its turn row may not be written yet). */
function candidateCalls(
  sessionId: string,
  journal: EductTurnJournal,
  turn: AgentJournalRenderItem
): Set<string> {
  const userItemId = turn.body.kind === 'turn' ? turn.body.userItemId : undefined
  const opener = userItemId ? agentJournalTurnOpener(journal, userItemId) : null
  const start = turnStart(journal, turn)
  const nextTurnAt = Math.min(
    Number.POSITIVE_INFINITY,
    ...journal.items
      .filter(
        (row) =>
          row.itemId !== turn.itemId &&
          row.itemId !== opener?.itemId &&
          (row.body.kind === 'turn' || (row.body.kind === 'message' && row.body.role === 'user'))
      )
      .map((row) => (row.body.kind === 'turn' ? turnStart(journal, row) : row.sequence))
      .filter((at) => at > start)
  )
  return new Set(
    journal.items
      .filter(({ turnScope, sequence }) =>
        turnScope?.kind === 'turn'
          ? turnScope.turnItemId === turn.itemId
          : sequence >= start && sequence < nextTurnAt
      )
      .filter(
        (item) =>
          !recordedCalls.has(`${sessionId}\u0000${item.itemId}`) && mayPushOrOpen(sessionId, item)
      )
      .map(({ itemId }) => itemId)
  )
}

async function auditTurn(sessionId: string, turnId: string): Promise<void> {
  const host = getStructuredAgentSessionHost()
  if (!host) {
    return
  }
  const reads = await host.journalReads(sessionId)
  const journal = await eductReadTurn(reads, turnId)
  const turn = journal.items.findLast(
    ({ body }) => body.kind === 'turn' && body.turnId === turnId && body.state !== 'running'
  )
  if (turn?.body.kind !== 'turn') {
    return
  }
  const candidates = candidateCalls(sessionId, journal, turn)
  if (candidates.size === 0) {
    return
  }
  // Only a turn that ran a push or a create command pays for a read with output, of those calls alone.
  const { snapshot } = await reads.operationWindow({
    itemIds: [...candidates],
    anchorsOnly: true,
    withoutTurnAhead: true,
    throughAnchoredTurns: true
  })
  const calls = snapshot.items.filter(({ itemId }) => candidates.has(itemId))
  const asker = eductAskerOf(journal, turn, sessionId)
  // A worker's chat is no bot's: its work is for the bot whose chat sent it.
  const bot =
    eductAuditBot(null, sessionId) ??
    (asker.fromSession ? eductAuditBot(null, asker.fromSession) : null)
  // A row whose person typed the turn's own message, or posted in its room, needs no more said.
  const told = asker.user && (asker.origin === 'device' || asker.origin === 'room')
  const fromChat = eductChatId(asker.fromSession ?? null)
  const how = {
    ...(told ? {} : { asker: asker.origin }),
    ...(fromChat ? { fromChat } : {})
  }
  for (const call of calls) {
    const written = actionsOf(sessionId, call).map(({ action, detail }, index) =>
      eductAudit({
        // A call read again (its turn's reply, then its end) or retried after a failed write is one row.
        operation: `${sessionId}:${call.itemId}:${index}`,
        at: call.observedAt,
        user: asker.user,
        deviceId: asker.deviceId,
        bot,
        sessionId,
        action,
        detail: { ...detail, ...how }
      })
    )
    // A call whose rows didn't all go in is read again at the turn's next read; the ones in stay one.
    if (written.every(Boolean)) {
      remember(`${sessionId}\u0000${call.itemId}`)
    }
  }
}

/** Reads a turn after the fact, one at a time; never holds the turn or throws into it. */
export function eductAuditTurn(sessionId: string, turnId: string): void {
  if (!eductAuditOn()) {
    return
  }
  queue = queue
    .then(() => auditTurn(sessionId, turnId))
    .catch((error: unknown) => {
      console.error('[educt] failed to audit a turn:', error)
    })
}
