// Educt fork: who wrote a message, told to the agent with the message (bot chats) and kept on a
// room post (rooms), from the server's own binding of the device, never from what a client claims.
import type { AgentJournalTypedBy } from '../../../shared/agent-session/journal/agent-journal-typed-by'
import type { AgentJournalMessageItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { inlineUntrusted } from '../../../shared/quoted-text-fence'
import type { RpcCallerIdentity } from '../../runtime/rpc/callers/rpc-caller-identity'
import { eductUserOfPairedDevice } from './educt-device-registry'

export type EductPerson = { id: string; name: string }

const NAME_CHARS = 80

/** The line that rides ahead of a message typed on a bound device; null for any other message. A
 *  queued batch ("send all") carries only its first card's device and no account, and upstream heads
 *  each card with its own author, so it gets no line. */
export function eductAuthorLine(typedBy: AgentJournalTypedBy | undefined): string | null {
  if (typedBy?.by !== 'device' || !typedBy.accountId?.startsWith('educt:')) {
    return null
  }
  const user = eductUserOfPairedDevice(typedBy.deviceId)
  // A device bound to someone else since the send (a queued message handed over later) names no one.
  if (!user || typedBy.accountId !== `educt:${user.id}`) {
    return null
  }
  const name = JSON.stringify(inlineUntrusted(user.name, NAME_CHARS))
  return `[Orca: this message is from ${name} (Educt user "${user.id}", role ${user.role}). Several people on the Educt team talk to you on this server; Orca writes this line from the device that sent the message. Messages a Stop cut off that Orca resends ahead of it, each followed by [Request interrupted by user], may be other people's.]`
}

type Mentions = (sessionId: string, message: AgentJournalMessageItem) => Promise<string | null>

/** Upstream's per-message note with the author's line first; a failed note still leaves the line. */
export function eductWithAuthorLine(mentions: Mentions): Mentions {
  return async (sessionId, message) => {
    const line = eductAuthorLine(message.typedBy)
    const named = await mentions(sessionId, message).catch(() => null)
    return [line, named].filter(Boolean).join('\n\n') || null
  }
}

/** The person behind a room post's caller; undefined for the server's own window or users off. */
export function eductPersonOf(caller: RpcCallerIdentity | undefined): EductPerson | undefined {
  if (caller?.kind !== 'paired-device' || caller.agent) {
    return undefined
  }
  const user = eductUserOfPairedDevice(caller.deviceId)
  return user ? { id: user.id, name: user.name } : undefined
}

/** How a room turn names a person's post: with the person who posted, when the post keeps one. */
export function eductHumanInstructionLabel(person: EductPerson | undefined): string {
  return person
    ? `Original human instruction from ${JSON.stringify(inlineUntrusted(person.name, NAME_CHARS))}`
    : 'Original human instruction'
}

/** A new chat's first message stamped with who typed it, as every later send is: upstream's create
 *  sends it unstamped, so the agent and the audit couldn't tell its author. */
export function eductStampedFirstMessage<T extends { body: object }>(
  message: T,
  typedBy: AgentJournalTypedBy | undefined
): T {
  return typedBy ? { ...message, body: { ...message.body, typedBy } } : message
}
