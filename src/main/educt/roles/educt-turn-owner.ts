// Educt fork: who a chat's turn serves, as the audit names who asked for it (educt-audit-asker.ts):
// the person whose message opened it, with nobody else's words in it, or who posted what a room turn
// answers. Read from the chat's journal, opened at rest when no agent runs it.
import type { JournalSqlReads } from '../../native-chat/agent-session-journal/journal-sql-reads'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { eductAskerOf, eductStampedUser } from '../audit/educt-audit-asker'
import { eductReadTurn } from '../audit/educt-audit-turns'

/** A person's user id; null when no turn runs; undefined when one runs and no person is proven. */
export type EductTurnOwner = string | null | undefined

type Reads = Pick<JournalSqlReads, 'operationWindow' | 'canonicalItemIds' | 'historyItems'>

async function ownerOf(
  reads: Reads,
  sessionId: string,
  turnId: string
): Promise<string | undefined> {
  const journal = await eductReadTurn(reads, turnId)
  const turn = journal.items.findLast(({ body }) => body.kind === 'turn' && body.turnId === turnId)
  return turn ? (eductAskerOf(journal, turn, sessionId).user?.id ?? undefined) : undefined
}

/** Whose turn runs in the chat now. A chat no agent runs has none; one that works with no turn row
 *  yet (a send on its way in) proves no one. */
export async function eductRunningTurnOwner(sessionId: string): Promise<EductTurnOwner> {
  const host = getStructuredAgentSessionHost()
  if (!host) {
    return undefined
  }
  const work = await host.currentWork(sessionId)
  if (!work?.working()) {
    return null
  }
  const turn = work.activeTurn()
  return turn ? ownerOf(await host.journalReads(sessionId), sessionId, turn.turnId) : undefined
}

/** Whose turn wrote the row `itemId` (an approval, a question, the agent's async question), running
 *  or not; undefined when the row names no turn or isn't there. */
export async function eductItemOwner(
  sessionId: string,
  itemId: string
): Promise<string | undefined> {
  const host = getStructuredAgentSessionHost()
  if (!host) {
    return undefined
  }
  const reads = await host.journalReads(sessionId)
  const [row] = await reads.historyItems([itemId])
  const scope = row?.item?.turnScope
  if (scope?.kind !== 'turn') {
    return undefined
  }
  const [turn] = await reads.historyItems([scope.turnItemId])
  const body = turn?.item?.body
  return body?.kind === 'turn' ? ownerOf(reads, sessionId, body.turnId) : undefined
}

/** Who wrote the queued message `messageId`: the person the server stamped on it; undefined for
 *  one with no stamp (an agent's, one from before the users were on) or no such message. */
export async function eductQueuedAuthor(
  sessionId: string,
  messageId: string
): Promise<string | undefined> {
  const host = getStructuredAgentSessionHost()
  if (!host) {
    return undefined
  }
  const card = await (await host.conversation(sessionId)).journal.queuedMessages.get(messageId)
  return card ? (eductStampedUser({ body: card.body }) ?? undefined) : undefined
}

/** Whether a turn runs anywhere on the server that isn't `userId`'s (one no person is proven for
 *  counts). */
export async function eductOthersRunning(userId: string): Promise<boolean> {
  const host = getStructuredAgentSessionHost()
  if (!host) {
    return false
  }
  for (const { sessionId } of host.deps.store.listConversations()) {
    const owner = await eductRunningTurnOwner(sessionId)
    if (owner !== null && owner !== userId) {
      return true
    }
  }
  return false
}
