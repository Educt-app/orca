// Educt fork: who of the server's users asked for each change to a bot's MEMORY.md. The memory itself
// is one per bot, the same for everyone; its history keeps the person on the row (`person` on a
// chat's, a Settings edit's and an Undo's author), and the history a device gets names them in the
// words the official app already shows: "Chat “X” · from Ana". MEMORY.md and what the bot reads
// don't change: a source there would make the fact that person's alone.
import type { BotMemoryChange } from '../../../shared/bot-memory-lines'
import type { BotMemoryRecord } from '../../bots/bot-memory-record'
import type { RpcCallerIdentity } from '../../runtime/rpc/callers/rpc-caller-identity'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { eductAskerOf } from '../audit/educt-audit-asker'
import { eductReadTurn } from '../audit/educt-audit-turns'
import { eductDeviceSeesChat } from '../chats/educt-chat-privacy'
import { eductRoleUserOf } from '../roles/educt-roles'
import { eductUsersOnNow } from '../users/educt-device-registry'

type Person = { person: { id: string; name: string } }

/** How a Settings change and an Undo show the person in the history's chat line. */
export const EDUCT_MEMORY_SETTINGS = 'Configurações'
export const EDUCT_MEMORY_UNDO = 'Desfazer'
/** Who a change made in the server's own window is, to the people of its users. */
export const EDUCT_MEMORY_SERVER = 'servidor'

function fieldsOf(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? { ...value } : {}
}

/** The caller as a history row's person, to spread into its author; nothing without users. */
export function eductMemoryPersonOf({ caller }: { caller?: RpcCallerIdentity }): Person | object {
  const user = eductRoleUserOf(caller)
  return user ? { person: { id: user.id, name: user.name } } : {}
}

/** Upstream's history row for what turn `turnId` changed in MEMORY.md (none for no change), with
 *  the person who asked for the turn. Upstream writes `{ kind: 'chat', sessionId, source }` itself.
 *  `writer` is the chat upstream credits with the change ('' for none, or another chat's): the turn's
 *  person is named only when the writer is the turn's own chat. */
export async function eductNotedTurn(
  record: Pick<BotMemoryRecord, 'noted'>,
  botId: string,
  sessionId: string,
  turnId: string,
  source: string | null,
  change: BotMemoryChange | null,
  writer: string = sessionId
): Promise<void> {
  if (change) {
    const person = writer === sessionId ? await eductTurnMemoryPerson(sessionId, turnId) : {}
    record.noted(botId, { kind: 'chat', sessionId: writer, source, ...person }, change)
  }
}

/** Who asked for turn `turnId` of chat `sessionId`, as the audit reads it; nothing for no one. A
 *  journal that can't be read names no one. */
export async function eductTurnMemoryPerson(
  sessionId: string,
  turnId: string
): Promise<Person | object> {
  if (!eductUsersOnNow()) {
    return {}
  }
  try {
    const host = getStructuredAgentSessionHost()
    if (!host) {
      return {}
    }
    const journal = await eductReadTurn(await host.journalReads(sessionId), turnId)
    const turn = journal.items.findLast(
      ({ body }) => body.kind === 'turn' && body.turnId === turnId
    )
    const user = turn ? eductAskerOf(journal, turn, sessionId).user : null
    return user ? { person: user } : {}
  } catch {
    return {}
  }
}

/** A history row as the app shows it to `viewer` (a person of the server's users, or null): a row
 *  with a person names them, as a chat line from them; one from the server's window says so; a chat
 *  the viewer may not see loses its title. */
function rowFor(entry: unknown, deviceId: string | undefined, viewer: boolean): unknown {
  const row = fieldsOf(entry)
  const by = fieldsOf(row.by)
  const hidden =
    typeof by.sessionId === 'string' &&
    by.sessionId !== '' &&
    !eductDeviceSeesChat(deviceId, by.sessionId)
  const shown = hidden ? { ...row, chat: null } : row
  const name = fieldsOf(by.person).name
  if (typeof name !== 'string') {
    // "You, in Settings" would tell each person the change was theirs.
    return by.kind === 'owner' && viewer
      ? {
          ...shown,
          by: { kind: 'chat', sessionId: '', source: EDUCT_MEMORY_SERVER },
          chat: EDUCT_MEMORY_SETTINGS
        }
      : hidden
        ? shown
        : entry
  }
  if (by.kind === 'chat') {
    // An outside source (Slack, a connector) already says who; else the person is the source.
    return typeof by.source === 'string' && by.source
      ? shown
      : { ...shown, by: { ...by, source: name } }
  }
  const chat =
    by.kind === 'owner' ? EDUCT_MEMORY_SETTINGS : by.kind === 'undo' ? EDUCT_MEMORY_UNDO : null
  return chat ? { ...shown, by: { kind: 'chat', sessionId: '', source: name }, chat } : shown
}

/** `bots.memory.history`'s answer to `deviceId`'s person, with each row's person named. */
export function eductMemoryHistoryFor(deviceId: string | undefined, result: unknown): unknown {
  const fields = fieldsOf(result)
  const viewer = deviceId ? Boolean(eductRoleUserOf({ kind: 'paired-device', deviceId })) : false
  return Array.isArray(fields.rows)
    ? { ...fields, rows: fields.rows.map((row) => rowFor(row, deviceId, viewer)) }
    : result
}
