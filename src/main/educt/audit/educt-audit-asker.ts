// Educt fork: who asked for a turn's work, read from the chat's journal. A person goes on a row only
// where the journal proves one: the message that opened the turn carries the stamp the server put on
// it when it was sent, the device is still that person's, and nobody else wrote into the turn; or the
// turn serves a room post. Any other turn says how it started and names no one, since a guess could
// put the wrong person on a push. Work a bot's chat handed to another agent names that chat: which
// of its turns sent it is not in the journal.
import { agentJournalSubmissionKey } from '../../../shared/agent-session/journal/agent-session-journal-item-key'
import type {
  AgentJournalRenderItem,
  AgentJournalSnapshot,
  AgentJournalSubmission
} from '../../../shared/agent-session/journal/agent-session-journal-types'
import {
  agentJournalTurnOpener,
  type AgentJournalTurnOpenerRows
} from '../../../shared/agent-session/journal/agent-session-journal-turn-opener'
import type { BotGroupMessage } from '../../../shared/bots/bot-group'
import {
  botGroupLatestOperation,
  botGroupSendOperation,
  botGroupTurnOperation
} from '../../../shared/bots/bot-group-journal'
import { eductUserOfPairedDevice } from '../users/educt-device-registry'

export type EductTurnJournal = AgentJournalTurnOpenerRows &
  Pick<AgentJournalSnapshot, 'submissions'>

/** `origin` says how the turn was asked for; `fromSession` is the chat that sent an agent's mail. */
export type EductAsker = {
  user: { id: string; name: string } | null
  deviceId: string | null
  origin: string
  fromSession?: string
}

/** The rooms' posts, as the running server stores them. */
export type EductRoomPosts = {
  operationMessage: (operationId: string) => BotGroupMessage | null
  message: (id: string) => BotGroupMessage | null
}

const STAMP = 'educt:'

let roomPosts: EductRoomPosts | null = null

export function setEductRoomPosts(next: EductRoomPosts | null): void {
  roomPosts = next
}

const nobody = (origin: string): EductAsker => ({ user: null, deviceId: null, origin })

/** The user id the server stamped on a message typed on a paired device; null for any other. */
function stampedUser(item: AgentJournalRenderItem | null | undefined): string | null {
  const typedBy = item?.body.kind === 'message' ? item.body.typedBy : undefined
  return typedBy?.by === 'device' && typedBy.accountId?.startsWith(STAMP)
    ? typedBy.accountId.slice(STAMP.length)
    : null
}

/** Whether a person other than `userId` has words in the turn: a message sent into it while it ran,
 *  or one a Stop cut off before any turn took it, which Orca resends ahead of the next person's
 *  message (any such message since the turn before, which may already have gone with another send). */
function othersJoined(
  journal: EductTurnJournal,
  turn: AgentJournalRenderItem,
  opener: AgentJournalRenderItem,
  userId: string
): boolean {
  const other = (row: AgentJournalRenderItem | undefined) => {
    const stamped = stampedUser(row)
    return stamped !== null && stamped !== userId
  }
  const joined = journal.submissions
    .filter((sent) => sent.answeredInTurn?.turnItemId === turn.itemId)
    .map((sent) =>
      journal.items.find(({ itemId }) => itemId === agentJournalSubmissionKey(sent.clientMessageId))
    )
  const turnRows = journal.items.filter(({ body }) => body.kind === 'turn')
  const openers = new Set(
    turnRows.flatMap(({ body }) => {
      const id = body.kind === 'turn' ? body.userItemId : undefined
      const row = id ? agentJournalTurnOpener(journal, id) : null
      return row ? [row.itemId] : []
    })
  )
  const turnBefore = Math.max(
    Number.NEGATIVE_INFINITY,
    ...turnRows
      .filter(({ itemId }) => itemId !== turn.itemId)
      .map(({ sequence }) => sequence)
      .filter((at) => at < opener.sequence)
  )
  const unanswered = journal.items.filter(
    (row) =>
      row.body.kind === 'message' &&
      row.sequence > turnBefore &&
      row.sequence < opener.sequence &&
      !openers.has(row.itemId)
  )
  return [...joined, ...unanswered].some(other)
}

/** A room turn's person: the post of the newest operation a message brought in through this turn,
 *  or the post its chain of hand-offs and mail began at. In a room seat a turn the agent opened on
 *  its own, or Orca's continue opened, counts for the post before it while that post's turn is in
 *  the window, as upstream answers rooms. Only a post with a turn for this chat counts: a send's
 *  operation id is its client's to choose. A post with no person (an automation's) names the room. */
function roomAsker(
  journal: EductTurnJournal,
  turnItemId: string,
  sessionId: string
): EductAsker | null {
  const operationId = roomPosts ? botGroupLatestOperation(journal, turnItemId) : null
  const line = operationId ? (roomPosts?.operationMessage(operationId) ?? null) : null
  const served = line?.turns.some(
    (turn) => turn.operationId === operationId && turn.sessionId === sessionId
  )
  if (!line || !served) {
    return null
  }
  const post = (line.rootRequestId ? roomPosts?.message(line.rootRequestId) : null) ?? line
  const person = post.author.kind === 'owner' ? post.author.person : undefined
  return { user: person ?? null, deviceId: null, origin: 'room' }
}

/** The chat another agent's mail came from, when all of it came from one chat on this server (a
 *  worker's task has only its coordinator); mail from several chats, or another computer, names none. */
function mailChat(body: { from?: AgentJournalMessageFrom }): string | undefined {
  const senders = body.from?.senders ?? []
  const chats = new Set(
    senders.map(({ party, host }) => `${host ?? ''}\u0000${party.orcaSessionId}`)
  )
  const [only] = senders
  return chats.size === 1 && only?.host === undefined
    ? (only?.party.orcaSessionId ?? undefined)
    : undefined
}

type AgentJournalMessageFrom = NonNullable<
  Extract<AgentJournalRenderItem['body'], { kind: 'message' }>['from']
>

/** The send that opened `turn`, found as upstream finds a turn's send; null when none did. */
function openingSend(
  journal: EductTurnJournal,
  turn: AgentJournalRenderItem
): AgentJournalSubmission | null {
  const operation = botGroupTurnOperation(journal, turn.itemId)
  return operation
    ? (journal.submissions.findLast((sent) => botGroupSendOperation(sent) === operation) ?? null)
    : null
}

/** Who asked for the work of `turn`, a turn of chat `sessionId`. */
export function eductAskerOf(
  journal: EductTurnJournal,
  turn: AgentJournalRenderItem,
  sessionId: string
): EductAsker {
  const userItemId = turn.body.kind === 'turn' ? turn.body.userItemId : undefined
  const row = userItemId ? agentJournalTurnOpener(journal, userItemId) : null
  // A turn the agent opened on its own names its own row: no message.
  const body = row?.body.kind === 'message' ? row.body : undefined
  if (body?.typedBy?.by === 'device') {
    const stamped = stampedUser(row)
    if (stamped === null) {
      // "Send all" joins queued messages that may be several people's and keeps only the first
      // one's device; a message from before the users were on has no stamp either.
      const batch = openingSend(journal, turn)?.queuedMessageId?.startsWith('queue-batch:')
      return nobody(batch ? 'queue-batch' : 'device')
    }
    // The device must still be that person's: a stamp alone could be a claim from before the users
    // were on, and a device unbound or bound to someone else since proves no one.
    const user = eductUserOfPairedDevice(body.typedBy.deviceId)
    if (user?.id !== stamped) {
      return nobody('device')
    }
    return row && othersJoined(journal, turn, row, stamped)
      ? nobody('several')
      : {
          user: { id: user.id, name: user.name },
          deviceId: body.typedBy.deviceId,
          origin: 'device'
        }
  }
  if (body?.typedBy) {
    return nobody(body.typedBy.by)
  }
  const room = roomAsker(journal, turn.itemId, sessionId)
  if (room) {
    return room
  }
  if (!body) {
    return nobody('self-opened')
  }
  if (body.from?.kind === 'agent') {
    // Another agent's mail: a worker's task from the bot chat that started it, a bot's request.
    const fromSession = mailChat(body)
    return { ...nobody('agent-mail'), ...(fromSession ? { fromSession } : {}) }
  }
  return nobody(body.automationRun ? 'automation' : 'other')
}
